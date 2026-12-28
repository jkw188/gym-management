// Tầng giao diện – trang: xem và sửa hồ sơ cá nhân.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, apiClient } from '../../api/client';
import { rolePaths } from '../auth/auth.routes';
import type { RoleCode } from '../auth/auth.types';
import { profileApi, type Profile } from './profile.api';
import { Icon } from '../../components/Icon';
import { localPhone } from '../../utils/phone';

// Dữ liệu đang gõ trong form, luôn là chuỗi (ô trống là chuỗi rỗng).
interface Draft {
  fullName: string;
  phone: string;
  email: string;
  birthDate: string;
  address: string;
}

// Đổi hồ sơ server trả thành dữ liệu cho form.
const toDraft = (profile: Profile): Draft => ({
  fullName: profile.fullName,
  phone: localPhone(profile.phone),
  email: profile.email ?? "",
  birthDate: profile.birthDate ?? "",
  address: profile.address ?? "",
});
// Ngày hôm nay theo giờ Việt Nam, dạng YYYY-MM-DD.
const todayInVietnam = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());

// Kiểm tra các ô nhập trước khi gửi, để báo lỗi ngay dưới ô.
function validate(draft: Draft): Record<string, string> {
  const errors: Record<string, string> = {};
  // Bỏ khoảng trắng thừa rồi mới đếm độ dài tên.
  const name = draft.fullName.trim().replace(/\s+/g, " ");
  if (Array.from(name).length < 2 || Array.from(name).length > 120) errors.fullName = "Họ tên phải từ 2 đến 120 ký tự.";
  if (!draft.phone.trim() || draft.phone.length > 32) errors.phone = "Nhập số điện thoại hợp lệ, tối đa 32 ký tự.";
  if (draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) errors.email = "Email không hợp lệ.";
  // Cả hai đều dạng YYYY-MM-DD nên so chuỗi cũng đúng thứ tự ngày.
  if (draft.birthDate && draft.birthDate > todayInVietnam()) errors.birthDate = "Ngày sinh không được sau ngày hiện tại.";
  if (draft.address.trim().length > 255) errors.address = "Địa chỉ tối đa 255 ký tự.";
  return errors;
}

// Email/số điện thoại đã có người dùng: báo trung tính để không lộ dữ liệu của tài khoản khác,
// giống cách trang đăng nhập và đăng ký đang làm.
const IDENTIFIER_TAKEN: Record<string, { field: string; message: string }> = {
  PHONE_ALREADY_EXISTS: { field: "phone", message: "Không thể dùng số điện thoại này. Hãy kiểm tra lại hoặc liên hệ quầy." },
  EMAIL_ALREADY_EXISTS: { field: "email", message: "Không thể dùng email này. Hãy kiểm tra lại hoặc liên hệ quầy." },
};

