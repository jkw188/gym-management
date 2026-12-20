// Tầng nghiệp vụ: US-01 bước 2 – gửi mã OTP đăng ký về email (F03).
// Kiểm dữ liệu và điều kiện đăng ký (F01–F02), giới hạn gửi theo email, lưu mã dạng hash, rồi trả việc gửi thư cho controller
// để controller chỉ gửi SAU khi phản hồi 202 đã ghi xong.
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { ApplicationError, invalidField, RateLimitedError } from '../../common/errors/application-error';
import { hashChallenge, hmacHex, newOtp } from '../../common/security/otp';
import { isDuplicateKey } from '../../common/http/http-error.filter';
import { normalizeEmail, normalizeFullName, normalizePhone } from '../../common/utils/normalization';
import { UsersService } from '../users/users.service';
import { AuthRateLimitsRepository } from './auth-rate-limits.repository';
import { PasswordResetMailer } from './password-reset-mailer.service';
import { RequestRegistrationCodeDto } from './register.dto';
import { RegistrationCodesRepository } from './registration-codes.repository';

const CODE_LIFETIME_SECONDS = 10 * 60;
const COOLDOWN_MS = 60 * 1000;
const SEND_WINDOW_MS = 10 * 60 * 1000;
const MAX_SENDS_PER_WINDOW = 3;

export interface RegistrationCodeResponse { challenge: string; expiresInSeconds: number }
export interface PreparedRegistrationCode {
  response: RegistrationCodeResponse;
  // Gửi thư chứa OTP. OTP chỉ nằm trong closure này, không nằm trong JSON phản hồi, DB hay log.
  deliver: () => Promise<void>;
}

@Injectable()
export class RegistrationCodeService {
  constructor(private readonly users: UsersService, private readonly codes: RegistrationCodesRepository,
    private readonly mailer: PasswordResetMailer, private readonly limits: AuthRateLimitsRepository,
    private readonly config: ConfigService) {}

  async requestCode(input: RequestRegistrationCodeDto): Promise<PreparedRegistrationCode> {
    // US-01-F01: chuẩn hóa và kiểm dữ liệu trước. US-01-TC02: email bắt buộc (khác bản 1.0).
    // fullName chỉ kiểm hợp lệ ở bước này, chưa lưu: bước xác nhận (bước 3) gửi lại đủ thông tin để tạo account.
    normalizeFullName(input.fullName);
    const phone = normalizePhone(input.phone);
    const email = normalizeEmail(input.email);
    if (!email) invalidField('email', 'Vui lòng nhập email');

    // US-01-TC20: thiếu pepper hoặc DB không có transaction thì mọi yêu cầu đều 503 như nhau,
    // kiểm TRƯỚC khi tra account để phản hồi không cho biết phone/email đã được dùng hay chưa.
    const pepper = this.availablePepper();

    try {
      // US-01-F02 (TC06, TC08, TC10): role MEMBER, trùng định danh, hồ sơ ngoại tuyến chưa liên kết.
      await this.users.checkRegistrationAllowed(phone, email);

      const challenge = randomBytes(32).toString('base64url');
      const otp = newOtp();
      await this.codes.inTransaction(async session => {
        const now = new Date();
        // US-01-TC18: ghi khóa theo email TRƯỚC khi đọc. Hai request cùng email ghi cùng một document khóa nên chỉ một
        // transaction commit; transaction kia được chạy lại, đọc thấy mã vừa tạo và nhận 429 do cooldown.
        // Chỉ đọc rồi mới ghi thì không đủ: hai bên cùng thấy "chưa có mã" và chèn hai document khác nhau, không xung đột.
        // Key là HMAC nên auth_rate_limits không chứa email thô.
        try {
          await this.limits.lockInTransaction(hmacHex(pepper, `registration-code:email:${email}`), SEND_WINDOW_MS, session);
        } catch (error) {
          // Request kia vừa tạo document khóa và đã commit: nó đã gửi mã, nên bên này đang trong cooldown.
          if (isDuplicateKey(error)) throw new RateLimitedError(COOLDOWN_MS / 1000);
          throw error;
        }
        // US-01-TC18: giới hạn tính theo email, đọc trong transaction cùng với lệnh ghi bên dưới.
        const sent = await this.codes.findSentSince(email, new Date(now.getTime() - SEND_WINDOW_MS), session);
        // Cooldown 60 giây kể từ lần gửi gần nhất.
        if (sent.length > 0) {
          const latest = sent[0].created_at.getTime();
          if (now.getTime() - latest < COOLDOWN_MS) throw new RateLimitedError(secondsUntil(latest + COOLDOWN_MS, now));
        }
        // Tối đa 3 lần gửi trong 10 phút; được gửi lại khi lần cũ nhất trong cửa sổ đã quá 10 phút.
        if (sent.length >= MAX_SENDS_PER_WINDOW) {
          const oldest = sent[sent.length - 1].created_at.getTime();
          throw new RateLimitedError(secondsUntil(oldest + SEND_WINDOW_MS, now));
        }
        // US-01-TC18: gửi lại thì mã cũ chưa dùng bị vô hiệu hóa, mã mới có challenge mới.
        await this.codes.invalidateActive(email, now, session);
        await this.codes.create({
          email, phone, challengeHash: hashChallenge(challenge), tokenHash: registrationTokenHash(pepper, challenge, otp),
          createdAt: now, expiresAt: new Date(now.getTime() + CODE_LIFETIME_SECONDS * 1000),
        }, session);
      });

      return {
        response: { challenge, expiresInSeconds: CODE_LIFETIME_SECONDS },
        deliver: () => this.mailer.sendRegistrationCode(email, otp),
      };
    } catch (error) {
      // Lỗi nghiệp vụ (409, 429, 400) giữ nguyên; lỗi DB/hạ tầng không trả lỗi thô mà trả 503.
      if (error instanceof ApplicationError) throw error;
      throw unavailable();
    }
  }

  // Thiếu RESET_OTP_PEPPER nghĩa là chức năng OTP chưa bật; DB máy đơn thì không tạo được account kèm hồ sơ (F05).
  private availablePepper(): string {
    const pepper = this.config.get<string>('resetOtpPepper');
    if (!pepper || !this.codes.supportsTransactions()) throw unavailable();
    return pepper;
  }
}

// US-01-F03: token_hash = HMAC-SHA256(RESET_OTP_PEPPER, "register|" + challenge + "|" + otp).
// Tiền tố "register|" làm mã đăng ký khác hẳn mã quên mật khẩu dù dùng chung pepper.
export function registrationTokenHash(pepper: string, challenge: string, otp: string): string {
  return hmacHex(pepper, `register|${challenge}|${otp}`);
}

// Số giây còn lại tới mốc time, làm tròn lên, ít nhất 1 (giá trị header Retry-After).
function secondsUntil(time: number, now: Date): number {
  return Math.max(1, Math.ceil((time - now.getTime()) / 1000));
}

function unavailable(): ApplicationError {
  return new ApplicationError(503, 'SERVICE_UNAVAILABLE', 'Dịch vụ chưa sẵn sàng, vui lòng thử lại');
}
