// Kiểm thử backend (Jest, unit) – US-68 bước 1: ký/kiểm chữ ký VNPAY, đổi tiền VND×100, ngày GMT+7, cấu hình chỉ Sandbox.
// Test tự tính chữ ký độc lập bằng node:crypto theo quy tắc VNPAY PAY 2.1.0 (spec US-68-F03), không dùng lại code nghiệp vụ.
import { createHmac } from "node:crypto";
import {
  buildOrderInfo,
  buildPaymentUrl,
  formatVnpayDate,
  fromVnpayAmount,
  parseVnpayDate,
  signParams,
  toVnpayAmount,
  verifyQuery,
} from "../src/modules/payments/vnpay-signer";
import { readVnpayConfig } from "../src/modules/payments/vnpay.config";

const SECRET = "TESTSECRETTESTSECRETTESTSECRET12";
const PAY_URL = "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html";

// Quy tắc VNPAY: bỏ giá trị rỗng và vnp_SecureHash/vnp_SecureHashType, sắp key tăng dần,
// encode từng key/giá trị kiểu URL (khoảng trắng thành +), nối key=value bằng &, rồi HMAC-SHA512 dạng hex.
function expectedHash(params: Record<string, string>, secret = SECRET) {
  const encode = (text: string) =>
    encodeURIComponent(text).replace(/%20/g, "+");
  const data = Object.keys(params)
    .filter(
      (key) =>
        params[key] !== "" &&
        key !== "vnp_SecureHash" &&
        key !== "vnp_SecureHashType",
    )
    .sort()
    .map((key) => `${encode(key)}=${encode(params[key])}`)
    .join("&");
  return createHmac("sha512", secret)
    .update(Buffer.from(data, "utf-8"))
    .digest("hex");
}

// Tham số của TC01: transaction PENDING 500000 đồng.
const payParams = (): Record<string, string> => ({
  vnp_Version: "2.1.0",
  vnp_Command: "pay",
  vnp_TmnCode: "GYMTEST1",
  vnp_Amount: "50000000",
  vnp_CurrCode: "VND",
  vnp_TxnRef: "6756a1b2c3d4e5f601234567",
  vnp_OrderInfo: "Thanh toan giao dich GD0001",
  vnp_OrderType: "other",
  vnp_Locale: "vn",
  vnp_ReturnUrl: "http://localhost:3000/api/payments/vnpay/return",
  vnp_IpAddr: "127.0.0.1",
  vnp_CreateDate: "20261208103000",
  vnp_ExpireDate: "20261208104500",
});

// Kết quả VNPAY trả về (IPN/Return) đã ký đúng bằng SECRET.
const signedReceipt = (): Record<string, unknown> => {
  const params: Record<string, string> = {
    vnp_Amount: "50000000",
    vnp_BankCode: "NCB",
    vnp_OrderInfo: "Thanh toan giao dich GD0001",
    vnp_PayDate: "20261208103512",
    vnp_ResponseCode: "00",
    vnp_TmnCode: "GYMTEST1",
    vnp_TransactionNo: "14712345",
    vnp_TransactionStatus: "00",
    vnp_TxnRef: "6756a1b2c3d4e5f601234567",
  };
  return {
    ...params,
    vnp_SecureHashType: "HmacSHA512",
    vnp_SecureHash: expectedHash(params),
  };
};

