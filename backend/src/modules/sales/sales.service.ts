// Tầng nghiệp vụ: luật đăng ký gói mới – báo giá, tạo giao dịch chờ thu và hủy.
import { Injectable } from '@nestjs/common';
import { ClientSession } from 'mongodb';
import { Types } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { ServerClock, assertBusinessDate, membershipEndDate } from '../../common/utils/business-date';
import { fromVndDecimal, toVndDecimal } from '../../common/utils/vnd-money';
import { DataGuardsService } from '../../infrastructure/transaction/data-guards.service';
import { SaleReader } from './sale-reader.service';
import { MembersRepository } from '../members/members.repository';
import { IdempotencyService, transactionRequestKey } from '../operations/idempotency.service';
import { RegisterSaleDto, CancelSaleDto } from './sales.dto';
import { SalesRepository } from './sales.repository';
import { SaleActivationService, invalidState } from './sale-activation.service';
import { ZeroSettlement } from './zero-settlement.service';
import { PlansReader } from '../plans/plans.reader';
import { PreferredPaymentMethod, SaleChannel } from '../memberships/schemas/service-sale.schema';
import { PaymentInProgressService } from '../payments/payment-in-progress.service';

// Nguồn tạo sale do server đặt: kênh bán và cách trả dự kiến của Member (US-18-F05).
export interface SaleOrigin {
  channel: SaleChannel;
  preferredPaymentMethod?: PreferredPaymentMethod;
}

@Injectable()
export class SalesService {
  constructor(
    private readonly repository: SalesRepository,
    private readonly members: MembersRepository,
    private readonly commands: IdempotencyService,
    private readonly guards: DataGuardsService,
    private readonly clock: ServerClock,
    private readonly activation: SaleActivationService,
    private readonly settlement: ZeroSettlement,
    private readonly reader: SaleReader,
    private readonly plans: PlansReader,
    private readonly inProgress: PaymentInProgressService,
  ) {}

  // Các gói đang bán để nhân viên chọn.
  async catalog() {
    const plans = await this.plans.activeCatalog();
    return {
      items: plans.map((plan) => ({
        id: plan._id.toHexString(),
        name: plan.name,
        kind: plan.kind,
        planVersion: plan.version,
        durationDays: plan.duration_days,
        sessions: plan.session_quota,
        price: fromVndDecimal(plan.price),
        benefits: plan.benefits,
      })),
    };
  }

  // Các giao dịch chờ thu của một hội viên.
  async pending(memberId: string, page: number) {
    const id = objectId(memberId);
    if (!(await this.members.findById(id)))
      throw new ApplicationError(
        404,
        "MEMBER_NOT_FOUND",
        "Không tìm thấy hội viên",
      );
    return this.repository.pending(id, page);
  }

  // Kiểm tra và đưa mã về cùng một dạng, để so khóa chống gửi trùng.
  private normalize(input: RegisterSaleDto) {
    return {
      memberId: objectId(input.memberId).toHexString(),
      planId: objectId(input.planId).toHexString(),
      planVersion: input.planVersion,
      startDate: assertBusinessDate(input.startDate),
    };
  }

  // Kiểm tra hội viên, gói, ngày bắt đầu và tính ngày hết hạn; dùng chung cho xem trước và tạo thật.
  private async terms(input: RegisterSaleDto, session?: ClientSession) {
    if (input.startDate < this.clock.today())
      throw new ApplicationError(
        400,
        "VALIDATION_ERROR",
        "Ngày bắt đầu không được trước hôm nay tại Việt Nam",
      );
    const memberId = objectId(input.memberId);
    if (!(await this.members.findById(memberId, session)))
      throw new ApplicationError(
        404,
        "MEMBER_NOT_FOUND",
        "Không tìm thấy hội viên",
      );
    const plan = await this.plans.findById(input.planId, session);
    if (!plan)
      throw new ApplicationError(404, "PLAN_NOT_FOUND", "Không tìm thấy gói");
    if (plan.status !== "ACTIVE")
      throw new ApplicationError(
        409,
        "PLAN_NOT_AVAILABLE",
        "Gói hiện không được bán",
      );
    if (plan.version !== input.planVersion)
      throw new ApplicationError(
        409,
        "PLAN_CHANGED",
        "Điều khoản gói đã thay đổi. Hãy tải lại và xác nhận",
      );
    const expectedEndDate = membershipEndDate(
      input.startDate,
      plan.duration_days,
    );
    const blockingCode = await this.repository.blockingCode(
      memberId,
      plan.kind,
      this.clock.today(),
      session,
    );
    return { plan, expectedEndDate, blockingCode };
  }

