// Tầng nghiệp vụ – US-68 bước 4: Member tạo lần thanh toán VNPAY Sandbox (payment_attempts) cho giao dịch của mình
// (bước 4: gói REGISTER; bước 8: thêm RENEW/UPGRADE và đơn bán lẻ WEBSITE, hạn URL không vượt hạn báo giá/giữ hàng)
// và nhận URL đã ký. Số tiền, mã giao dịch, returnUrl lấy từ server/cấu hình, không lấy từ client (spec US-68-F01–F03).
import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongoServerError } from 'mongodb';
import { Types } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { ServerClock } from '../../common/utils/business-date';
import { fromVndDecimal } from '../../common/utils/vnd-money';
import { DataGuardsService } from '../../infrastructure/transaction/data-guards.service';
import { MemberOwnerReader } from '../members/member-owner.reader';
import { IdempotencyService } from '../operations/idempotency.service';
import { PaymentAttemptsRepository } from './payment-attempts.repository';
import { paymentInProgress } from './payment-in-progress.service';
import { PaymentsQueryRepository } from './payments-query.repository';
import { parseTransactionId } from './payments-query.service';
import { CreateVnpayAttemptDto } from './vnpay-attempts.dto';
import { VnpayConfig } from './vnpay.config';
import { MIN_REMAINING_MS, VnpaySourceService } from './vnpay-source.service';
import { buildOrderInfo, buildPaymentUrl, formatVnpayDate, toVnpayAmount } from './vnpay-signer';

@Injectable()
export class VnpayAttemptsService {
  constructor(
    private readonly config: ConfigService,
    private readonly commands: IdempotencyService,
    private readonly owners: MemberOwnerReader,
    private readonly query: PaymentsQueryRepository,
    private readonly attempts: PaymentAttemptsRepository,
    private readonly guards: DataGuardsService,
    private readonly clock: ServerClock,
    private readonly sources: VnpaySourceService,
  ) {}

