// Tầng giao diện – gọi API: nơi dùng chung để gọi backend, giữ access token, tự làm mới token và báo lỗi thống nhất.
import type { AuthResponse, AuthSnapshot, AuthUser, LogoutResult } from '../features/auth/auth.types';

const configuredBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "").replace(
  /\/$/,
  "",
);
const baseUrl =
  configuredBaseUrl === "/api" && typeof window !== "undefined"
    ? `${window.location.origin}/api`
    : configuredBaseUrl;
const LOGOUT_MESSAGE = "logout";
// Lý do về trang đăng nhập khi phiên đang dùng hết hiệu lực/bị thu hồi giữa chừng (US-42-TC11).
export const SESSION_EXPIRED = "session-expired";
export interface AuthChannel {
  postMessage(message: unknown): void;
  addEventListener(
    type: "message",
    listener: (event: MessageEvent) => void,
  ): void;
}
const createAuthChannel = (): AuthChannel | null =>
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel("gym-auth");

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly requestId?: string,
    public readonly details?: { field: string; message: string }[],
    public readonly retryAfter?: number,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export class ApiClient {
  private accessToken: string | null = null;
  private refreshPromise: Promise<AuthUser> | null = null;
  // Lý do gắn vào trang đăng nhập nếu lần refresh đang chạy bị 401 (US-42-TC11).
  private refreshLoginReason: string | undefined = undefined;
  private logoutPromise: Promise<LogoutResult> | null = null;
  private sessionGeneration = 0;
  private snapshot: AuthSnapshot = { status: "checking", user: null };
  private readonly listeners = new Set<() => void>();
  constructor(
    private readonly url: string,
    private readonly transport: typeof fetch = fetch,
    private readonly channel: AuthChannel | null = null,
  ) {
    this.channel?.addEventListener("message", (event) => {
      if (event.data === LOGOUT_MESSAGE) this.requireLogin();
    });
  }

  getSnapshot = (): AuthSnapshot => this.snapshot;
  // EN-03 bước 3: socket thông báo lấy access token đang giữ trong bộ nhớ (không lưu localStorage) và gốc backend.
  getAccessToken = (): string | null => this.accessToken;
  getBaseUrl = (): string => this.url;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(snapshot: AuthSnapshot) {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
  private anonymous(loginReason?: string) {
    this.accessToken = null;
    this.publish({ status: "anonymous", user: null, loginReason });
  }
  // loginReason để ProtectedRoute giữ được thông báo khi tự chuyển về trang đăng nhập (US-67).
  requireLogin(loginReason?: string) {
    this.sessionGeneration++;
    this.anonymous(loginReason);
  }

  // Cập nhật thông tin người đang đăng nhập (ví dụ sau khi sửa hồ sơ) để tên trên giao diện đổi theo.
  updateCurrentUser(user: AuthUser) {
    if (
      this.snapshot.status === "authenticated" &&
      this.snapshot.user?.id === user.id
    ) {
      this.publish({ status: "authenticated", user });
    }
  }

  // Hàm gọi fetch duy nhất: kiểm tra địa chỉ, đặt giới hạn thời gian và đổi mọi lỗi thành ApiError.
  private async send<T>(
    path: string,
    init: RequestInit = {},
    timeoutMs = 5000,
  ): Promise<T> {
    if (
      !/^https?:\/\//.test(this.url) ||
      !this.url.endsWith("/api") ||
      !path.startsWith("/") ||
      path.startsWith("//")
    ) {
      throw new ApiError(
        "Cấu hình VITE_API_BASE_URL phải trỏ đến /api của backend.",
      );
    }
    let response: Response;
    try {
      response = await this.transport.call(globalThis, `${this.url}${path}`, {
        ...init,
        signal: init.signal
          ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new ApiError(
        "Không kết nối được máy chủ. Vui lòng kiểm tra kết nối và thử lại.",
      );
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: {
          code?: string;
          message?: string;
          details?: { field: string; message: string }[];
        };
      } | null;
      throw new ApiError(
        body?.error?.message ??
          (response.status === 503
            ? "Cơ sở dữ liệu chưa sẵn sàng."
            : "Yêu cầu không thành công."),
        response.status,
        response.headers.get("X-Request-Id") ?? undefined,
        body?.error?.details,
        response.headers.has("Retry-After")
          ? Number(response.headers.get("Retry-After"))
          : undefined,
        body?.error?.code,
      );
    }
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch {
      throw new ApiError("Máy chủ trả về dữ liệu không hợp lệ.");
    }
  }

  publicGet<T>(path: string, signal?: AbortSignal) {
    return this.send<T>(path, { signal });
  }

  // US-05: POST tới endpoint công khai, không gắn access token và không tự gửi lại khi lỗi.
  // credentials: 'include' để trình duyệt nhận lệnh xóa cookie gym_refresh khi đặt lại mật khẩu thành công.
  publicPost<T>(path: string, body: unknown) {
    return this.send<T>(path, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  // Gọi API đăng nhập rồi lưu access token và thông tin người dùng.
  async login(phone: string, password: string): Promise<AuthUser> {
    const generation = ++this.sessionGeneration;
    const result = await this.send<AuthResponse>("/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password }),
    });
    if (generation !== this.sessionGeneration)
      throw new ApiError("Cần đăng nhập lại.", 401);
    this.accessToken = result.accessToken;
    this.publish({ status: "authenticated", user: result.user });
    return result.user;
  }

  // loginReason (không bắt buộc): lý do gắn khi refresh bị 401; restore() lúc mở app không truyền nên trang đăng nhập không báo gì (US-42-TC11).
  // Nhiều request cùng gặp 401 dùng chung một lần refresh: ai vào sau mà có lý do thì vẫn ghi lại lý do đó.
  refreshSession(loginReason?: string): Promise<AuthUser> {
    if (loginReason && this.refreshPromise)
      this.refreshLoginReason = loginReason;
    if (this.refreshPromise) return this.refreshPromise;
    if (this.snapshot.status === "loggingOut")
      return Promise.reject(new ApiError("Đang đăng xuất."));
    this.refreshLoginReason = loginReason;
    const generation = this.sessionGeneration;
    this.refreshPromise = (async () => {
      try {
        const result = await this.send<AuthResponse>("/auth/refresh", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (generation !== this.sessionGeneration)
          throw new ApiError("Cần đăng nhập lại.", 401);
        this.accessToken = result.accessToken;
        const user = await this.send<AuthUser>("/auth/me", {
          headers: { Authorization: `Bearer ${this.accessToken}` },
        });
        if (generation !== this.sessionGeneration)
          throw new ApiError("Cần đăng nhập lại.", 401);
        if (this.snapshot.status !== "loggingOut")
          this.publish({ status: "authenticated", user });
        return user;
      } catch (error) {
        if (
          generation === this.sessionGeneration &&
          error instanceof ApiError &&
          error.status === 401
        )
          this.anonymous(this.refreshLoginReason);
        throw error;
      } finally {
        this.refreshPromise = null;
        this.refreshLoginReason = undefined;
      }
    })();
    return this.refreshPromise;
  }

  // Khi vừa mở web: thử lấy lại phiên từ cookie để không phải đăng nhập lại.
  async restore(): Promise<void> {
    if (this.snapshot.status !== "checking") return;
    this.publish({ status: "checking", user: null });
    try {
      await this.refreshSession();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      this.publish({
        status: "checking",
        user: null,
        error:
          error instanceof Error ? error.message : "Không thể khôi phục phiên.",
        requestId: error instanceof ApiError ? error.requestId : undefined,
      });
    }
  }

  logout(): Promise<LogoutResult> {
    this.logoutPromise ??= this.runLogout().finally(() => {
      this.logoutPromise = null;
    });
    return this.logoutPromise;
  }

  // Thực hiện đăng xuất; chờ lần làm mới token đang chạy xong rồi mới gửi.
  private async runLogout(): Promise<LogoutResult> {
    this.publish({ status: "loggingOut", user: null });
    await this.refreshPromise?.catch(() => undefined);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    try {
      await this.send<void>("/auth/logout", {
        method: "POST",
        credentials: "include",
        headers,
        body: "{}",
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        this.requireLogin();
        return "unverified";
      }
      this.publish({
        status: "loggingOut",
        user: null,
        error: "Chưa xác nhận đăng xuất, hãy thử lại.",
        requestId: error instanceof ApiError ? error.requestId : undefined,
      });
      throw error;
    }

    this.requireLogin();
    this.channel?.postMessage(LOGOUT_MESSAGE);
    return "revoked";
  }

  // US-67-TC11, TC13: gửi đúng một lần, không refresh rồi gửi lại khi gặp 401.
  // credentials: 'include' để trình duyệt nhận lệnh xóa cookie gym_refresh từ phản hồi.
  async requestOnce<T>(
    path: string,
    init: RequestInit = {},
    timeoutMs?: number,
  ): Promise<T> {
    if (this.snapshot.status === "loggingOut")
      throw new ApiError("Đang đăng xuất.");
    const headers = new Headers(init.headers);
    if (this.accessToken)
      headers.set("Authorization", `Bearer ${this.accessToken}`);
    return this.send<T>(
      path,
      { ...init, headers, credentials: "include" },
      timeoutMs,
    );
  }

  // Gọi API có kèm access token; token hết hạn thì làm mới rồi gửi lại một lần. Các file *.api.ts đều đi qua đây.
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (this.snapshot.status === "loggingOut")
      throw new ApiError("Đang đăng xuất.");
    const token = this.accessToken;
    const generation = this.sessionGeneration;
    const send = async () => {
      const headers = new Headers(init.headers);
      if (this.accessToken)
        headers.set("Authorization", `Bearer ${this.accessToken}`);
      const result = await this.send<T>(path, { ...init, headers });
      if (generation !== this.sessionGeneration)
        throw new ApiError("Cần đăng nhập lại.", 401);
      return result;
    };
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      if (
        generation !== this.sessionGeneration ||
        this.snapshot.status === "anonymous"
      )
        throw error;
      if (init.signal?.aborted) throw error;
      // A delayed 401 may refer to the token another request has already refreshed.
      // US-42-TC11: phiên đang dùng bị thu hồi → về trang đăng nhập kèm lý do 'session-expired' để người dùng biết vì sao.
      if (this.accessToken === token)
        await this.refreshSession(SESSION_EXPIRED);
      try {
        return await send();
      } catch (retryError) {
        if (retryError instanceof ApiError && retryError.status === 401)
          this.anonymous(SESSION_EXPIRED);
        throw retryError;
      }
    }
  }
}

export const apiClient = new ApiClient(baseUrl, fetch, createAuthChannel());
export const apiGet = <T>(path: string, signal?: AbortSignal) =>
  apiClient.publicGet<T>(path, signal);