describe("US-68 bước 1 – ký URL thanh toán (AC01)", () => {
  it("US-68-TC01: signParams ra đúng HMAC-SHA512 theo quy tắc sort/encode của VNPAY", () => {
    expect(signParams(payParams(), SECRET)).toBe(expectedHash(payParams()));
  });

  it("US-68-TC01: URL thanh toán đúng host cấu hình, có vnp_Amount=50000000, vnp_TxnRef và chữ ký tự tính lại khớp", () => {
    const url = new URL(buildPaymentUrl(PAY_URL, payParams(), SECRET));
    expect(`${url.origin}${url.pathname}`).toBe(PAY_URL);
    expect(url.searchParams.get("vnp_Amount")).toBe("50000000");
    expect(url.searchParams.get("vnp_TxnRef")).toBe("6756a1b2c3d4e5f601234567");
    expect(url.searchParams.get("vnp_TmnCode")).toBe("GYMTEST1");
    expect(url.searchParams.get("vnp_SecureHash")).toBe(
      expectedHash(payParams()),
    );
  });

  it("US-68-TC01: khoảng trắng trong vnp_OrderInfo được encode thành + trong URL", () => {
    const url = buildPaymentUrl(PAY_URL, payParams(), SECRET);
    expect(url).toContain("vnp_OrderInfo=Thanh+toan+giao+dich+GD0001");
  });

  it("US-68-TC01: tham số rỗng không đưa vào chuỗi ký", () => {
    expect(signParams({ ...payParams(), vnp_BankCode: "" }, SECRET)).toBe(
      expectedHash(payParams()),
    );
  });

  it("US-68-TC01: số tiền gửi VNPAY = VND × 100, tính chính xác kể cả số lớn (không dùng float)", () => {
    expect(toVnpayAmount("500000")).toBe("50000000");
    expect(toVnpayAmount("9007199254740993")).toBe("900719925474099300");
  });

  it.each(["1000.5", "-1", "0", "abc", ""])(
    'US-68-TC01: từ chối số tiền không phải số nguyên dương "%s"',
    (value) => {
      expect(() => toVnpayAmount(value)).toThrow();
    },
  );

  it("US-68-TC01: vnp_CreateDate định dạng yyyyMMddHHmmss theo GMT+7, không theo giờ máy", () => {
    // 17:30:05 UTC ngày 08/12 = 00:30:05 ngày 09/12 giờ Việt Nam.
    expect(formatVnpayDate(new Date("2026-12-08T17:30:05Z"))).toBe(
      "20261209003005",
    );
  });
});

describe("US-68 bước 1 – kiểm chữ ký kết quả VNPAY trả về (AC02)", () => {
  it("US-68-TC08: kết quả ký đúng thì verifyQuery trả true (bỏ qua vnp_SecureHashType)", () => {
    expect(verifyQuery(signedReceipt(), SECRET)).toBe(true);
  });

  it("US-68-TC08: sửa vnp_ResponseCode sau khi ký thì chữ ký sai", () => {
    expect(
      verifyQuery({ ...signedReceipt(), vnp_ResponseCode: "24" }, SECRET),
    ).toBe(false);
  });

  it("US-68-TC08: sửa vnp_Amount sau khi ký thì chữ ký sai", () => {
    expect(verifyQuery({ ...signedReceipt(), vnp_Amount: "100" }, SECRET)).toBe(
      false,
    );
  });

  it("US-68-TC08: ký bằng secret khác thì chữ ký sai", () => {
    expect(
      verifyQuery(signedReceipt(), "ANOTHERSECRETANOTHERSECRET123456"),
    ).toBe(false);
  });

  it("US-68-TC08: thiếu vnp_SecureHash thì chữ ký sai", () => {
    const receipt = signedReceipt();
    delete receipt.vnp_SecureHash;
    expect(verifyQuery(receipt, SECRET)).toBe(false);
  });

  it("US-68-TC08: chữ ký sai độ dài trả false, không ném lỗi", () => {
    expect(
      verifyQuery({ ...signedReceipt(), vnp_SecureHash: "abc" }, SECRET),
    ).toBe(false);
  });

  it("US-68-TC08: field lặp (query thành mảng) bị chặn", () => {
    const receipt = signedReceipt();
    expect(
      verifyQuery(
        { ...receipt, vnp_TxnRef: ["6756a1b2c3d4e5f601234567", "other"] },
        SECRET,
      ),
    ).toBe(false);
  });

  it("US-68-TC08: đổi vnp_Amount về VND chính xác", () => {
    expect(fromVnpayAmount("50000000")).toBe("500000");
    expect(fromVnpayAmount("900719925474099300")).toBe("9007199254740993");
  });

  it("US-68-TC08: vnp_PayDate parse theo GMT+7", () => {
    expect(parseVnpayDate("20261209003005")?.toISOString()).toBe(
      "2026-12-08T17:30:05.000Z",
    );
  });

  it.each(["", "2026120900300", "20261332003005", "abcdefghijklmn"])(
    'US-68-TC08: vnp_PayDate sai "%s" trả null (để mở case MISSING_PAY_DATE)',
    (value) => {
      expect(parseVnpayDate(value)).toBeNull();
    },
  );
});