  // Tạo một lần thanh toán VNPAY và đường dẫn để chuyển khách sang trang VNPAY.
  async create(
    accountId: string,
    id: string,
    dto: CreateVnpayAttemptDto,
    key: string,
    clientIp: string,
  ) {
    // US-68-TC01: thiếu mã merchant/secret thì VNPAY tắt → 503.
    const vnpay = this.config.get<VnpayConfig | null>("vnpay");
    if (!vnpay)
      throw new ApplicationError(
        503,
        "VNPAY_NOT_CONFIGURED",
        "Thanh toán VNPAY chưa được cấu hình",
      );
    const transactionId = parseTransactionId(id);
    try {
      // US-68-TC04: cùng Idempotency-Key gửi lại → trả đúng attemptId/paymentUrl đã lưu, không tạo thêm.
      return await this.commands.execute(
        {
          actorId: accountId,
          operation: "VNPAY_ATTEMPT_CREATE",
          clientKey: key,
          targetId: transactionId.toHexString(),
          payload: { version: dto.version },
        },
        async (session) => {
          // US-68-TC02: chủ giao dịch lấy từ account đang đăng nhập (resolver US-17). Chưa liên kết hoặc của người khác → 404.
          const memberId = await this.owners.findMemberIdOfAccount(
            accountId,
            session,
          );
          const found = memberId
            ? await this.query.transaction(transactionId, session)
            : null;
          if (!memberId || !found || !found.member_id?.equals(memberId)) {
            throw new ApplicationError(
              404,
              "TRANSACTION_NOT_FOUND",
              "Không tìm thấy giao dịch",
            );
          }
          // US-68-F02: khóa member → transaction (→ order nếu là đơn bán lẻ) theo EN-02 rồi đọc lại, để hai request không cùng tạo attempt.
          const orderId = await this.sources.orderIdToLock(found, session);
          await this.guards.acquire(session, {
            members: [memberId],
            transactions: [transactionId],
            ...(orderId ? { orders: [orderId] } : {}),
          });
          const transaction = (await this.query.transaction(
            transactionId,
            session,
          ))!;

          // US-68-TC03: kiểm theo cùng thứ tự với hướng dẫn thanh toán US-18 (0 đồng trước, rồi trạng thái).
          const amountDue = fromVndDecimal(transaction.amount_due);
          if (amountDue === "0")
            throw new ApplicationError(
              409,
              "NO_PAYMENT_REQUIRED",
              "Giao dịch này không cần thanh toán",
            );
          if (transaction.status !== "PENDING") throw invalidState();
          // D08: version gửi lên phải đúng version hiện tại của transaction.
          if ((transaction.version ?? 0) !== dto.version) {
            throw new ApplicationError(
              409,
              "VERSION_CONFLICT",
              "Giao dịch đã thay đổi. Hãy tải lại",
            );
          }
          // US-68-TC21 (bước 8): nguồn hỗ trợ là gói REGISTER/RENEW/UPGRADE và đơn WEBSITE còn chờ thu, còn giữ hàng.
          const source = await this.sources.load(transaction, session);
          if (
            !source ||
            (source.kind === "ORDER" &&
              !this.sources.orderAwaitsPayment(source.order))
          )
            throw invalidState();
          // US-68-TC03 (bước 8): quote UPGRADE / giữ hàng đã hết hạn hoặc còn dưới 60 giây → 409, không tạo attempt.
          const now = this.clock.now();
          const deadline = this.sources.deadlineOf(source);
          if (
            deadline &&
            deadline.at.getTime() - now.getTime() < MIN_REMAINING_MS
          ) {
            throw new ApplicationError(
              409,
              deadline.code,
              deadline.code === "QUOTE_EXPIRED"
                ? "Đề nghị nâng cấp đã hết hạn hoặc sắp hết hạn. Hãy báo giá lại"
                : "Đơn hàng đã hết hoặc sắp hết hạn giữ hàng",
            );
          }
          // US-68-TC04: đã có attempt chưa rõ kết quả (key khác) → không tạo thêm.
          if (await this.attempts.findOpen(transactionId, session))
            throw paymentInProgress();

          // US-68-F02, F03: hạn URL = giờ server + VNPAY_EXPIRE_MINUTES, nhưng không vượt hạn nguồn (không nới hạn nguồn);
          // ngày gửi cổng theo GMT+7.
          const urlLimit = new Date(
            now.getTime() + vnpay.expireMinutes * 60 * 1000,
          );
          const expiresAt =
            deadline && deadline.at < urlLimit ? deadline.at : urlLimit;
          const attemptId = new Types.ObjectId();
          // US-68-TC18 (bước 7, sinh viên chốt 09/12): vnp_TxnRef là chuỗi ngẫu nhiên riêng, KHÔNG trùng attemptId,
          // để API trạng thái trả attemptId mà không lộ mã tham chiếu gửi cổng.
          const merchantRef = randomBytes(16).toString("hex");
          const createDate = formatVnpayDate(now);
          await this.attempts.create(
            {
              _id: attemptId,
              transaction_id: transactionId,
              owner_account_id: new Types.ObjectId(accountId),
              provider: "VNPAY",
              environment: vnpay.environment,
              merchant_code: vnpay.tmnCode,
              merchant_ref: merchantRef,
              expected_amount: transaction.amount_due,
              status: "CREATED",
              expires_at: expiresAt,
              create_date: createDate,
              version: 0,
              reconciliation_state: "NONE",
              client_key: key.toLowerCase(),
            },
            session,
          );

          // US-68-TC01: tham số PAY 2.1.0; số tiền = VND × 100; returnUrl lấy từ cấu hình.
          const paymentUrl = buildPaymentUrl(
            vnpay.payUrl,
            {
              vnp_Version: "2.1.0",
              vnp_Command: "pay",
              vnp_TmnCode: vnpay.tmnCode,
              vnp_Amount: toVnpayAmount(amountDue),
              vnp_CurrCode: "VND",
              vnp_TxnRef: merchantRef,
              vnp_OrderInfo: buildOrderInfo(transaction.code),
              vnp_OrderType: "other",
              vnp_Locale: "vn",
              vnp_ReturnUrl: vnpay.returnUrl,
              vnp_IpAddr: toVnpayIp(clientIp),
              vnp_CreateDate: createDate,
              vnp_ExpireDate: formatVnpayDate(expiresAt),
            },
            vnpay.hashSecret,
          );
          return {
            status: 201,
            body: {
              attemptId: attemptId.toHexString(),
              paymentUrl,
              expiresAt: expiresAt.toISOString(),
            },
            resultIds: { attemptId, transactionId },
          };
        },
      );
    } catch (error) {
      // Hai request khác key chạy đua: index "một attempt chưa rõ mỗi transaction" chặn request thua.
      if (
        error instanceof MongoServerError &&
        error.code === 11000 &&
        error.keyPattern?.transaction_id === 1
      )
        throw paymentInProgress();
      throw error;
    }
  }
}

function invalidState() {
  return new ApplicationError(
    409,
    "INVALID_TRANSACTION_STATE",
    "Trạng thái giao dịch không cho phép thao tác",
  );
}

// IP người dùng gửi VNPAY (Express đã tính theo TRUST_PROXY_HOPS). Đổi dạng IPv6 của IPv4 về IPv4.
function toVnpayIp(ip: string): string {
  if (ip === "::1") return "127.0.0.1";
  return ip.startsWith("::ffff:")
    ? ip.slice("::ffff:".length)
    : ip || "127.0.0.1";
}
