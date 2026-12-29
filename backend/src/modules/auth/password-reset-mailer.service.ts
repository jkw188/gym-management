// Tầng hạ tầng: gửi thư chứa OTP cho quên mật khẩu (US-05) và đăng ký (US-01).
// Chỉ lo việc gửi thư; quyết định gửi cho ai, lúc nào nằm ở service của từng US.
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';
import type { GmailApiConfiguration, SmtpConfiguration } from '../../config/auth.configuration';
import { GmailApiError, GmailApiMailer } from './gmail-api-mailer';

@Injectable()
export class PasswordResetMailer {
  private transporter: Transporter | undefined;
  private gmailApiMailer?: GmailApiMailer;

  constructor(private readonly config: ConfigService) {}

  // US-05-TC14: không bao giờ ném lỗi ra ngoài, vì thư được gửi SAU khi đã trả 202, không còn ai nhận lỗi.
  // Lỗi chỉ ghi log mã lỗi an toàn: không ghi OTP, email, nội dung thư hay mật khẩu SMTP (US-05-TC05).
  async sendResetCode(email: string, otp: string): Promise<void> {
    // Mục 2 spec: thư chỉ nêu mã, hạn 10 phút và hướng dẫn bỏ qua khi không yêu cầu.
    await this.send(
      email,
      "Mã đặt lại mật khẩu Gym Management",
      [`Mã xác thực đặt lại mật khẩu của bạn là: ${otp}`, "Mã có hiệu lực trong 10 phút.", "Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua thư này."],
      "PASSWORD_RESET_EMAIL_FAILED",
    );
  }

  // US-01-F03: thư mã xác thực đăng ký, cùng cách gửi và cách ghi lỗi an toàn như thư quên mật khẩu.
  async sendRegistrationCode(email: string, otp: string): Promise<void> {
    await this.send(
      email,
      "Mã xác thực đăng ký Gym Management",
      [`Mã xác thực đăng ký tài khoản của bạn là: ${otp}`, "Mã có hiệu lực trong 10 phút.", "Nếu bạn không đăng ký tài khoản, hãy bỏ qua thư này."],
      "REGISTRATION_EMAIL_FAILED",
    );
  }

  // Gửi một thư văn bản. failureCode là mã ghi log khi gửi lỗi, để biết thư của chức năng nào bị lỗi.
  private async send(email: string, subject: string, lines: string[], failureCode: string): Promise<void> {
    const gmailApi = this.config.get<GmailApiConfiguration>("gmailApi");
    try {
      const text = lines.join("\n");
      if (gmailApi) {
        this.gmailApiMailer ??= new GmailApiMailer(gmailApi);
        await this.gmailApiMailer.send(email, subject, text);
        return;
      }
      await this.getTransporter().sendMail({ from: this.config.getOrThrow<SmtpConfiguration>("smtp").from, to: email, subject, text });
    } catch (error) {
      if (gmailApi) {
        console.error(JSON.stringify({
          timestamp: new Date().toISOString(),
          code: failureCode,
          gmailStage: error instanceof GmailApiError ? error.stage : "send",
          gmailStatus: error instanceof GmailApiError ? error.status : undefined,
        }));
        return;
      }
      // code (ví dụ ECONNECTION) và responseCode (ví dụ 550) chỉ nói loại lỗi, không chứa dữ liệu người dùng.
      const details = error as { code?: unknown; responseCode?: unknown };
      // Gửi thư lỗi thì chỉ ghi log, không ném lỗi ra cho người dùng.
      console.error(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          code: failureCode,
          smtpError: typeof details.code === "string" ? details.code : undefined,
          smtpResponseCode: typeof details.responseCode === "number" ? details.responseCode : undefined,
        }),
      );
    }
  }

  // Tạo kết nối SMTP lần đầu cần dùng, các lần sau dùng lại.
  private getTransporter(): Transporter {
    if (!this.transporter) {
      const smtp = this.config.getOrThrow<SmtpConfiguration>("smtp");
      this.transporter = createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: smtp.user, pass: smtp.pass },
        // Production bắt buộc mã hóa đường truyền (STARTTLS) khi không dùng cổng TLS ngay từ đầu.
        requireTLS: !smtp.secure && this.config.get("nodeEnv") === "production",
        // Máy chủ thư treo thì bỏ sau vài giây, không giữ kết nối mãi.
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
      });
    }
    return this.transporter;
  }
}
