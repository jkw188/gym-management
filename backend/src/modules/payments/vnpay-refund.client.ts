// Tầng tích hợp cổng thanh toán – US-68 bước 10: gửi lệnh REFUND tới VNPAY Sandbox (POST JSON tới VNPAY_API_URL)
// và phân loại phản hồi (D19, D20). Luôn gọi NGOÀI MongoDB transaction (F12). Không log body, chữ ký hay dữ liệu ngân hàng.
import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { apiChecksum, sameHash, toStringFields } from './vnpay-api-hash';
import { VnpayConfig } from './vnpay.config';
import { formatVnpayDate } from './vnpay-signer';

// D19: thứ tự field trong chuỗi ký của lệnh REFUND; D20: thứ tự field trong chuỗi ký của phản hồi.
const REQUEST_HASH_FIELDS = [
  "vnp_RequestId",
  "vnp_Version",
  "vnp_Command",
  "vnp_TmnCode",
  "vnp_TransactionType",
  "vnp_TxnRef",
  "vnp_Amount",
  "vnp_TransactionNo",
  "vnp_TransactionDate",
  "vnp_CreateBy",
  "vnp_CreateDate",
  "vnp_IpAddr",
  "vnp_OrderInfo",
];
const RESPONSE_HASH_FIELDS = [
  "vnp_ResponseId",
  "vnp_Command",
  "vnp_ResponseCode",
  "vnp_Message",
  "vnp_TmnCode",
  "vnp_TxnRef",
  "vnp_Amount",
  "vnp_BankCode",
  "vnp_PayDate",
  "vnp_TransactionNo",
  "vnp_TransactionType",
  "vnp_TransactionStatus",
  "vnp_OrderInfo",
];

const TIMEOUT_MS = 10_000;
const SERVER_IP = "127.0.0.1";

// Dữ liệu một lệnh hoàn (đã kiểm ở service).
export interface RefundCommand {
  requestId: string; // vnp_RequestId, đã lưu trong refund_gateway_attempts trước khi gửi
  transactionType: "02" | "03";
  amount: string; // VND
  merchantRef: string; // vnp_TxnRef của lần thanh toán gốc
  transactionNo: string; // vnp_TransactionNo VNPAY trả lúc thu
  transactionDate: string; // vnp_CreateDate của lần thanh toán gốc (yyyyMMddHHmmss GMT+7)
  createdBy: string; // id Staff/Admin duyệt hoàn
}

// D20: SUCCEEDED / PENDING / FAILED chỉ khi phản hồi đúng chữ ký; còn lại UNKNOWN (chưa biết, KHÔNG phải chưa hoàn).
export interface RefundOutcome {
  status: "SUCCEEDED" | "PENDING" | "FAILED" | "UNKNOWN";
  responseCode?: string;
}

// Mã request mới cho mỗi lệnh: 32 ký tự hex.
export const newRefundRequestId = () => randomBytes(16).toString("hex");

@Injectable()
export class VnpayRefundClient {
  // Gửi lệnh hoàn tiền tới VNPAY và đổi phản hồi thành kết quả của hệ thống.
  async refund(
    vnpay: VnpayConfig,
    command: RefundCommand,
    now: Date,
  ): Promise<RefundOutcome> {
    // D19: amount ×100; CreateDate = giờ server GMT+7.
    const request: Record<string, string> = {
      vnp_RequestId: command.requestId,
      vnp_Version: "2.1.0",
      vnp_Command: "refund",
      vnp_TmnCode: vnpay.tmnCode,
      vnp_TransactionType: command.transactionType,
      vnp_TxnRef: command.merchantRef,
      vnp_Amount: String(BigInt(command.amount) * 100n),
      vnp_TransactionNo: command.transactionNo,
      vnp_TransactionDate: command.transactionDate,
      vnp_CreateBy: command.createdBy,
      vnp_CreateDate: formatVnpayDate(now),
      vnp_IpAddr: SERVER_IP,
      vnp_OrderInfo: "Hoan tien giao dich",
    };
    request.vnp_SecureHash = apiChecksum(
      REQUEST_HASH_FIELDS,
      request,
      vnpay.hashSecret,
    );

    let body: unknown;
    try {
      const response = await fetch(vnpay.apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return { status: "UNKNOWN" };
      body = await response.json();
    } catch {
      return { status: "UNKNOWN" }; // US-68-TC23 (F13): timeout/lỗi mạng – có thể cổng đã hoàn, nên chưa biết
    }

    const fields = toStringFields(body);
    if (!fields) return { status: "UNKNOWN" };
    // D20: sai chữ ký, sai merchant hoặc sai giao dịch thì không tin phản hồi.
    if (
      !sameHash(
        apiChecksum(RESPONSE_HASH_FIELDS, fields, vnpay.hashSecret),
        fields.vnp_SecureHash ?? "",
      )
    )
      return { status: "UNKNOWN" };
    if (
      fields.vnp_TmnCode !== vnpay.tmnCode ||
      fields.vnp_TxnRef !== command.merchantRef
    )
      return { status: "UNKNOWN" };

    const responseCode = fields.vnp_ResponseCode;
    // D20: ResponseCode khác 00 → cổng từ chối lệnh (94 trùng, 91 không tìm thấy…) → FAILED, được gửi lại bằng key mới (D21).
    if (responseCode !== "00") return { status: "FAILED", responseCode };
    if (fields.vnp_TransactionStatus === "00")
      return { status: "SUCCEEDED", responseCode };
    // 05 VNPAY đang xử lý, 06 đã gửi sang ngân hàng → đang chờ.
    if (
      fields.vnp_TransactionStatus === "05" ||
      fields.vnp_TransactionStatus === "06"
    )
      return { status: "PENDING", responseCode };
    return { status: "UNKNOWN", responseCode };
  }
}
