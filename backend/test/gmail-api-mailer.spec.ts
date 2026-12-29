import { ConfigService } from '@nestjs/config';
import { simpleParser } from 'mailparser';
import { readAuthConfiguration } from '../src/config/auth.configuration';
import { PasswordResetMailer } from '../src/modules/auth/password-reset-mailer.service';

const env = {
  JWT_ACCESS_SECRET: "j".repeat(32),
  RESET_OTP_PEPPER: "p".repeat(32),
  OTP_EMAIL_TRANSPORT: "gmail-api",
  GMAIL_FROM: "sender@gmail.com",
  GMAIL_CLIENT_ID: "test-client",
  GMAIL_CLIENT_SECRET: "test-secret",
  GMAIL_REFRESH_TOKEN: "test-refresh-token",
};

const tokenUrl = "https://oauth2.googleapis.com/token";
const sendUrl = "https://gmail.googleapis.com/gmail/v1/users/sender%40gmail.com/messages/send";
const token = (value: string) => Response.json({ access_token: value, expires_in: 3600 });

describe("Gmail API OTP delivery", () => {
  afterEach(() => jest.restoreAllMocks());

  it("requires Google credentials and an OTP pepper when Gmail API is selected", () => {
    expect(readAuthConfiguration(env).smtp).toBeUndefined();
    expect(() => readAuthConfiguration({ ...env, RESET_OTP_PEPPER: "" })).toThrow("RESET_OTP_PEPPER");
    expect(() => readAuthConfiguration({ ...env, GMAIL_REFRESH_TOKEN: "" })).toThrow("GMAIL_REFRESH_TOKEN");
  });

  it("sends UTF-8 registration and password reset emails from the authorized account", async () => {
    const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (url === tokenUrl) return token("first-access-token");
      return Response.json({ id: "message-1" });
    });
    const mailer = new PasswordResetMailer(new ConfigService(readAuthConfiguration(env)));

    await Promise.all([
      mailer.sendRegistrationCode("register@example.com", "123456"),
      mailer.sendResetCode("reset@example.com", "654321"),
    ]);

    const tokenCalls = fetch.mock.calls.filter(([url]) => url === tokenUrl);
    expect(tokenCalls).toHaveLength(1);
    expect(Object.fromEntries(tokenCalls[0][1]?.body as URLSearchParams)).toEqual({
      client_id: env.GMAIL_CLIENT_ID,
      client_secret: env.GMAIL_CLIENT_SECRET,
      refresh_token: env.GMAIL_REFRESH_TOKEN,
      grant_type: "refresh_token",
    });
    const sends = fetch.mock.calls.filter(([url]) => url === sendUrl);
    expect(sends).toHaveLength(2);
    const messages = await Promise.all(sends.map(async ([, request]) => {
      expect(new Headers(request?.headers).get("authorization")).toBe("Bearer first-access-token");
      const { raw } = JSON.parse(request?.body as string) as { raw: string };
      return simpleParser(Buffer.from(raw, "base64url"));
    }));
    expect(messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ subject: "Mã xác thực đăng ký Gym Management", text: expect.stringContaining("123456") }),
      expect.objectContaining({ subject: "Mã đặt lại mật khẩu Gym Management", text: expect.stringContaining("654321") }),
    ]));
    for (const message of messages) expect(message.from?.value[0]?.address).toBe(env.GMAIL_FROM);
    expect(messages.map((message) => message.to).flat().map((to) => to?.value[0]?.address)).toEqual(
      expect.arrayContaining(["register@example.com", "reset@example.com"]),
    );
  });

  it("refreshes a rejected access token and logs only safe fields if delivery fails", async () => {
    const fetch = jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(token("rejected-token"))
      .mockResolvedValueOnce(new Response("invalid access token", { status: 401 }))
      .mockResolvedValueOnce(token("refreshed-token"))
      .mockResolvedValueOnce(new Response("private@example.com 123456 test-secret", { status: 403 }));
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const mailer = new PasswordResetMailer(new ConfigService(readAuthConfiguration(env)));

    await mailer.sendRegistrationCode("private@example.com", "123456");

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([tokenUrl, sendUrl, tokenUrl, sendUrl]);
    expect(new Headers(fetch.mock.calls[3][1]?.headers).get("authorization")).toBe("Bearer refreshed-token");
    expect(JSON.parse(log.mock.calls[0][0] as string)).toEqual({
      timestamp: expect.any(String),
      code: "REGISTRATION_EMAIL_FAILED",
      gmailStage: "send",
      gmailStatus: 403,
    });
  });
});
