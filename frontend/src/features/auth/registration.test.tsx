// Tầng kiểm thử frontend (Vitest + Testing Library): trang /register 2 bước của US-01 bản 1.1 (bước 4).
// TC13 (lỗi 409/429/503/mạng), TC21 (bước 1 → bước 2 → thành công), TC22 (gửi lại mã, sửa thông tin, bấm kép).
// API được giả ở apiClient.publicPost theo đúng đường dẫn trong spec, không phụ thuộc tên hàm trong *.api.ts.
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ApiClient, ApiError, apiClient } from "../../api/client";
import { AuthProvider } from "./AuthProvider";
import { LoginPage } from "./LoginPage";
import { AuthScreen } from "./AuthScreen";
import { RegisterPage } from "./RegisterPage";
import { rolePaths } from "./auth.routes";
import type { AuthSnapshot, RoleCode } from "./auth.types";

it("switches login and registration inside the same illustrated screen", async () => {
  const { container } = render(
    <MemoryRouter initialEntries={["/login"]}>
      <Routes>
        <Route element={<AuthScreen />}>
          <Route path="/login" element={<h2>Biểu mẫu đăng nhập</h2>} />
          <Route path="/register" element={<h2>Biểu mẫu đăng ký</h2>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  const photo = container.querySelector(".jk-auth-photo");
  const nav = screen.getByRole("navigation", {
    name: "Đăng nhập hoặc đăng ký",
  });
  await userEvent.click(within(nav).getByRole("link", { name: "Đăng ký" }));
  expect(container.querySelector(".jk-auth-photo")).toBe(photo);
  expect(
    container.querySelector(".jk-auth-surface")?.getAttribute("data-mode"),
  ).toBe("register");
  expect(
    screen.getByRole("heading", { name: "Biểu mẫu đăng ký" }),
  ).toBeDefined();
  expect(
    screen.queryByRole("heading", { name: "Biểu mẫu đăng nhập" }),
  ).toBeNull();
});

// F01: password không trim, nên dữ liệu mẫu có khoảng trắng đầu/cuối và emoji.
const password = "  Mật khẩu US-01 😀  ";
const identity = {
  fullName: "Nguyễn Văn A",
  phone: "0901234567",
  email: "khach.us01@example.com",
};
const challenge = "challenge-us01-dau-tien";
const otp = "048213";
const codeResponse = { challenge, expiresInSeconds: 600 };
const result = { id: "a".repeat(24), nextAction: "LOGIN" as const };
const requestCodePath = "/auth/register/request-code";
const registerPath = "/auth/register";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// Nhãn và nút lấy đúng chữ trong mục 2 của spec.
const ui = {
  fullName: "Họ tên",
  phone: "Số điện thoại",
  email: /^Email/,
  password: "Mật khẩu",
  confirmPassword: "Xác nhận mật khẩu",
  // "ô mã 6 số": spec không nêu chữ trên nhãn, chỉ cần nhãn bắt đầu bằng "Mã".
  otp: /^Mã/,
  sendCode: "Gửi mã",
  confirm: "Xác nhận",
  resend: /Gửi lại mã/,
  edit: "Sửa thông tin",
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Path() {
  const location = useLocation();
  return (
    <div aria-label="Đường dẫn">{location.pathname + location.search}</div>
  );
}

function setup(snapshot: AuthSnapshot = { status: "anonymous", user: null }) {
  vi.spyOn(apiClient, "getSnapshot").mockReturnValue(snapshot);
  vi.spyOn(apiClient, "subscribe").mockImplementation(() => () => {});
  vi.spyOn(apiClient, "restore").mockResolvedValue();
  return render(
    <MemoryRouter initialEntries={["/register"]}>
      <AuthProvider>
        <Path />
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/login" element={<LoginPage />} />
          {Object.values(rolePaths).map((path) => (
            <Route
              key={path}
              path={path}
              element={<p>Không gian tài khoản</p>}
            />
          ))}
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

type Call = { path: string; body: Record<string, unknown> };
type Handler = (body: Record<string, unknown>) => Promise<unknown>;

// Giả backend: ghi lại mọi lần gọi; mặc định gửi mã trả 202 {challenge}, xác nhận trả 201.
function fakeApi(handlers: { requestCode?: Handler; register?: Handler } = {}) {
  const calls: Call[] = [];
  vi.spyOn(apiClient, "publicPost").mockImplementation(((
    path: string,
    body: unknown,
  ) => {
    const data = body as Record<string, unknown>;
    calls.push({ path, body: data });
    if (path === requestCodePath)
      return handlers.requestCode
        ? handlers.requestCode(data)
        : Promise.resolve(codeResponse);
    if (path === registerPath)
      return handlers.register
        ? handlers.register(data)
        : Promise.resolve(result);
    return Promise.reject(new Error(`Đường dẫn không có trong spec: ${path}`));
  }) as typeof apiClient.publicPost);
  return {
    calls,
    requestCodeCalls: () =>
      calls.filter((call) => call.path === requestCodePath),
    registerCalls: () => calls.filter((call) => call.path === registerPath),
  };
}

async function fillStep1(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(ui.fullName), identity.fullName);
  await user.type(screen.getByLabelText(ui.phone), identity.phone);
  await user.type(screen.getByLabelText(ui.email), identity.email);
  await user.type(screen.getByLabelText(ui.password), password);
  await user.type(screen.getByLabelText(ui.confirmPassword), password);
}

// Điền bước 1, bấm "Gửi mã" và chờ hiện ô nhập mã của bước 2.
async function goToStep2(user: ReturnType<typeof userEvent.setup>) {
  await fillStep1(user);
  await user.click(screen.getByRole("button", { name: ui.sendCode }));
  return screen.findByLabelText(ui.otp);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

// Lỗi backend thường gặp ở cả hai bước (TC13). Lỗi mạng: ApiError không có status.
const statusErrors = [
  new ApiError(
    "Không thể dùng thông tin định danh",
    409,
    undefined,
    undefined,
    undefined,
    "REGISTRATION_CONFLICT",
  ),
  new ApiError(
    "Vui lòng liên hệ quầy để hỗ trợ",
    409,
    undefined,
    undefined,
    undefined,
    "REGISTRATION_NEEDS_HELP",
  ),
  new ApiError(
    "Quá nhiều yêu cầu",
    429,
    undefined,
    undefined,
    60,
    "TOO_MANY_REQUESTS",
  ),
  new ApiError(
    "Dịch vụ chưa sẵn sàng",
    503,
    undefined,
    undefined,
    undefined,
    "SERVICE_UNAVAILABLE",
  ),
];
const networkError = new ApiError("Không kết nối được máy chủ");

describe("US-01 public registration client", () => {
  it.each([409, 503, 401])(
    "sends one POST on status %s and never refreshes or authenticates",
    async (status) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          json(
            {
              error: {
                code: "REGISTRATION_CONFLICT",
                message: "Không đăng ký được",
              },
            },
            status,
          ),
        );
      const client = new ApiClient("http://localhost:3000/api", fetcher);
      await expect(
        client.publicPost(requestCodePath, identity),
      ).rejects.toMatchObject({ status });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher.mock.calls[0][0]).toBe(
        "http://localhost:3000/api/auth/register/request-code",
      );
      expect(
        new Headers(fetcher.mock.calls[0][1]?.headers).has("Authorization"),
      ).toBe(false);
      expect(client.getAccessToken()).toBeNull();
    },
  );

  it("does not repeat a POST after transport failure or a lost/malformed success response", async () => {
    for (const fetcher of [
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline")),
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("{", { status: 201 })),
    ]) {
      const client = new ApiClient("http://localhost:3000/api", fetcher);
      await expect(
        client.publicPost(registerPath, {
          ...identity,
          password,
          challenge,
          otp,
        }),
      ).rejects.toBeInstanceOf(ApiError);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });
});

describe("US-01 RegisterPage 2 bước", () => {
  // ---------- US-01-TC21: bước 1 → bước 2 → thành công ----------

  it('US-01-TC21: bước 1 có đủ họ tên, số điện thoại, email, mật khẩu, xác nhận mật khẩu và nút "Gửi mã"', () => {
    setup();

    for (const label of [
      ui.fullName,
      ui.phone,
      ui.email,
      ui.password,
      ui.confirmPassword,
    ])
      expect(screen.getByLabelText(label)).toBeDefined();
    expect(screen.getByRole("button", { name: ui.sendCode })).toBeDefined();
    expect(screen.queryByLabelText(ui.otp)).toBeNull();
  });

  it('US-01-TC21: "Gửi mã" chỉ gửi fullName, phone, email (không có password, confirmPassword)', async () => {
    setup();
    const api = fakeApi();
    const user = userEvent.setup();

    await goToStep2(user);

    expect(api.requestCodeCalls()).toHaveLength(1);
    expect(api.requestCodeCalls()[0].body).toEqual(identity);
    expect(api.registerCalls()).toHaveLength(0);
  });

  it('US-01-TC21: bước 2 có ô mã, nút "Xác nhận", "Gửi lại mã", "Sửa thông tin"', async () => {
    setup();
    fakeApi();
    const user = userEvent.setup();

    await goToStep2(user);

    expect(screen.getByRole("button", { name: ui.confirm })).toBeDefined();
    expect(screen.getByRole("button", { name: ui.resend })).toBeDefined();
    expect(screen.getByRole("button", { name: ui.edit })).toBeDefined();
  });

  it('US-01-TC21: "Xác nhận" gửi fullName, phone, email, password (không trim), challenge, otp; thành công thì sang đăng nhập', async () => {
    setup();
    const api = fakeApi();
    const login = vi.spyOn(apiClient, "login");
    const user = userEvent.setup();
    await goToStep2(user);

    await user.type(screen.getByLabelText(ui.otp), otp);
    await user.click(screen.getByRole("button", { name: ui.confirm }));

    expect(
      await screen.findByRole("heading", { name: "Đăng nhập" }),
    ).toBeDefined();
    expect(api.registerCalls()).toHaveLength(1);
    expect(api.registerCalls()[0].body).toEqual({
      ...identity,
      password,
      challenge,
      otp,
    });
    expect(screen.getByLabelText("Đường dẫn").textContent).toMatch(/^\/login/);
    // Không tự đăng nhập: khách đăng nhập qua US-02.
    expect(login).not.toHaveBeenCalled();
  });

  it("US-01-TC21: mật khẩu chỉ giữ trong state, không ghi vào localStorage/sessionStorage", async () => {
    setup();
    fakeApi();
    const storage = vi.spyOn(Storage.prototype, "setItem");
    const user = userEvent.setup();
    await goToStep2(user);

    await user.type(screen.getByLabelText(ui.otp), otp);
    await user.click(screen.getByRole("button", { name: ui.confirm }));
    await screen.findByRole("heading", { name: "Đăng nhập" });

    const written = storage.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(written).not.toContain(password);
    expect(written).not.toContain(password.trim());
  });

  it("US-01-TC21: kiểm tra tại chỗ: thiếu email thì không gửi mã, focus vào ô email", async () => {
    setup();
    const api = fakeApi();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(ui.fullName), identity.fullName);
    await user.type(screen.getByLabelText(ui.phone), identity.phone);
    await user.type(screen.getByLabelText(ui.password), password);
    await user.type(screen.getByLabelText(ui.confirmPassword), password);

    await user.click(screen.getByRole("button", { name: ui.sendCode }));

    expect(api.calls).toHaveLength(0);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText(ui.email)),
    );
  });

  it("US-01-TC21: kiểm tra tại chỗ: xác nhận mật khẩu không khớp thì không gửi mã", async () => {
    setup();
    const api = fakeApi();
    const user = userEvent.setup();
    await fillStep1(user);
    await user.clear(screen.getByLabelText(ui.confirmPassword));
    await user.type(
      screen.getByLabelText(ui.confirmPassword),
      "khac-mat-khau-123",
    );

    await user.click(screen.getByRole("button", { name: ui.sendCode }));

    expect(api.calls).toHaveLength(0);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByLabelText(ui.confirmPassword),
      ),
    );
  });

  // ---------- US-01-TC22: gửi lại mã, sửa thông tin, bấm kép ----------

  // Chỉ giả bộ hẹn giờ và Date; không dùng findBy/waitFor khi đồng hồ giả đang chạy (giống test US-05).
  async function step2WithFakeTimers(api = fakeApi()) {
    setup();
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    // Testing Library chỉ tự đẩy đồng hồ giả khi thấy biến `jest`; Vitest không có nên gán `jest` trỏ tới `vi`.
    vi.stubGlobal("jest", vi);
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });
    await fillStep1(user);
    await user.click(screen.getByRole("button", { name: ui.sendCode }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    return { user, api };
  }

  async function passSeconds(seconds: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(seconds * 1000);
    });
  }

  function resendButton() {
    return screen.getByRole("button", { name: ui.resend }) as HTMLButtonElement;
  }

  it('US-01-TC22: "Gửi lại mã" bị khóa 60 giây sau khi gửi mã, đủ 60 giây mới bấm được', async () => {
    await step2WithFakeTimers();

    expect(resendButton().disabled).toBe(true);
    await passSeconds(59);
    expect(resendButton().disabled).toBe(true);
    await passSeconds(1);
    expect(resendButton().disabled).toBe(false);
  });

  it("US-01-TC22: gửi lại mã gửi lại đúng fullName, phone, email; xác nhận dùng challenge mới; khóa lại 60 giây", async () => {
    const api = fakeApi({
      requestCode: async () =>
        api.requestCodeCalls().length === 1
          ? codeResponse
          : { challenge: "challenge-moi", expiresInSeconds: 600 },
    });
    const { user } = await step2WithFakeTimers(api);
    await passSeconds(60);

    await user.click(resendButton());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(api.requestCodeCalls()).toHaveLength(2);
    expect(api.requestCodeCalls()[1].body).toEqual(identity);
    expect(resendButton().disabled).toBe(true);
    await user.type(screen.getByLabelText(ui.otp), otp);
    await user.click(screen.getByRole("button", { name: ui.confirm }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.registerCalls()[0].body.challenge).toBe("challenge-moi");
  });

  it('US-01-TC22: bấm kép "Gửi lại mã" chỉ gửi một request', async () => {
    const pending = deferred<unknown>();
    const api = fakeApi({
      requestCode: () =>
        api.requestCodeCalls().length === 1
          ? Promise.resolve(codeResponse)
          : pending.promise,
    });
    const { user } = await step2WithFakeTimers(api);
    await passSeconds(60);

    await user.dblClick(resendButton());

    expect(api.requestCodeCalls()).toHaveLength(2);
    pending.resolve(codeResponse);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  });

  it('US-01-TC22: "Sửa thông tin" quay lại bước 1, giữ nguyên họ tên, số điện thoại, email, mật khẩu', async () => {
    setup();
    fakeApi();
    const user = userEvent.setup();
    await goToStep2(user);

    await user.click(screen.getByRole("button", { name: ui.edit }));

    expect(
      await screen.findByRole("button", { name: ui.sendCode }),
    ).toBeDefined();
    expect(screen.getByLabelText(ui.fullName)).toHaveProperty(
      "value",
      identity.fullName,
    );
    expect(screen.getByLabelText(ui.phone)).toHaveProperty(
      "value",
      identity.phone,
    );
    expect(screen.getByLabelText(ui.email)).toHaveProperty(
      "value",
      identity.email,
    );
    expect(screen.getByLabelText(ui.password)).toHaveProperty(
      "value",
      password,
    );
    expect(screen.getByLabelText(ui.confirmPassword)).toHaveProperty(
      "value",
      password,
    );
  });

  it('US-01-TC22: bấm kép "Gửi mã" chỉ gửi một request; đang gửi thì nút bị khóa', async () => {
    setup();
    const pending = deferred<unknown>();
    const api = fakeApi({ requestCode: () => pending.promise });
    const user = userEvent.setup();
    await fillStep1(user);
    const button = screen.getByRole("button", { name: ui.sendCode });

    await user.dblClick(button);

    expect(api.requestCodeCalls()).toHaveLength(1);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    pending.resolve(codeResponse);
    expect(await screen.findByLabelText(ui.otp)).toBeDefined();
  });

  it('US-01-TC22: bấm kép "Xác nhận" chỉ gửi một request; đang gửi thì nút bị khóa', async () => {
    setup();
    const pending = deferred<unknown>();
    const api = fakeApi({ register: () => pending.promise });
    const user = userEvent.setup();
    await goToStep2(user);
    await user.type(screen.getByLabelText(ui.otp), otp);
    const button = screen.getByRole("button", { name: ui.confirm });

    await user.dblClick(button);

    expect(api.registerCalls()).toHaveLength(1);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    pending.resolve(result);
    expect(
      await screen.findByRole("heading", { name: "Đăng nhập" }),
    ).toBeDefined();
  });

  // ---------- US-01-TC13: lỗi 409/429/503/mạng ----------

  it.each([...statusErrors, networkError])(
    'US-01-TC13: bước 1 lỗi "%s": giữ dữ liệu, hiện lỗi có focus, không tự gửi lại',
    async (error) => {
      setup();
      const api = fakeApi({ requestCode: () => Promise.reject(error) });
      const user = userEvent.setup();
      await fillStep1(user);

      await user.click(screen.getByRole("button", { name: ui.sendCode }));

      const alert = await screen.findByRole("alert");
      await waitFor(() => expect(document.activeElement).toBe(alert));
      if (error.status !== undefined)
        expect(alert.textContent).toContain(error.message);
      else expect(alert.textContent!.trim().length).toBeGreaterThan(0);
      expect(screen.getByLabelText(ui.fullName)).toHaveProperty(
        "value",
        identity.fullName,
      );
      expect(screen.getByLabelText(ui.phone)).toHaveProperty(
        "value",
        identity.phone,
      );
      expect(screen.getByLabelText(ui.email)).toHaveProperty(
        "value",
        identity.email,
      );
      expect(screen.getByLabelText(ui.password)).toHaveProperty(
        "value",
        password,
      );
      expect(screen.queryByLabelText(ui.otp)).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(api.calls).toHaveLength(1);
      expect(screen.getByRole("button", { name: ui.sendCode })).toHaveProperty(
        "disabled",
        false,
      );
    },
  );

  it("US-01-TC13: bước 1 lỗi 429 có Retry-After thì báo số giây phải chờ", async () => {
    setup();
    fakeApi({ requestCode: () => Promise.reject(statusErrors[2]) });
    const user = userEvent.setup();
    await fillStep1(user);

    await user.click(screen.getByRole("button", { name: ui.sendCode }));

    expect((await screen.findByRole("alert")).textContent).toContain("60 giây");
  });

  it("US-01-TC13: bước 1 lỗi field từ backend hiện cạnh ô đó, focus vào ô, giữ dữ liệu", async () => {
    setup();
    fakeApi({
      requestCode: () =>
        Promise.reject(
          new ApiError("Dữ liệu không hợp lệ", 400, "request-1", [
            { field: "email", message: "Email không hợp lệ trên server" },
          ]),
        ),
    });
    const user = userEvent.setup();
    await fillStep1(user);

    await user.click(screen.getByRole("button", { name: ui.sendCode }));

    expect(
      await screen.findByText("Email không hợp lệ trên server"),
    ).toBeDefined();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText(ui.email)),
    );
    expect(screen.getByLabelText(ui.fullName)).toHaveProperty(
      "value",
      identity.fullName,
    );
  });

  it.each([
    new ApiError(
      "Mã xác thực không hợp lệ hoặc đã hết hạn",
      400,
      undefined,
      undefined,
      undefined,
      "REGISTRATION_CODE_INVALID",
    ),
    ...statusErrors,
    networkError,
  ])(
    'US-01-TC13: bước 2 lỗi "%s": vẫn ở bước 2, giữ mã đã nhập, hiện lỗi có focus, không tự gửi lại',
    async (error) => {
      setup();
      const api = fakeApi({ register: () => Promise.reject(error) });
      const user = userEvent.setup();
      await goToStep2(user);
      await user.type(screen.getByLabelText(ui.otp), otp);

      await user.click(screen.getByRole("button", { name: ui.confirm }));

      const alert = await screen.findByRole("alert");
      await waitFor(() => expect(document.activeElement).toBe(alert));
      if (error.status !== undefined)
        expect(alert.textContent).toContain(error.message);
      else expect(alert.textContent!.trim().length).toBeGreaterThan(0);
      expect(screen.getByLabelText(ui.otp)).toHaveProperty("value", otp);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(api.registerCalls()).toHaveLength(1);
      expect(api.requestCodeCalls()).toHaveLength(1);
      expect(screen.getByRole("button", { name: ui.confirm })).toHaveProperty(
        "disabled",
        false,
      );
    },
  );

  it('US-01-TC13: lỗi ở bước 2 rồi "Sửa thông tin" vẫn còn đủ dữ liệu bước 1', async () => {
    setup();
    fakeApi({ register: () => Promise.reject(statusErrors[0]) });
    const user = userEvent.setup();
    await goToStep2(user);
    await user.type(screen.getByLabelText(ui.otp), otp);
    await user.click(screen.getByRole("button", { name: ui.confirm }));
    await screen.findByRole("alert");

    await user.click(screen.getByRole("button", { name: ui.edit }));

    expect(await screen.findByLabelText(ui.fullName)).toHaveProperty(
      "value",
      identity.fullName,
    );
    expect(screen.getByLabelText(ui.email)).toHaveProperty(
      "value",
      identity.email,
    );
    expect(screen.getByLabelText(ui.password)).toHaveProperty(
      "value",
      password,
    );
  });

  // ---------- Giữ từ bản 1.0: trạng thái phiên đăng nhập ----------

  it.each(Object.keys(rolePaths) as RoleCode[])(
    "authenticated %s is redirected to their role page",
    (roleCode) => {
      const api = fakeApi();
      setup({
        status: "authenticated",
        user: {
          id: result.id,
          fullName: "Test",
          phone: identity.phone,
          roleCode,
        },
      });
      expect(screen.getByText("Không gian tài khoản")).toBeDefined();
      expect(screen.getByLabelText("Đường dẫn").textContent).toBe(
        rolePaths[roleCode],
      );
      expect(api.calls).toHaveLength(0);
    },
  );

  it("does not show the registration form before session restore or during logout", () => {
    setup({ status: "checking", user: null });
    expect(screen.queryByRole("button", { name: ui.sendCode })).toBeNull();
    cleanup();
    vi.restoreAllMocks();
    setup({ status: "loggingOut", user: null });
    expect(screen.queryByRole("button", { name: ui.sendCode })).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Đang đăng xuất…" }),
    ).toBeDefined();
  });

  it("EN-04: đăng ký xong thì trang đăng nhập điền sẵn số điện thoại, số không nằm trên URL", async () => {
    setup();
    fakeApi();
    const user = userEvent.setup();
    await goToStep2(user);
    await user.type(screen.getByLabelText(ui.otp), otp);
    await user.click(screen.getByRole("button", { name: ui.confirm }));

    await screen.findByRole("heading", { name: "Đăng nhập" });
    expect(screen.getByLabelText("Số điện thoại")).toHaveProperty(
      "value",
      identity.phone,
    );
    expect(screen.getByLabelText("Đường dẫn").textContent).toBe(
      "/login?reason=registered",
    );
  });

  it("EN-04: nhập sai mã ở bước 2 thì không mời chuyển sang đăng nhập", async () => {
    setup();
    fakeApi({
      register: () =>
        Promise.reject(
          new ApiError(
            "Mã không đúng",
            400,
            undefined,
            undefined,
            undefined,
            "REGISTRATION_INVALID",
          ),
        ),
    });
    const user = userEvent.setup();
    await goToStep2(user);
    await user.type(screen.getByLabelText(ui.otp), otp);
    await user.click(screen.getByRole("button", { name: ui.confirm }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Mã không đúng",
    );
    expect(
      screen.queryByRole("link", { name: "Chuyển sang đăng nhập" }),
    ).toBeNull();
  });
});
