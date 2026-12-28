// Tầng nghiệp vụ: hoàn tất giao dịch 0 đồng – kích hoạt gói, lập hóa đơn 0 đồng và lưu thông báo.
import { Injectable } from '@nestjs/common';
import { ClientSession } from 'mongodb';
import { Types } from 'mongoose';
import { ServerClock } from '../../common/utils/business-date';
import { addVnd, fromVndDecimal, toVndDecimal } from '../../common/utils/vnd-money';
import { MembersRepository } from '../members/members.repository';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationState } from '../notifications/notifications.types';
import { ActivationResult, ActivationTarget, invalidState } from './sale-activation.contract';
import { SalesRepository } from './sales.repository';

// Separate completion port: the future US-22 settlement module can implement this without importing SalesModule.
export abstract class ZeroSettlement {
  abstract completeZeroWithinSession(
    session: ClientSession,
    target: ActivationTarget,
    actorId: string,
    activate: () => Promise<ActivationResult>,
  ): Promise<
    ActivationResult & {
      invoiceId: string;
      notificationState: NotificationState;
    }
  >;
}

@Injectable()
export class ZeroSettlementService extends ZeroSettlement {
  constructor(
    private readonly repository: SalesRepository,
    private readonly members: MembersRepository,
    private readonly notifications: NotificationsService,
    private readonly clock: ServerClock,
  ) {
    super();
  }

  // Hoàn tất giao dịch 0 đồng ngay trong transaction đang mở của nơi gọi.
  async completeZeroWithinSession(
    session: ClientSession,
    target: ActivationTarget,
    actorId: string,
    activate: () => Promise<ActivationResult>,
  ) {
    const sale = await this.repository.sales
      .findById(target.saleId)
      .session(session)
      .lean()
      .exec();
    const transaction = await this.repository.transactions
      .findById(target.transactionId)
      .session(session)
      .lean()
      .exec();
    // Chỉ xử lý giao dịch đúng 0 đồng, còn chờ và khớp số tiền; ngoài ra báo trạng thái không hợp lệ.
    if (
      !session.inTransaction() ||
      !sale ||
      !transaction ||
      !["REGISTER", "RENEW", "UPGRADE"].includes(sale.operation) ||
      addVnd(
        fromVndDecimal(transaction.amount_due),
        fromVndDecimal(sale.credit_amount),
      ) !== fromVndDecimal(sale.list_price_snapshot) ||
      (sale.operation !== "UPGRADE" &&
        fromVndDecimal(sale.credit_amount) !== "0") ||
      fromVndDecimal(transaction.amount_due) !== "0" ||
      transaction.status !== "PENDING"
    )
      throw invalidState();
    const member = await this.members.findById(target.memberId, session);
    if (!member) throw invalidState();
    // Kích hoạt gói trước; hàm activate do nơi gọi truyền vào (đăng ký, gia hạn hoặc nâng cấp).
    const activated = await activate();
    const id = new Types.ObjectId();
    await this.repository.invoices.create(
      [
        {
          _id: id,
          id,
          transaction_id: target.transactionId,
          invoice_no: `INV-${id.toHexString()}`,
          issued_at: this.clock.now(),
          total_amount: toVndDecimal("0"),
          buyer_snapshot: JSON.stringify({
            fullName: member.full_name,
            memberCode: member.member_code,
            phone: member.phone,
          }),
        },
      ],
      { session },
    );
    // Chuyển giao dịch sang SETTLED (đã hoàn tất), chỉ khi nó còn PENDING và chưa ai sửa.
    const changed = await this.repository.transactions.updateOne(
      { _id: transaction._id, status: "PENDING", version: transaction.version },
      {
        $set: { status: "SETTLED", settled_at: this.clock.now() },
        $inc: { version: 1 },
      },
      { session },
    );
    if (changed.modifiedCount !== 1) throw invalidState();
    // Lưu thông báo trong cùng transaction: gói được kích hoạt thì chắc chắn có thông báo.
    const event = await this.notifications.persistBusinessEvent(
      session,
      {
        eventKey: `SERVICE_SALE_SETTLED:${target.saleId.toHexString()}`,
        title:
          sale.operation === "UPGRADE"
            ? "Nâng cấp gói thành công"
            : sale.operation === "RENEW"
              ? "Gia hạn gói thành công"
              : "Đăng ký gói thành công",
        body: `${sale.operation !== "REGISTER" ? sale.operation + " · " : ""}Gói ${sale.plan_name_snapshot}: ${activated.startDate} – ${activated.endDate}. Giao dịch ${transaction.code}.`,
        memberId: target.memberId.toHexString(),
        transactionId: target.transactionId.toHexString(),
        createdBy: actorId,
      },
      member.account_id ? [member.account_id.toHexString()] : [],
    );
    return {
      ...activated,
      invoiceId: id.toHexString(),
      notificationState: event.notificationState,
    };
  }
}
