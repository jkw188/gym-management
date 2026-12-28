// Tầng giao diện – trang: /register 2 bước của US-01 (bước 4).
// Bước 1 nhập thông tin rồi "Gửi mã" về email; bước 2 nhập mã 6 số rồi "Xác nhận" để tạo tài khoản.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { useAuth } from './AuthProvider';
import { AuthChecking, LogoutPending } from './AuthRoutes';
import { rolePaths } from './auth.routes';
import { registrationApi } from './registration.api';
import { Icon } from '../../components/Icon';
import { retryMessage } from '../../utils/retry-message';

// Thứ tự ô để focus vào ô lỗi đầu tiên.
const step1Fields = [
  "fullName",
  "phone",
  "email",
  "password",
  "confirmPassword",
];
const fieldOrder = [...step1Fields, "otp"];
// US-01-TC22: phải chờ 60 giây mới được gửi lại mã (khớp cooldown của server).
const RESEND_WAIT_MS = 60 * 1000;

// Trang đăng ký tài khoản hội viên.
export function RegisterPage({
  embedded = false,
}: { embedded?: boolean } = {}) {
  const auth = useAuth();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const errorBox = useRef<HTMLDivElement>(null);
  // US-01-TC22: chặn gửi kép ngay lập tức, kể cả khi React chưa kịp vẽ lại nút bị khóa.
  const sending = useRef(false);
  const [step, setStep] = useState<1 | 2>(1);
  // US-01-TC21: mọi dữ liệu (kể cả password) chỉ nằm trong state, không ghi localStorage/sessionStorage.
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [challenge, setChallenge] = useState("");
  const [otp, setOtp] = useState("");
  const [pending, setPending] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  // Mốc thời gian được gửi lại mã và đồng hồ đếm ngược.
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // US-01-TC22: mỗi giây cập nhật đồng hồ cho tới khi hết 60 giây chờ.
  useEffect(() => {
    if (step !== 2 || now >= resendAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step, now, resendAt]);

  if (auth.status === "checking") return <AuthChecking />;
  if (auth.status === "loggingOut") return <LogoutPending />;
  if (auth.user) return <Navigate to={rolePaths[auth.user.roleCode]} replace />;

  const waitSeconds = Math.max(0, Math.ceil((resendAt - now) / 1000));

  function focusError(errors: Record<string, string>) {
    const field = fieldOrder.find((name) => errors[name]);
    // Chờ React hiển thị lỗi và bỏ disabled trước khi chuyển focus.
    requestAnimationFrame(() => {
      if (field)
        (
          form.current?.elements.namedItem(field) as HTMLInputElement | null
        )?.focus();
      else errorBox.current?.focus();
    });
  }

  // US-01-TC21: kiểm tra tại chỗ bước 1 (cùng luật với server) trước khi gửi mã.
  function checkStep1(): Record<string, string> {
    const invalid: Record<string, string> = {};
    const nameLength = Array.from(fullName.trim().replace(/\s+/g, " ")).length;
    if (nameLength < 2 || nameLength > 120)
      invalid.fullName = "Họ tên phải từ 2 đến 120 ký tự.";
    const digits = phone
      .replace(/[\s.()\-]/g, "")
      .replace(/^0/, "+84")
      .replace(/^84/, "+84");
    if (
      phone.length > 32 ||
      !/^[+\d\s.()\-]+$/.test(phone) ||
      !/^\+[1-9]\d{7,14}$/.test(digits)
    )
      invalid.phone = "Số điện thoại không hợp lệ.";
    // US-01-TC02: email bắt buộc (bản 1.0 là tùy chọn).
    if (!email.trim()) invalid.email = "Vui lòng nhập email.";
    else if (
      email.trim().length > 190 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    )
      invalid.email = "Email không hợp lệ.";
    if (Array.from(password).length < 12 || Array.from(password).length > 128)
      invalid.password = "Mật khẩu phải từ 12 đến 128 ký tự.";
    if (password !== confirmPassword)
      invalid.confirmPassword = "Xác nhận mật khẩu không khớp.";
    return invalid;
  }

  // US-01-TC13: lỗi thì giữ nguyên dữ liệu, hiện lỗi và focus vào ô lỗi (hoặc hộp lỗi). Không tự gửi lại.
  function showFailure(failure: unknown) {
    const problem =
      failure instanceof ApiError
        ? failure
        : new ApiError("Không kết nối được máy chủ.");
    const errors = Object.fromEntries(
      (problem.details ?? [])
        .filter((detail) => fieldOrder.includes(detail.field))
        .map((detail) => [detail.field, detail.message]),
    );
    // Server báo lỗi ở ô của bước 1 (ví dụ password) thì quay lại bước 1 để sửa.
    if (Object.keys(errors).some((name) => step1Fields.includes(name)))
      setStep(1);
    setError(problem);
    setFields(errors);
    focusError(errors);
  }

  // Gửi mã lần đầu (bước 1) hoặc gửi lại mã (bước 2). Cả hai chỉ gửi họ tên, số điện thoại, email.
  async function sendCode() {
    sending.current = true;
    setPending(true);
    try {
      const sent = await registrationApi.requestCode({
        fullName,
        phone,
        email,
      });
      setChallenge(sent.challenge);
      setOtp("");
      // US-01-TC22: khóa nút "Gửi lại mã" 60 giây kể từ khi gửi xong.
      setNow(Date.now());
      setResendAt(Date.now() + RESEND_WAIT_MS);
      setStep(2);
    } catch (failure) {
      showFailure(failure);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  async function submitStep1(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const invalid = checkStep1();
    setFields(invalid);
    setError(null);
    if (Object.keys(invalid).length) {
      focusError(invalid);
      return;
    }
    await sendCode();
  }

  async function resend() {
    if (sending.current || waitSeconds > 0) return;
    setFields({});
    setError(null);
    await sendCode();
  }

  async function submitStep2(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    if (!/^\d{6}$/.test(otp.trim())) {
      const invalid = { otp: "Vui lòng nhập mã gồm 6 chữ số trong thư." };
      setFields(invalid);
      setError(null);
      focusError(invalid);
      return;
    }
    setFields({});
    setError(null);
    sending.current = true;
    setPending(true);
    try {
      // US-01-TC21: password gửi nguyên văn, không trim.
      await registrationApi.register({
        fullName,
        phone,
        email,
        password,
        challenge,
        otp: otp.trim(),
      });
      setPassword("");
      setConfirmPassword("");
      // Không tự đăng nhập: khách đăng nhập qua US-02.
      navigate("/login?reason=registered", {
        replace: true,
        state: { phone: phone.trim() },
      });
    } catch (failure) {
      showFailure(failure);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  // US-01-TC22: "Sửa thông tin" quay về bước 1, dữ liệu đã nhập vẫn còn trong state.
  function editInfo() {
    setFields({});
    setError(null);
    setStep(1);
  }

  const attributes = (name: string) => ({
    id: `register-${name}`,
    name,
    required: true,
    "aria-invalid": !!fields[name],
    "aria-describedby": fields[name] ? `register-${name}-error` : undefined,
  });
  const fieldError = (name: string) =>
    fields[name] && (
      <p id={`register-${name}-error`} className="field-error" role="alert">
        {fields[name]}
      </p>
    );

  // US-01-TC13: lỗi mạng ở bước 2 thì chưa biết tài khoản đã tạo hay chưa, nên gợi ý đăng nhập thử trước khi gửi lại.
  const unknownResult = (problem: ApiError) =>
    problem.status === undefined ||
    (problem.status >= 500 && problem.code !== "SERVICE_UNAVAILABLE");
  const errorText = (problem: ApiError) => {
    if (unknownResult(problem)) {
      return step === 1
        ? 'Không gửi được mã. Vui lòng kiểm tra kết nối rồi bấm "Gửi mã" lại.'
        : 'Chưa xác định được kết quả đăng ký. Bạn có thể thử đăng nhập hoặc liên hệ quầy trước khi bấm "Xác nhận" lại.';
    }
    return problem.retryAfter
      ? retryMessage(problem.message, problem.retryAfter)
      : problem.message;
  };
  const errorMessage = error && (
    <div ref={errorBox} tabIndex={-1} className="form-error" role="alert">
      <p>{errorText(error)}</p>
      {/* Nhập sai mã ở bước 2 thì tài khoản chưa có, không mời đăng nhập. */}
      {(step === 1 || unknownResult(error)) && (
        <Link to="/login">Chuyển sang đăng nhập</Link>
      )}
    </div>
  );

  return (
    <section className="auth-card" aria-labelledby="register-title">
      {embedded ? (
        <h1 id="register-title">Tạo tài khoản</h1>
      ) : (
        <h2 id="register-title">Đăng ký tài khoản</h2>
      )}
      {step === 1 ? (
        <>
          <p>
            {embedded
              ? "Bắt đầu hành trình tập luyện cùng JiKang."
              : "Tạo tài khoản để đăng nhập và đăng ký gói tập."}
          </p>
          <form
            ref={form}
            onSubmit={(event) => void submitStep1(event)}
            noValidate
            aria-busy={pending}
          >
            <fieldset
              className={embedded ? "jk-register-fields" : undefined}
              disabled={pending}
            >
              <div className="jk-register-field">
                <label htmlFor="register-fullName">Họ tên</label>
                <input
                  {...attributes("fullName")}
                  autoComplete="name"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                />
                {fieldError("fullName")}
              </div>
              <div className="jk-register-field">
                <label htmlFor="register-phone">Số điện thoại</label>
                <input
                  {...attributes("phone")}
                  type="tel"
                  inputMode="tel"
                  autoComplete="username"
                  maxLength={32}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
                {fieldError("phone")}
              </div>
              <div className="jk-register-field">
                <label htmlFor="register-email">Email</label>
                <input
                  {...attributes("email")}
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
                {fieldError("email")}
              </div>
              <div className="jk-register-field">
                <label htmlFor="register-password">Mật khẩu</label>
                <div className="password-field">
                  <input
                    {...attributes("password")}
                    type={visible ? "text" : "password"}
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    className="secondary"
                    aria-controls="register-password register-confirmPassword"
                    aria-pressed={visible}
                    onClick={() => setVisible((value) => !value)}
                  >
                    <Icon
                      name={visible ? "eyeOff" : "eye"}
                      label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    />
                  </button>
                </div>
                {fieldError("password")}
              </div>
              <div className="jk-register-field">
                <label htmlFor="register-confirmPassword">
                  Xác nhận mật khẩu
                </label>
                <input
                  {...attributes("confirmPassword")}
                  type={visible ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
                {fieldError("confirmPassword")}
              </div>
            </fieldset>
            {errorMessage}
            <button type="submit" disabled={pending}>
              {pending ? "Đang gửi mã…" : "Gửi mã"}
              {embedded && <span aria-hidden="true">↗</span>}
            </button>
          </form>
        </>
      ) : (
        <>
          <p role="status">
            Mã xác thực đã được gửi tới <strong>{email.trim()}</strong>. Mã có
            hiệu lực 10 phút.
          </p>
          <form
            ref={form}
            onSubmit={(event) => void submitStep2(event)}
            noValidate
            aria-busy={pending}
          >
            <fieldset
              className={embedded ? "jk-register-fields" : undefined}
              disabled={pending}
            >
              <div className="jk-register-field">
                <label htmlFor="register-otp">Mã xác thực (6 số)</label>
                <input
                  {...attributes("otp")}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={otp}
                  onChange={(event) => setOtp(event.target.value)}
                />
                {fieldError("otp")}
              </div>
            </fieldset>
            {errorMessage}
            <button type="submit" disabled={pending}>
              {pending ? "Đang xác nhận…" : "Xác nhận"}
              {embedded && <span aria-hidden="true">↗</span>}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={pending || waitSeconds > 0}
              onClick={() => void resend()}
            >
              {waitSeconds > 0
                ? `Gửi lại mã (${waitSeconds} giây)`
                : "Gửi lại mã"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={editInfo}
            >
              Sửa thông tin
            </button>
          </form>
        </>
      )}
      {!embedded && (
        <p>
          Đã có tài khoản? <Link to="/login">Đăng nhập</Link>
        </p>
      )}
    </section>
  );
}