  // Xem trước giá và ngày hết hạn, không ghi dữ liệu.
  async preview(dto: RegisterSaleDto) {
    const input = this.normalize(dto);
    const { plan, expectedEndDate, blockingCode } = await this.terms(input);
    return {
      planVersion: plan.version,
      amountDue: fromVndDecimal(plan.price),
      kind: plan.kind,
      requestedStartDate: input.startDate,
      expectedEndDate,
      canProceed: !blockingCode,
      ...(blockingCode ? { blockingCode } : {}),
    };
  }

  // US-18-F05: kênh bán do server quyết định (quầy mặc định COUNTER; adapter Member truyền SELF_SERVICE), không lấy từ DTO.
  // Kênh và cách trả dự kiến nằm trong payload nên cũng nằm trong fingerprint của Idempotency-Key (US-18-TC09).
  create(
    actorId: string,
    dto: RegisterSaleDto,
    key: string,
    origin: SaleOrigin = { channel: "COUNTER" },
  ) {
    const input = this.normalize(dto);
    const payload = {
      ...input,
      channel: origin.channel,
      preferredPaymentMethod: origin.preferredPaymentMethod,
    };
    return this.commands.execute(
      { actorId, operation: "SALE_REGISTER", clientKey: key, payload },
      async (session) => {
        // Check existence for a precise 404 before acquiring revisions; all business checks repeat under locks.
        if (!(await this.members.findById(objectId(input.memberId), session)))
          throw new ApplicationError(
            404,
            "MEMBER_NOT_FOUND",
            "Không tìm thấy hội viên",
          );
        if (!(await this.plans.findById(input.planId, session)))
          throw new ApplicationError(
            404,
            "PLAN_NOT_FOUND",
            "Không tìm thấy gói",
          );
        await this.guards.acquire(session, {
          plans: [objectId(input.planId)],
          members: [objectId(input.memberId)],
        });
        const { plan, expectedEndDate, blockingCode } = await this.terms(
          input,
          session,
        );
        if (blockingCode)
          throw new ApplicationError(
            409,
            blockingCode,
            "Hội viên đã có gói hoặc giao dịch chờ cùng loại",
          );
        const transactionId = new Types.ObjectId();
        const saleId = new Types.ObjectId();
        const amountDue = fromVndDecimal(plan.price);
        await this.repository.transactions.create(
          [
            {
              _id: transactionId,
              id: transactionId,
              member_id: input.memberId,
              created_by: actorId,
              code: `TX-${transactionId.toHexString()}`,
              kind: plan.kind,
              amount_due: plan.price,
              status: "PENDING",
              request_key: transactionRequestKey(actorId, "SALE_REGISTER", key),
              created_at: this.clock.now(),
              version: 0,
              guard_revision: 0n,
            },
          ],
          { session },
        );
        await this.repository.sales.create(
          [
            {
              _id: saleId,
              id: saleId,
              transaction_id: transactionId,
              member_id: input.memberId,
              plan_id: plan._id,
              operation: "REGISTER",
              start_date: input.startDate,
              end_date: expectedEndDate,
              // US-18-TC01: server ghi kênh và cách trả dự kiến (chỉ là ý định, không phải đã trả – US-18-F03).
              channel: origin.channel,
              preferred_payment_method: origin.preferredPaymentMethod,
              requested_start_date: input.startDate,
              duration_days_snapshot: plan.duration_days,
              kind_snapshot: plan.kind,
              plan_version_snapshot: plan.version,
              created_at: this.clock.now(),
              plan_name_snapshot: plan.name,
              benefits_snapshot: plan.benefits,
              list_price_snapshot: plan.price,
              credit_amount: toVndDecimal("0"),
              sessions_snapshot: plan.session_quota,
              policy_snapshot: JSON.stringify({
                rule: "REGISTER_V1",
                timeZone: "Asia/Ho_Chi_Minh",
                dayInclusive: true,
                activationStartRule: "MAX_REQUESTED_SERVER_CONFIRMATION_DATE",
                requestedStart: input.startDate,
                durationDays: plan.duration_days,
              }),
            },
          ],
          { session },
        );
        if (amountDue === "0") {
          const target = {
            saleId,
            transactionId,
            memberId: objectId(input.memberId),
          };
          await this.settlement.completeZeroWithinSession(
            session,
            target,
            actorId,
            () =>
              this.activation.activateNewFreeSaleWithinSession(session, target),
          );
        }
        const body = await this.detail(saleId.toHexString(), session);
        return { status: 201, body, resultIds: { saleId, transactionId } };
      },
    );
  }

