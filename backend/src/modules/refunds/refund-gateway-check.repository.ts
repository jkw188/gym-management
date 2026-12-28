// Tầng dữ liệu – US-68 D26: đọc lịch sử lệnh hoàn qua cổng (refund_gateway_attempts) của một nghĩa vụ hoàn,
// để nghiệp vụ chi tay US-46 quyết định có được giải quyết tay hay không. Chỉ đọc, không ghi.
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession } from 'mongodb';
import { Connection, Types } from 'mongoose';

// Trùng với OPEN_REFUND_GATEWAY_STATUSES của payments (không import để tránh vòng module refunds ↔ payments).
const OPEN_STATUSES = ["CREATED", "ACCEPTED", "PENDING", "UNKNOWN"];

// Khoản hoàn này có đi qua cổng VNPAY không: tiền thu bằng VNPAY, hoặc tiền cổng về muộn/thừa.
export function usesVnpayRefund(reason: string, paymentMethod?: string) {
  return reason === "LATE_GATEWAY_PAYMENT" || reason === "EXCESS_GATEWAY_PAYMENT" || paymentMethod === "VNPAY";
}

@Injectable()
export class RefundGatewayCheckRepository {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  // Số lệnh còn chưa rõ và số lệnh cổng đã từ chối của một refund.
  async summary(refundId: Types.ObjectId, session: ClientSession) {
    const attempts = this.connection.db!.collection("refund_gateway_attempts");
    const open = await attempts.countDocuments({ refund_id: refundId, status: { $in: OPEN_STATUSES } }, { session });
    const failed = await attempts.countDocuments({ refund_id: refundId, status: "FAILED" }, { session });
    return { open, failed };
  }
}
