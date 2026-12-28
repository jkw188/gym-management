// Tầng dữ liệu: đọc/ghi đơn hàng cùng dòng hàng, giao dịch, hóa đơn và khoản hoàn liên quan.
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Filter } from 'mongodb';
import { Connection, Model, Schema, Types } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { Transaction } from '../payments/schemas/transaction.schema';
import { Invoice, InvoiceSchema } from '../payments/schemas/invoice.schema';
import { Payment, PaymentSchema } from '../payments/schemas/payment.schema';
import { fromVndDecimal } from '../../common/utils/vnd-money';
import { orderIntegrityError } from './order.policy';
import { OperationRequestSchema } from '../operations/schemas/operation-request.schema';
import { NotificationSchema } from '../notifications/schemas/notification.schema';
import { NotificationRecipientSchema } from '../notifications/schemas/notification-recipient.schema';
import { NotificationOutboxSchema } from '../notifications/schemas/notification-outbox.schema';
import { Order, OrderEvent, OrderItem, ORDER_MODELS } from './order.schema';
import { RetailInventorySchema } from '../catalog/retail-catalog.schema';
import { StockMovement, StockMovementSchema } from '../stock/stock.schema';
import { inventoryIntegrityError, LockedBalance } from '../inventory/inventory-writer';
import { FINANCIAL_INDEXES, hasFinancialIndex } from '../../infrastructure/transaction/financial-integrity';