  detail(
    id: string,
    session?: ClientSession,
  ): Promise<Record<string, unknown>> {
    return this.reader.detail(id, session);
  }

  // selfService = true khi Member tự hủy (US-18); Staff hủy tại quầy để false.
  cancel(
    actorId: string,
    id: string,
    dto: CancelSaleDto,
    key: string,
    selfService = false,
  ) {
    const saleId = objectId(id);
    return this.commands.execute(
      {
        actorId,
        operation: "SALE_CANCEL",
        clientKey: key,
        targetId: saleId.toHexString(),
        payload: { version: dto.version, reason: dto.reason.trim() },
      },
      async (session) => {
        const sale = await this.repository.sales
          .findById(saleId)
          .session(session)
          .lean()
          .exec();
        if (!sale)
          throw new ApplicationError(
            404,
            "SALE_NOT_FOUND",
            "Không tìm thấy lần bán gói",
          );
        await this.guards.acquire(session, {
          members: [sale.member_id],
          transactions: [sale.transaction_id],
        });
        // US-68-TC12: Member tự hủy khi còn lần thanh toán VNPAY chưa rõ kết quả → 409 PAYMENT_IN_PROGRESS.
        if (selfService)
          await this.inProgress.assertNone(sale.transaction_id, session);
        const transaction = await this.repository.transactions
          .findById(sale.transaction_id)
          .session(session)
          .lean()
          .exec();
        if (!transaction || transaction.status !== "PENDING")
          throw invalidState();
        if ((transaction.version ?? 0) !== dto.version)
          throw new ApplicationError(
            409,
            "VERSION_CONFLICT",
            "Giao dịch đã thay đổi. Hãy tải lại",
          );
        // US-68-TC14: chỉ chặn khi đã có khoản thu ĐÃ ÁP DỤNG; tiền cổng muộn UNAPPLIED (có refund LATE riêng) không chặn hủy.
        if (
          await this.repository.payments
            .exists({
              transaction_id: transaction._id,
              status: "SUCCEEDED",
              allocation_status: { $ne: "UNAPPLIED" },
            })
            .session(session)
        )
          throw invalidState();
        const changed = await this.repository.transactions.updateOne(
          { _id: transaction._id, status: "PENDING", version: dto.version },
          {
            $set: {
              status: "CANCELLED",
              cancelled_at: this.clock.now(),
              cancelled_by: objectId(actorId),
              cancel_reason: dto.reason.trim(),
            },
            $inc: { version: 1 },
          },
          { session, runValidators: true },
        );
        if (changed.modifiedCount !== 1)
          throw new ApplicationError(
            409,
            "VERSION_CONFLICT",
            "Giao dịch đã thay đổi. Hãy tải lại",
          );
        return {
          status: 200,
          body: {
            saleId: id.toLowerCase(),
            transactionId: transaction._id.toHexString(),
            status: "CANCELLED",
          },
          resultIds: { saleId, transactionId: transaction._id },
        };
      },
    );
  }
}

// Dùng chung cho MeSalesService (US-18): id sai định dạng → 400.
export function objectId(value: string) {
  if (!/^[a-f\d]{24}$/i.test(value))
    throw new ApplicationError(
      400,
      "VALIDATION_ERROR",
      "ID phải là ObjectId hợp lệ",
    );
  return new Types.ObjectId(value);
}