describe("US-68 bước 1 – cấu hình chỉ cho Sandbox (AC05)", () => {
  const sandboxEnv = (): Record<string, string | undefined> => ({
    VNPAY_TMN_CODE: "GYMTEST1",
    VNPAY_HASH_SECRET: SECRET,
    VNPAY_PAY_URL: PAY_URL,
    VNPAY_API_URL:
      "https://sandbox.vnpayment.vn/merchant_webapi/api/transaction",
    VNPAY_RETURN_URL: "http://localhost:3000/api/payments/vnpay/return",
    VNPAY_FRONTEND_RESULT_URL: "http://localhost:5173/member/vnpay-result",
    VNPAY_EXPIRE_MINUTES: "15",
    VNPAY_ENVIRONMENT: "SANDBOX",
  });

  it("US-68-TC24: cấu hình Sandbox hợp lệ được đọc đúng", () => {
    expect(readVnpayConfig(sandboxEnv())).toMatchObject({
      tmnCode: "GYMTEST1",
      hashSecret: SECRET,
      payUrl: PAY_URL,
      environment: "SANDBOX",
      expireMinutes: 15,
    });
  });

  it("US-68-TC24: VNPAY_ENVIRONMENT khác SANDBOX bị từ chối", () => {
    expect(() =>
      readVnpayConfig({ ...sandboxEnv(), VNPAY_ENVIRONMENT: "PRODUCTION" }),
    ).toThrow();
  });

  it("US-68-TC24: URL thanh toán host production bị từ chối", () => {
    expect(() =>
      readVnpayConfig({
        ...sandboxEnv(),
        VNPAY_PAY_URL: "https://pay.vnpay.vn/vpcpay.html",
      }),
    ).toThrow();
  });

  it("US-68-TC24: URL QUERYDR/REFUND host production bị từ chối", () => {
    expect(() =>
      readVnpayConfig({
        ...sandboxEnv(),
        VNPAY_API_URL:
          "https://merchant.vnpay.vn/merchant_webapi/api/transaction",
      }),
    ).toThrow();
  });

  it("US-68-TC24: host giả dạng sandbox (sandbox.vnpayment.vn.evil.com) bị từ chối", () => {
    expect(() =>
      readVnpayConfig({
        ...sandboxEnv(),
        VNPAY_PAY_URL:
          "https://sandbox.vnpayment.vn.evil.com/paymentv2/vpcpay.html",
      }),
    ).toThrow();
  });
});

describe("US-68 bước 1 – nội dung vnp_OrderInfo (F03)", () => {
  it('US-68-TC01: mã giao dịch TX-<hex> bị bỏ dấu - → "Thanh toan giao dich TX<hex>"', () => {
    expect(buildOrderInfo("TX-6b18f34edcc55c6ba74aca1f")).toBe(
      "Thanh toan giao dich TX6b18f34edcc55c6ba74aca1f",
    );
  });
  it("US-68-TC01: bỏ dấu tiếng Việt (kể cả đ/Đ) trong mã", () => {
    expect(buildOrderInfo("Đơn-đặc-biệt")).toBe(
      "Thanh toan giao dich Dondacbiet",
    );
  });
  it("US-68-TC01: bỏ các ký tự encodeURIComponent để nguyên mà VNPAY encode (! ' ( ) * ~) và ký tự đặc biệt khác", () => {
    expect(buildOrderInfo("GD!'()*~#&=+/0001")).toBe(
      "Thanh toan giao dich GD0001",
    );
  });
  it("US-68-TC01: gộp nhiều khoảng trắng thành một và bỏ khoảng trắng hai đầu", () => {
    expect(buildOrderInfo("  GD   0001  ")).toBe(
      "Thanh toan giao dich GD 0001",
    );
  });
  it("US-68-TC01: kết quả chỉ còn chữ, số và khoảng trắng", () => {
    expect(buildOrderInfo("TX-ab_c.12@3")).toMatch(/^[A-Za-z0-9 ]+$/);
  });
});
