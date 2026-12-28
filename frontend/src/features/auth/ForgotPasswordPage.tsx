// Tầng giao diện – trang: bước 1 quên mật khẩu, nhập số điện thoại hoặc email để xin mã (US-05).
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { passwordResetApi } from './password-reset.api';
import { useResetFlow } from './PasswordResetFlow';
import { retryMessage } from '../../utils/retry-message';

// Bước đầu của quên mật khẩu: nhập thông tin tài khoản để nhận mã.
export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const { setFlow } = useResetFlow();
  const [identifier, setIdentifier] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submitting = useRef(false); // US-05-TC16: chặn bấm kép khi state pending chưa kịp cập nhật.

  // Gửi yêu cầu nhận mã. Thành công thì sang bước nhập mã.
  async function submit(event: FormEvent) {
    // Chặn trình duyệt tự tải lại trang khi gửi form.
    event.preventDefault();
    if (submitting.current) return;
    setError("");
    // Ô trống thì báo ngay, không gọi server.
    if (!identifier.trim()) {
      setError("Vui lòng nhập số điện thoại hoặc email.");
      return;
    }

    // Khóa nút trong lúc chờ server trả lời.
    submitting.current = true;
    setPending(true);
    try {
      // Flow mới: không gửi challenge, server tạo challenge mới.
      const result = await passwordResetApi.requestCode({ identifier });
      // Giữ challenge cho bước sau, vì trang nhập mã cần gửi lại nó.
      setFlow({ identifier, challenge: result.challenge, message: result.message });
      navigate("/reset-password");
    } catch (failure) {
      // US-05-TC16: chỉ báo lỗi, không tự gửi lại.
      if (failure instanceof ApiError && failure.retryAfter) setError(retryMessage(failure.message, failure.retryAfter));
      else setError(failure instanceof Error ? failure.message : "Không gửi được yêu cầu, hãy thử lại.");
    } finally {
      // Dù thành công hay lỗi cũng mở khóa nút.
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <section className="jk-recovery" aria-labelledby="forgot-title">
      <h1 id="forgot-title">Quên mật khẩu</h1>
      <div className="auth-card jk-recovery-card">
        <h2>Nhận mã xác thực</h2>
        <p>Nhập số điện thoại hoặc email của tài khoản. Mã xác thực sẽ được gửi đến email đã lưu.</p>
        <form onSubmit={(event) => void submit(event)} noValidate aria-busy={pending}>
          <label htmlFor="reset-identifier">Số điện thoại hoặc email</label>
          <input
            id="reset-identifier"
            autoComplete="username"
            value={identifier}
            maxLength={190}
            onChange={(event) => setIdentifier(event.target.value)}
            disabled={pending}
            required
          />
          {error && (
            <div className="form-error" role="alert">
              <p>{error}</p>
            </div>
          )}
          <button type="submit" className="jk-button" disabled={pending}>
            Gửi mã <span aria-hidden="true">↗</span>
          </button>
        </form>
        <p>Không còn dùng được email đã lưu? Vui lòng liên hệ quầy lễ tân.</p>
        <Link className="jk-button jk-button--light" to="/login">
          Quay lại đăng nhập <span aria-hidden="true">↗</span>
        </Link>
      </div>
    </section>
  );
}
