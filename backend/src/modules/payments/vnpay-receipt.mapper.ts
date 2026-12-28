// Tầng kiểu dữ liệu – US-68 bước 5, 7: đổi bộ field vnp_* (query IPN hoặc body phản hồi QUERYDR, ĐÃ kiểm chữ ký)
// thành GatewayReceipt để IPN và QUERYDR cùng gọi GatewayCallbackService.apply (spec US-68-F05).
import { GatewayReceipt } from "./gateway-callback.types";
import { fromVnpayAmount, parseVnpayDate } from "./vnpay-signer";

// Thiếu field bắt buộc → null (nơi gọi không áp dụng gì).
export function toGatewayReceipt(
  fields: Record<string, string>,
  channel: GatewayReceipt["channel"],
): GatewayReceipt | null {
  const { vnp_TmnCode, vnp_TxnRef, vnp_ResponseCode, vnp_TransactionStatus } =
    fields;
  if (
    !vnp_TmnCode ||
    !vnp_TxnRef ||
    !vnp_ResponseCode ||
    !vnp_TransactionStatus
  )
    return null;
  return {
    channel,
    merchantCode: vnp_TmnCode,
    merchantRef: vnp_TxnRef,
    amount: toVnd(fields.vnp_Amount),
    currency: fields.vnp_CurrCode,
    responseCode: vnp_ResponseCode,
    transactionStatus: vnp_TransactionStatus,
    // Chỉ nhận mã có dạng hợp lệ để vừa với giới hạn độ dài trong schema payment; "0" nghĩa là cổng chưa cấp mã.
    transactionNo:
      /^\d{1,50}$/.test(fields.vnp_TransactionNo ?? "") &&
      fields.vnp_TransactionNo !== "0"
        ? fields.vnp_TransactionNo
        : undefined,
    bankCode: /^[A-Za-z0-9_]{1,20}$/.test(fields.vnp_BankCode ?? "")
      ? fields.vnp_BankCode
      : undefined,
    payDate: parseVnpayDate(fields.vnp_PayDate),
  };
}

// vnp_Amount sai định dạng → null, apply sẽ coi là lệch số tiền.
function toVnd(amount: string | undefined): string | null {
  try {
    return fromVnpayAmount(amount ?? "");
  } catch {
    return null;
  }
}