@Injectable()
export class OrdersRepository {
  constructor(
    @InjectConnection() readonly connection: Connection,
    @InjectModel("Order") readonly orders: Model<Order>,
    @InjectModel("OrderEvent") readonly events: Model<OrderEvent>,
  ) {}
  // US-68 bước 8: đơn của một giao dịch bán lẻ (mỗi đơn đúng một transaction); session bỏ trống khi đọc ngoài transaction.
  orderOfTransaction(transactionId: Types.ObjectId, session?: ClientSession) {
    return this.connection
      .db!.collection<Order>("orders")
      .findOne({ transaction_id: transactionId }, session ? { session } : {});
  }
  order(id: Types.ObjectId, session: ClientSession) {
    return this.connection
      .db!.collection<Order>("orders")
      .findOne({ _id: id }, { session });
  }
  transaction(id: Types.ObjectId, session: ClientSession) {
    return this.connection
      .db!.collection<Transaction>("transactions")
      .findOne({ _id: id }, { session });
  }
  lines(id: Types.ObjectId, session: ClientSession) {
    return this.connection
      .db!.collection<OrderItem>("order_items")
      .find({ order_id: id }, { session })
      .sort({ _id: 1 })
      .toArray();
  }
  // Đơn không thuộc tài khoản này thì báo 404, như thể đơn không tồn tại.
  async assertOwner(
    accountId: string,
    orderId: Types.ObjectId,
    session?: ClientSession,
  ) {
    const member = await this.connection
      .db!.collection("members")
      .findOne(
        { account_id: new Types.ObjectId(accountId) },
        { session, projection: { _id: 1 } },
      );
    if (
      !member ||
      !(await this.connection
        .db!.collection<Order>("orders")
        .findOne(
          { _id: orderId, member_id: member._id },
          { session, projection: { _id: 1 } },
        ))
    ) {
      throw new ApplicationError(404, "NOT_FOUND", "Không tìm thấy đơn hàng");
    }
    return member._id;
  }
  // Tìm tài khoản nhận thông báo của đơn; khách lẻ hoặc chưa liên kết thì danh sách rỗng.
  async recipient(
    memberId: Types.ObjectId | undefined,
    session: ClientSession,
  ) {
    if (!memberId) return [];
    const member = await this.connection
      .db!.collection<{ _id: Types.ObjectId; account_id?: Types.ObjectId }>(
        "members",
      )
      .findOne({ _id: memberId }, { session, projection: { account_id: 1 } });
    if (!member)
      throw new ApplicationError(
        409,
        "ORDER_INTEGRITY_ERROR",
        "Không tìm thấy hội viên của đơn hàng",
      );
    return member.account_id ? [String(member.account_id)] : [];
  }
  // Danh sách đơn theo bộ lọc và từ khóa, có chia trang.
  async page(
    filter: Filter<Order>,
    transactionStatus: string | undefined,
    page: number,
    limit: number,
    session: ClientSession,
    search?: RegExp,
  ) {
    const pipeline = [
      { $match: filter },
      ...(search
        ? [
            {
              $lookup: {
                from: "order_items",
                localField: "_id",
                foreignField: "order_id",
                as: "matchedItems",
                pipeline: [
                  {
                    $match: {
                      $or: [
                        { name_snapshot: search },
                        { sku_snapshot: search },
                      ],
                    },
                  },
                  { $limit: 1 },
                  { $project: { _id: 1 } },
                ],
              },
            },
            {
              $match: {
                $or: [
                  { code: search },
                  { "matchedItems.0": { $exists: true } },
                ],
              },
            },
            { $unset: "matchedItems" },
          ]
        : []),
      {
        $lookup: {
          from: "transactions",
          localField: "transaction_id",
          foreignField: "_id",
          as: "transaction",
        },
      },
      ...(transactionStatus
        ? [{ $match: { "transaction.status": transactionStatus } }]
        : []),
    ];
    // A single snapshot covers both count and page, including joined transaction state.
    const [result] = await this.connection
      .db!.collection<Order>("orders")
      .aggregate<{ items: Order[]; count: { total: number }[] }>(
        [
          ...pipeline,
          {
            $facet: {
              items: [
                { $sort: { created_at: -1, _id: -1 } },
                { $skip: (page - 1) * limit },
                { $limit: limit },
                { $unset: "transaction" },
              ],
              count: [{ $count: "total" }],
            },
          },
        ],
        { session },
      )
      .toArray();
    const total = result.count[0]?.total ?? 0;
    return {
      items: result.items,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }
  // Hóa đơn của một giao dịch, chỉ các field công khai (Staff, kiểm toàn vẹn và hóa đơn own US-42 dùng chung).
  // Field nào được trả ra API do từng service/mapper tự chọn.
  invoice(transactionId: Types.ObjectId, session: ClientSession) {
    return this.connection
      .db!.collection<Invoice>("invoices")
      .findOne(
        { transaction_id: transactionId },
        {
          session,
          projection: {
            _id: 1,
            invoice_no: 1,
            total_amount: 1,
            issued_at: 1,
            buyer_snapshot: 1,
          },
        },
      );
  }
  // US-42-F01: đọc một đơn khi đúng chủ – lọc member_id ngay trong câu truy vấn MongoDB, không lọc sau khi đọc.
  ownOrder(
    memberId: Types.ObjectId,
    orderId: Types.ObjectId,
    session: ClientSession,
  ) {
    return this.connection
      .db!.collection<Order>("orders")
      .findOne({ _id: orderId, member_id: memberId }, { session });
  }
  // US-42 list: đọc giao dịch của cả trang bằng MỘT truy vấn $in thay vì từng đơn một.
  transactionsByIds(ids: Types.ObjectId[], session: ClientSession) {
    return this.connection
      .db!.collection<Transaction>("transactions")
      .find({ _id: { $in: ids } }, { session })
      .toArray();
  }
  // US-42 list: đọc khoản hoàn của cả trang bằng MỘT truy vấn $in; chỉ lấy field cần để tính refundState.
  // Danh sách đơn của Member: đọc dòng hàng của cả trang bằng một truy vấn $in (dùng index bắt đầu bằng order_id).
  linesByOrderIds(orderIds: Types.ObjectId[], session: ClientSession) {
    return this.connection
      .db!.collection<OrderItem>("order_items")
      .find(
        { order_id: { $in: orderIds } },
        { session, projection: { order_id: 1, name_snapshot: 1, quantity: 1 } },
      )
      .sort({ _id: 1 })
      .toArray();
  }
  // Đọc khoản hoàn của nhiều đơn trong một truy vấn, tránh hỏi database từng đơn.
  refundsByOrderIds(orderIds: Types.ObjectId[], session: ClientSession) {
    return this.connection
      .db!.collection<{
        _id: Types.ObjectId;
        order_id: Types.ObjectId;
        amount: Types.Decimal128;
        status: string;
      }>("refunds")
      .find(
        { order_id: { $in: orderIds } },
        { session, projection: { _id: 1, order_id: 1, amount: 1, status: 1 } },
      )
      .toArray();
  }
  // US-42-F03: khoản thu thành công của giao dịch – chỉ cách trả, số tiền, thời điểm; không lấy reference/evidence/bank_reference.
  succeededPayment(transactionId: Types.ObjectId, session: ClientSession) {
    return this.connection
      .db!.collection<Payment>("payments")
      .findOne(
        { transaction_id: transactionId, status: "SUCCEEDED" },
        { session, projection: { _id: 1, method: 1, amount: 1, paid_at: 1 } },
      );
  }
  // US-68 D28: cách trả của khoản thu đã áp dụng cho giao dịch. Khoản cổng UNAPPLIED (tiền muộn/thừa) không tính;
  // khoản thu trước US-68 không có allocation_status nên vẫn được tính là đã áp dụng.
  appliedPayment(transactionId: Types.ObjectId, session: ClientSession) {
    return this.connection
      .db!.collection<Payment>("payments")
      .findOne(
        {
          transaction_id: transactionId,
          status: "SUCCEEDED",
          allocation_status: { $ne: "UNAPPLIED" },
        },
        { session, projection: { _id: 1, method: 1 } },
      );
  }
  // Các khoản hoàn của một đơn.
  refunds(orderId: Types.ObjectId, session: ClientSession) {
    return this.connection
      .db!.collection<{
        _id: Types.ObjectId;
        order_id: Types.ObjectId;
        amount: Types.Decimal128;
        status: string;
      }>("refunds")
      .find(
        { order_id: orderId },
        { session, projection: { _id: 1, amount: 1, status: 1 } },
      )
      .sort({ _id: 1 })
      .toArray();
  }
  // Kiểm tra khoản thu khớp với trạng thái giao dịch, tránh bàn giao khi dữ liệu tiền sai.
  async assertPaymentIntegrity(
    transaction: Transaction,
    session: ClientSession,
  ) {
    if (!["PENDING", "SETTLED"].includes(transaction.status)) return;
    try {
      const allPayments = await this.connection
        .db!.collection<Payment>("payments")
        .find({ transaction_id: transaction._id }, { session })
        .toArray();
      // US-68-TC14: chỉ khoản ĐÃ ÁP DỤNG mới là "đã thu"; khoản cổng UNAPPLIED (muộn/thừa, có nghĩa vụ hoàn) không chặn luồng đơn.
      const payments = allPayments.filter(
        (payment) =>
          payment.status === "SUCCEEDED" &&
          payment.allocation_status !== "UNAPPLIED",
      );
      const invoice = await this.invoice(transaction._id, session),
        due = fromVndDecimal(transaction.amount_due);
      if (transaction.status === "PENDING") {
        if (due === "0" || payments.length || invoice)
          throw orderIntegrityError();
      } else if (
        !Number.isFinite(transaction.settled_at?.getTime()) ||
        !invoice ||
        invoice.total_amount?._bsontype !== "Decimal128" ||
        !Number.isFinite(invoice.issued_at?.getTime()) ||
        !invoice.invoice_no ||
        fromVndDecimal(invoice.total_amount) !== due ||
        (due === "0"
          ? allPayments.length !== 0
          : payments.length !== 1 ||
            payments[0].amount?._bsontype !== "Decimal128" ||
            fromVndDecimal(payments[0].amount) !== due ||
            !verifiedByOk(payments[0]) ||
            !Number.isFinite(payments[0].paid_at?.getTime()))
      )
        throw orderIntegrityError();
    } catch {
      throw orderIntegrityError();
    }
  }
  fulfillmentMovements(orderId: Types.ObjectId, session: ClientSession) {
    return this.connection
      .db!.collection<StockMovement>("stock_movements")
      .find({ source_id: orderId, kind: "ORDER_FULFILL" }, { session })
      .sort({ order_item_id: 1 })
      .toArray();
  }
  // Kiểm tra mỗi dòng hàng đã được giữ kho đúng một lần và đúng số lượng.
  async assertReservations(
    items: OrderItem[],
    balances: Map<string, LockedBalance>,
    session: ClientSession,
  ) {
    for (const item of items) {
      const movements = await this.connection
        .db!.collection<StockMovement>("stock_movements")
        .find({ order_item_id: item._id }, { session })
        .toArray();
      const reserve = movements[0];
      if (
        movements.length !== 1 ||
        reserve.kind !== "ORDER_RESERVE" ||
        reserve.event_key !== `ORDER_RESERVE:${item._id}` ||
        !(reserve.source_id instanceof Types.ObjectId) ||
        !reserve.source_id.equals(item.order_id) ||
        !(reserve.product_id instanceof Types.ObjectId) ||
        !reserve.product_id.equals(item.product_id) ||
        reserve.on_hand_delta !== 0 ||
        reserve.reserved_delta !== item.quantity ||
        reserve.sku_snapshot !== item.sku_snapshot ||
        reserve.name_snapshot !== item.name_snapshot
      )
        throw inventoryIntegrityError();
      // A matching aggregate balance alone cannot prove that this order actually owns a reservation.
      const held = await this.connection
        .db!.collection<OrderItem>("order_items")
        .aggregate<{ quantity: number }>(
          [
            { $match: { product_id: item.product_id } },
            {
              $lookup: {
                from: "orders",
                localField: "order_id",
                foreignField: "_id",
                as: "order",
              },
            },
            { $match: { "order.reservation_state": "HELD" } },
            { $group: { _id: null, quantity: { $sum: "$quantity" } } },
          ],
          { session },
        )
        .toArray();
      if (balances.get(String(item.product_id))?.reserved !== held[0]?.quantity)
        throw inventoryIntegrityError();
    }
  }
  // Kiểm tra đủ index cho kho, khoản thu, hóa đơn trước khi ghi.
  async assertFulfillmentReady(extraSchemas: Schema[] = []) {
    await this.assertWriterReady([
      RetailInventorySchema,
      StockMovementSchema,
      PaymentSchema,
      InvoiceSchema,
      ...extraSchemas,
    ]);
    for (const { collection, index: expected } of FINANCIAL_INDEXES.filter(
      (entry) => ["invoices", "payments"].includes(entry.collection),
    )) {
      if (!(await hasFinancialIndex(this.connection, collection, expected))) {
        throw new ApplicationError(
          503,
          "ORDERS_NOT_READY",
          "Cần chạy npm run ensure-indexes và đối chiếu chứng từ thanh toán",
        );
      }
    }
  }
  // Kiểm tra các index cần thiết trước khi ghi; thiếu thì từ chối.
  async assertWriterReady(extraSchemas: Schema[] = []) {
    const schemas = [
      ...ORDER_MODELS.map((model) => model.schema),
      OperationRequestSchema,
      NotificationSchema,
      NotificationRecipientSchema,
      NotificationOutboxSchema,
      ...extraSchemas,
    ];
    for (const schema of schemas) {
      const indexes = await this.connection
        .db!.collection(schema.get("collection")!)
        .listIndexes()
        .toArray()
        .catch(() => []);
      if (
        indexes.some((index) => index.expireAfterSeconds !== undefined) ||
        schema
          .indexes()
          .some(
            ([key, options]) =>
              !indexes.some(
                (index) =>
                  JSON.stringify(index.key) === JSON.stringify(key) &&
                  Boolean(index.unique) === Boolean(options.unique) &&
                  !index.sparse &&
                  JSON.stringify(index.partialFilterExpression) ===
                    JSON.stringify(options.partialFilterExpression) &&
                  (!index.collation || index.collation.locale === "simple"),
              ),
          )
      ) {
        throw new ApplicationError(
          503,
          "ORDERS_NOT_READY",
          "Cần chạy npm run ensure-indexes và đối chiếu dữ liệu đơn hàng",
        );
      }
    }
  }
}

// US-68 (F06): payment Staff xác minh (USER) phải có verified_by; payment cổng VNPAY do SYSTEM ghi thì không có người xác minh.
function verifiedByOk(payment: Payment): boolean {
  return payment.verified_actor_type === "SYSTEM"
    ? payment.verified_by === undefined || payment.verified_by === null
    : payment.verified_by instanceof Types.ObjectId;
}