// Trang xem và sửa hồ sơ cá nhân.
export function ProfilePage({ role }: { role: RoleCode }) {
  const navigate = useNavigate();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  // Tăng 1 mỗi lần có kết quả kiểm tra mới.
  const [errorRound, setErrorRound] = useState(0);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const request = useRef<AbortController | null>(null);

  // Tải hồ sơ và đưa vào form.
  const load = useCallback(async () => {
    // Hủy lần tải trước nếu còn đang chạy, để kết quả cũ không ghi đè.
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoadError(null);
    setError(null);
    setFields({});
    setConfirming(false);
    setConfirmReload(false);
    try {
      const current = await profileApi.get(controller.signal);
      if (controller.signal.aborted) return;
      setProfile(current);
      setDraft(toDraft(current));
    } catch (failure) {
      if (!controller.signal.aborted) setLoadError(failure instanceof ApiError ? failure : new ApiError("Không thể tải thông tin tài khoản."));
    }
  }, []);

  // Mở trang thì tải hồ sơ; rời trang thì hủy lần tải đang chạy.
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  // Chỉ đưa con trỏ tới ô lỗi khi vừa kiểm tra xong, không giật con trỏ lúc người dùng đang gõ sửa.
  useEffect(() => {
    const first = Object.keys(fields)[0];
    if (first) document.getElementById(`profile-${first}`)?.focus();
  }, [errorRound]);

  // Hiện lỗi dưới từng ô và báo là vừa có lượt kiểm tra mới.
  function showFieldErrors(errors: Record<string, string>) {
    setFields(errors);
    setErrorRound((round) => round + 1);
  }

  // Người dùng gõ vào một ô.
  function change(field: keyof Draft, value: string) {
    setDraft((current) => current && { ...current, [field]: value });
    setNotice("");
    setConfirming(false);
    // Sửa ô nào thì bỏ lỗi cũ của ô đó.
    if (fields[field]) {
      setFields(Object.fromEntries(Object.entries(fields).filter(([name]) => name !== field)));
      setError(null);
    }
  }

  // Bấm "Lưu": kiểm tra xong mới hiện bước xác nhận, chưa gửi gì.
  function review(event: FormEvent) {
    event.preventDefault();
    // Hồ sơ vừa bị sửa ở nơi khác thì phải tải lại trước.
    if (!draft || error?.code === "VERSION_CONFLICT") return;
    const errors = validate(draft);
    showFieldErrors(errors);
    if (!Object.keys(errors).length) setConfirming(true);
  }

  // Bấm xác nhận: gửi hồ sơ mới lên server.
  async function save() {
    if (!profile || !draft || sending.current) return;
    sending.current = true;
    setPending(true);
    setError(null);
    setNotice("");
    try {
      const result = await profileApi.update({
        // version cho server biết mình đang sửa trên bản nào; bản đã cũ thì server từ chối.
        version: profile.version,
        fullName: draft.fullName,
        // Không sửa số thì gửi lại đúng số server đang lưu.
        phone: draft.phone === localPhone(profile.phone) ? profile.phone : draft.phone,
        // Ô để trống thì gửi null, nghĩa là xóa giá trị.
        email: draft.email.trim() ? draft.email : null,
        birthDate: draft.birthDate || null,
        address: draft.address.trim() ? draft.address : null,
      });
      // Đổi số điện thoại hoặc email là đổi thông tin đăng nhập, nên phải đăng nhập lại.
      if (result.reauthenticationRequired) {
        // Kèm lý do để trang đăng nhập vẫn hiện thông báo khi ProtectedRoute chuyển trang trước.
        apiClient.requireLogin("identity-changed");
        navigate("/login?reason=identity-changed", { replace: true });
        return;
      }
      setProfile(result.profile);
      setDraft(toDraft(result.profile));
      setFields({});
      // Cập nhật người đang đăng nhập để tên trên đầu trang đổi theo.
      apiClient.updateCurrentUser({
        id: result.profile.id,
        fullName: result.profile.fullName,
        phone: result.profile.phone,
        ...(result.profile.email ? { email: result.profile.email } : {}),
        roleCode: result.profile.roleCode,
      });
      setNotice("Đã lưu thông tin tài khoản.");
    } catch (failure) {
      const problem = failure instanceof ApiError ? failure : new ApiError("Không thể lưu thông tin tài khoản.");
      setError(problem);
      // Lỗi trùng số/email dùng câu báo trung tính ở trên; lỗi khác dùng chi tiết của server.
      const taken = IDENTIFIER_TAKEN[problem.code ?? ""];
      const details = taken ? [taken] : (problem.details ?? []);
      showFieldErrors(Object.fromEntries(details.map((detail) => [detail.field, detail.message])));
    } finally {
      sending.current = false;
      setPending(false);
      setConfirming(false);
    }
  }

  // Dòng lỗi màu đỏ dưới một ô, không có lỗi thì không vẽ gì.
  const fieldError = (name: string) =>
    fields[name] && (
      <p id={`profile-${name}-error`} className="field-error" role="alert">
        {fields[name]}
      </p>
    );
  // Các thuộc tính giống nhau của mọi ô nhập, gom lại để khỏi viết lặp.
  const attributes = (name: keyof Draft) => ({
    id: `profile-${name}`,
    value: draft?.[name] ?? "",
    onChange: (event: { target: { value: string } }) => change(name, event.target.value),
    "aria-invalid": !!fields[name],
    "aria-describedby": fields[name] ? `profile-${name}-error` : undefined,
  });

  if (loadError)
    return (
      <section className="auth-card" aria-labelledby="profile-title">
        <h2 id="profile-title">Thông tin tài khoản</h2>
        <p role="alert">{loadError.message}</p>
        <button type="button" onClick={() => void load()}>
          <Icon name="retry" label="Thử lại" />
        </button>
      </section>
    );
  if (!profile || !draft)
    return (
      <section className="auth-card" aria-busy="true">
        <p role="status">Đang tải thông tin tài khoản…</p>
      </section>
    );

  return (
    <section className="auth-card jk-personal-profile" aria-labelledby="profile-title">
      <h2 id="profile-title">Thông tin cá nhân</h2>
      {notice && (
        <p role="status" className="user-notice">
          {notice}
        </p>
      )}
      <form onSubmit={review} noValidate aria-busy={pending}>
        <fieldset disabled={pending} className="form-grid">
          <div>
            <label htmlFor="profile-fullName">Họ tên</label>
            <input {...attributes("fullName")} autoComplete="name" />
            {fieldError("fullName")}
          </div>
          <div>
            <label htmlFor="profile-phone">Số điện thoại</label>
            <input {...attributes("phone")} type="tel" maxLength={32} autoComplete="tel" />
            {fieldError("phone")}
          </div>
          <div>
            <label htmlFor="profile-email">Email (tùy chọn)</label>
            <input {...attributes("email")} type="email" autoComplete="email" />
            {fieldError("email")}
          </div>
          <details className="form-grid-wide jk-profile-extra" open={fields.birthDate || fields.address ? true : undefined}>
            <summary>Ngày sinh và địa chỉ</summary>
            <div>
              <label htmlFor="profile-birthDate">Ngày sinh (tùy chọn)</label>
              <input {...attributes("birthDate")} type="date" max={todayInVietnam()} autoComplete="bday" />
              {fieldError("birthDate")}
            </div>
            <div>
              <label htmlFor="profile-address">Địa chỉ (tùy chọn)</label>
              <input {...attributes("address")} maxLength={255} autoComplete="street-address" />
              {fieldError("address")}
            </div>
          </details>
        </fieldset>
        {/* Lỗi đã hiện ngay dưới ô nhập thì không nhắc lại ở đây. */}
        {error && !Object.keys(fields).some((name) => name in draft) && (
          <div className="form-error" role="alert">
            <p>{error.message}</p>
            {error.status === undefined && (
              <>
                <p>Chưa xác nhận được kết quả lưu. Hãy tải lại để xem dữ liệu thực tế trước khi sửa tiếp.</p>
                <button type="button" onClick={() => void load()}>
                  <Icon name="retry" label="Tải lại" />
                </button>
              </>
            )}
            {error.code === "VERSION_CONFLICT" && (
              <>
                <p>Bản nháp đang được giữ lại. Tải bản mới sẽ thay toàn bộ dữ liệu chưa lưu.</p>
                {!confirmReload ? (
                  <button type="button" onClick={() => setConfirmReload(true)}>
                    Tải bản mới
                  </button>
                ) : (
                  <>
                    <p>Xác nhận bỏ bản nháp để tải lại?</p>
                    <button type="button" onClick={() => void load()}>
                      Xác nhận tải lại
                    </button>
                    <button type="button" className="secondary" onClick={() => setConfirmReload(false)}>
                      Giữ bản nháp
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )}
        {confirming ? (
          <div className="user-actions" role="group" aria-label="Xác nhận lưu">
            <p>Lưu các thay đổi này?</p>
            {(draft.phone.trim() !== localPhone(profile.phone) || draft.email.trim() !== (profile.email ?? "")) && (
              <p>Nếu số điện thoại hoặc email thay đổi, bạn sẽ cần đăng nhập lại sau khi lưu.</p>
            )}
            <button type="button" onClick={() => void save()} disabled={pending} autoFocus>
              {pending ? "Đang lưu…" : "Xác nhận lưu"}
            </button>
            <button type="button" className="secondary" onClick={() => setConfirming(false)} disabled={pending}>
              Hủy
            </button>
          </div>
        ) : (
          <div className="user-actions">
            <button type="submit" disabled={pending || error?.code === "VERSION_CONFLICT"}>
              Lưu thay đổi
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
