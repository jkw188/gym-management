// Tầng nghiệp vụ – US-68 bước 8: xác định "nguồn" của một giao dịch được trả qua VNPAY và hạn của nguồn đó.
// Nguồn: gói GYM/PT REGISTER/RENEW/UPGRADE (service_sales) hoặc đơn bán lẻ WEBSITE (orders).
// Dùng chung cho lúc tạo attempt (giới hạn hạn URL, F02) và lúc cổng báo có tiền (tiền sau hạn là tiền muộn, F07).
import { Injectable } from '@nestjs/common';
import { ClientSession } from 'mongodb';
import { Types } from 'mongoose';
import { ServiceSale } from '../memberships/schemas/service-sale.schema';
import { Order } from '../orders/order.schema';
import { OrdersRepository } from '../orders/orders.repository';
import { PaymentsQueryRepository } from './payments-query.repository';
import { Transaction } from './schemas/transaction.schema';

export type VnpaySource =
  { kind: "SALE"; sale: ServiceSale } | { kind: "ORDER"; order: Order };

// Hạn của nguồn và mã lỗi khi đã quá hạn (mã có sẵn của US-20 và US-41/45).
export interface SourceDeadline {
  at: Date;
  code: "QUOTE_EXPIRED" | "RESERVATION_EXPIRED";
}

// Spec F02: còn dưới 60 giây tới hạn nguồn thì không khởi tạo thanh toán.
export const MIN_REMAINING_MS = 60 * 1000;

@Injectable()
export class VnpaySourceService {
  constructor(
    private readonly query: PaymentsQueryRepository,
    private readonly orders: OrdersRepository,
  ) {}

  // Đọc nguồn của giao dịch; nguồn không hỗ trợ VNPAY → null.
  // Bán lẻ: chỉ đơn WEBSITE (đơn POS thu tại quầy). Gói: REGISTER, RENEW, UPGRADE.
  async load(
    transaction: Transaction,
    session?: ClientSession,
  ): Promise<VnpaySource | null> {
    if (transaction.kind === "RETAIL") {
      const order = await this.orders.orderOfTransaction(
        transaction._id,
        session,
      );
      return order && order.channel === "WEBSITE"
        ? { kind: "ORDER", order }
        : null;
    }
    const sale = await this.query.sale(transaction._id, session);
    return sale && ["REGISTER", "RENEW", "UPGRADE"].includes(sale.operation)
      ? { kind: "SALE", sale }
      : null;
  }

  // Đơn bán lẻ cần khóa thêm order (thứ tự EN-02: member → transaction → order).
  async orderIdToLock(
    transaction: Transaction,
    session: ClientSession,
  ): Promise<Types.ObjectId | null> {
    if (transaction.kind !== "RETAIL") return null;
    return (
      (await this.orders.orderOfTransaction(transaction._id, session))?._id ??
      null
    );
  }

  // UPGRADE: hạn báo giá quote_expires_at (US-20). Đơn WEBSITE: hạn giữ hàng reservation_expires_at (US-41).
  // REGISTER/RENEW không có hạn riêng → null.
  deadlineOf(source: VnpaySource): SourceDeadline | null {
    if (source.kind === "ORDER")
      return {
        at: source.order.reservation_expires_at,
        code: "RESERVATION_EXPIRED",
      };
    if (source.sale.operation === "UPGRADE" && source.sale.quote_expires_at)
      return { at: source.sale.quote_expires_at, code: "QUOTE_EXPIRED" };
    return null;
  }

  // Đơn còn đang chờ thu và còn giữ hàng (US-45: chỉ PENDING/CONFIRMED + HELD mới thu được).
  orderAwaitsPayment(order: Order): boolean {
    return (
      ["PENDING", "CONFIRMED"].includes(order.status) &&
      order.reservation_state === "HELD"
    );
  }
}
