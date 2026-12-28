// Tầng giao diện – trang: đăng nhập.
import { useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { ApiError, SESSION_EXPIRED } from "../../api/client";
import { AuthChecking } from "./AuthRoutes";
import { useAuth } from "./AuthProvider";
import { resolveReturnTo } from "./auth.routes";
import { Icon } from "../../components/Icon";
import { retryMessage } from "../../utils/retry-message";

// Form đăng nhập bằng số điện thoại và mật khẩu.
export function LoginPage({ embedded = false }: { embedded?: boolean } = {}) {
  const auth = useAuth();
  const [params] = useSearchParams();
  // Vừa đăng ký xong thì trang đăng ký chuyển sang kèm số điện thoại (trong state, không đưa lên URL).
  const registeredPhone = (useLocation().state as { phone?: string } | null)
    ?.phone;
  const [phone, setPhone] = useState(registeredPhone ?? "");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  if (auth.status === "checking") return <AuthChecking />;
  if (auth.user)
    return (
      <Navigate
        to={resolveReturnTo(params.get("returnTo"), auth.user.roleCode)}
        replace
      />
    );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const invalid: Record<string, string> = {};
    if (!phone.trim()) invalid.phone = "Vui lòng nhập số điện thoại.";
    else if (phone.length > 64 || !/^[+\d\s.()\-]+$/.test(phone))
      invalid.phone = "Số điện thoại không hợp lệ.";
    if (!password) invalid.password = "Vui lòng nhập mật khẩu.";
    setFields(invalid);
    setError("");
    if (Object.keys(invalid).length) return;
    submitting.current = true;
    setPending(true);
    try {
      await auth.login(phone, password);
      setPassword("");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Không thể đăng nhập. Vui lòng thử lại.",
      );
      if (failure instanceof ApiError) {
        setFields(
          Object.fromEntries(
            (failure.details ?? [])
              .filter((detail) => ["phone", "password"].includes(detail.field))
              .map((detail) => [detail.field, detail.message]),
          ),
        );
        if (failure.retryAfter)
          setError(retryMessage(failure.message, failure.retryAfter));
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  // Đăng nhập sai thì chỉ hiện lỗi, không giữ thông báo của trang trước.
  const reason = error ? null : params.get("reason");

  return (
    <section className="auth-card" aria-labelledby="login-title">
      {embedded ? (
        <h1 id="login-title">Chào mừng trở lại</h1>
      ) : (
        <h2 id="login-title">Đăng nhập</h2>
      )}
      <p>
        {embedded
          ? "Đăng nhập để xem lịch tập và gói của bạn."
          : "Dùng số điện thoại và mật khẩu của tài khoản phòng Gym."}
      </p>
      {/* US-42-TC11: phiên bị thu hồi/hết hiệu lực khi đang thao tác. */}
      {reason === SESSION_EXPIRED && (
        <p role="status">
          Phiên đăng nhập đã hết hiệu lực. Vui lòng đăng nhập lại.
        </p>
      )}
      {reason === "registered" && (
        <p role="status">
          Đã tạo tài khoản. Vui lòng đăng nhập bằng số điện thoại và mật khẩu
          vừa đăng ký.
        </p>
      )}
      {reason === "identity-changed" && (
        <p role="status">
          Bạn đã đổi số điện thoại hoặc email. Vui lòng đăng nhập lại bằng thông
          tin mới.
        </p>
      )}
      {reason === "password-changed" && (
        <p role="status">
          Đã đổi mật khẩu. Vui lòng đăng nhập lại bằng mật khẩu mới.
        </p>
      )}
      {reason === "password-unconfirmed" && (
        <p role="status">
          Chưa xác nhận được mật khẩu đã đổi hay chưa. Hãy thử đăng nhập bằng
          mật khẩu mới, nếu không được thì dùng mật khẩu cũ.
        </p>
      )}
      {reason === "password-reset" && (
        <p role="status">Đã cập nhật mật khẩu, vui lòng đăng nhập lại.</p>
      )}
      {reason === "credentials-changed" && (
        <p role="status">
          Thông tin đăng nhập đã thay đổi. Vui lòng đăng nhập lại.
        </p>
      )}
      <form
        onSubmit={(event) => void submit(event)}
        noValidate
        aria-busy={pending}
      >
        <label htmlFor="phone">Số điện thoại</label>
        <input
          id="phone"
          name="phone"
          type="tel"
          autoComplete="username"
          inputMode="tel"
          value={phone}
          maxLength={64}
          onChange={(event) => setPhone(event.target.value)}
          disabled={pending}
          aria-invalid={!!fields.phone}
          aria-describedby={fields.phone ? "phone-error" : undefined}
          required
        />
        {fields.phone && (
          <p id="phone-error" className="field-error" role="alert">
            {fields.phone}
          </p>
        )}
        <label htmlFor="password">Mật khẩu</label>
        <div className="password-field">
          <input
            id="password"
            name="password"
            type={visible ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={pending}
            aria-invalid={!!fields.password}
            aria-describedby={fields.password ? "password-error" : undefined}
            required
          />
          <button
            type="button"
            className="secondary"
            onClick={() => setVisible((value) => !value)}
            aria-label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
            aria-controls="password"
            aria-pressed={visible}
            disabled={pending}
          >
            {embedded ? (
              <span aria-hidden="true">{visible ? "Ẩn" : "Hiện"}</span>
            ) : (
              <Icon
                name={visible ? "eyeOff" : "eye"}
                label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              />
            )}
          </button>
        </div>
        {fields.password && (
          <p id="password-error" className="field-error" role="alert">
            {fields.password}
          </p>
        )}
        {error && (
          <div className="form-error" role="alert">
            <p>{error}</p>
          </div>
        )}
        {embedded && (
          <Link className="jk-auth-forgot" to="/forgot-password">
            Quên mật khẩu?
          </Link>
        )}
        <button type="submit" disabled={pending}>
          {pending ? "Đang đăng nhập…" : "Đăng nhập"}
          {embedded && <span aria-hidden="true">↗</span>}
        </button>
      </form>
      {!embedded && (
        <>
          <Link to="/forgot-password">Quên mật khẩu?</Link>
          <p>
            Chưa có tài khoản? <Link to="/register">Đăng ký tài khoản</Link>
          </p>
        </>
      )}
    </section>
  );
}
