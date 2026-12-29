import { createTransport } from 'nodemailer';
import type { GmailApiConfiguration } from '../../config/auth.configuration';

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REQUEST_TIMEOUT_MS = 10_000;
const TOKEN_EXPIRY_BUFFER_MS = 30_000;

interface AccessToken {
  value: string;
  expiresAt: number;
}

export class GmailApiError extends Error {
  constructor(readonly stage: "token" | "send", readonly status?: number) {
    super("Gmail API request failed");
  }
}

export class GmailApiMailer {
  private readonly mime = createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  private accessToken?: AccessToken;
  private refreshing?: Promise<AccessToken>;

  constructor(private readonly config: GmailApiConfiguration) {}

  async send(to: string, subject: string, text: string): Promise<void> {
    const { message } = await this.mime.sendMail({ from: this.config.from, to, subject, text });
    if (!Buffer.isBuffer(message)) throw new GmailApiError("send");
    const raw = message.toString("base64url");
    const token = await this.getAccessToken();
    try {
      await this.deliver(raw, token.value);
    } catch (error) {
      // Chỉ thử lại khi Google từ chối access token. Timeout có thể xảy ra sau khi thư đã được nhận.
      if (!(error instanceof GmailApiError) || error.status !== 401) throw error;
      if (this.accessToken === token) this.accessToken = undefined;
      await this.deliver(raw, (await this.getAccessToken()).value);
    }
  }

  private getAccessToken(): Promise<AccessToken> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + TOKEN_EXPIRY_BUFFER_MS) {
      return Promise.resolve(this.accessToken);
    }
    this.refreshing ??= this.refreshAccessToken().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async refreshAccessToken(): Promise<AccessToken> {
    const startedAt = Date.now();
    try {
      const response = await fetch(TOKEN_URL, {
        method: "POST",
        body: new URLSearchParams({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          refresh_token: this.config.refreshToken,
          grant_type: "refresh_token",
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new GmailApiError("token", response.status);
      }
      const { access_token, expires_in } = await response.json() as { access_token?: unknown; expires_in?: unknown };
      if (typeof access_token !== "string" || !access_token || typeof expires_in !== "number" || !Number.isFinite(expires_in) || expires_in <= 0) {
        throw new GmailApiError("token");
      }
      this.accessToken = { value: access_token, expiresAt: startedAt + expires_in * 1000 };
      return this.accessToken;
    } catch (error) {
      if (error instanceof GmailApiError) throw error;
      throw new GmailApiError("token");
    }
  }

  private async deliver(raw: string, token: string): Promise<void> {
    const sender = encodeURIComponent(this.config.from);
    try {
      const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${sender}/messages/send`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) throw new GmailApiError("send", response.status);
    } catch (error) {
      if (error instanceof GmailApiError) throw error;
      throw new GmailApiError("send");
    }
  }
}
