// Tầng giao diện: liên kết hồ sơ hội viên với tài khoản đăng nhập.
import { useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { Icon } from '../../components/Icon';
import { membersApi, type LinkCandidate, type LinkInput, type LinkResult, type Member, type MemberOperation } from './members.api';
import { localPhone } from '../../utils/phone';

// Ghép câu lỗi chung với lỗi từng ô thành một câu để hiển thị.
export function memberErrorMessage(cause: unknown) {
  const message =
    cause instanceof Error ? cause.message : "Không thể thực hiện thao tác";
  const fields =
    cause instanceof ApiError
      ? cause.details
          ?.map((detail) => `${detail.field}: ${detail.message}`)
          .join("; ")
      : "";
  return `${message}${fields ? ` (${fields})` : ""}${cause instanceof ApiError && cause.requestId ? ` — Mã tra cứu: ${cause.requestId}` : ""}`;
}

export function isMemberOutcomeUnknown(cause: unknown) {
  return (
    !(cause instanceof ApiError) ||
    cause.status === undefined ||
    cause.status >= 500
  );
}

// Khi mất mạng lúc gửi: hỏi server lệnh có khóa này đã làm xong chưa, tránh gửi trùng.
export async function recoverMemberOperation(
  operation: MemberOperation,
  key: string,
) {
  try {
    return (await membersApi.lookup(operation, key)).responseBody;
  } catch (cause) {
    if (!(
      cause instanceof ApiError &&
      cause.status === 404 &&
      cause.code === "OPERATION_UNKNOWN"
    ))
      throw cause;
    // Yêu cầu gốc có thể đang chạy. Chỉ gửi lại dữ liệu và khóa đã lưu.
    return null;
  }
}

// Tìm tài khoản theo số điện thoại rồi liên kết với hồ sơ hội viên.
export function MemberAccountLink({
  member,
  onLinked,
  onReloaded,
  onLockChange,
}: {
  member: Member;
  onLinked: (member: Member) => void;
  onReloaded: (member: Member) => void;
  onLockChange?: (locked: boolean) => void;
}) {
  const [phone, setPhone] = useState(member.phone);
  const [candidates, setCandidates] = useState<LinkCandidate[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [method, setMethod] = useState<LinkInput["verificationMethod"] | "">(
    "",
  );
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const intent = useRef<{ key: string; input: LinkInput } | null>(null);
  const busy = useRef(false);

  function clearSelection() {
    setCandidates(null);
    setSelectedId("");
    setConfirmed(false);
  }
  async function search(event: FormEvent) {
    event.preventDefault();
    if (busy.current || intent.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    clearSelection();
    try {
      setCandidates((await membersApi.candidates(phone)).items);
    } catch (cause) {
      setError(memberErrorMessage(cause));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function run(
    current: NonNullable<typeof intent.current>,
    recover = false,
  ) {
    if (busy.current) return;
    busy.current = true;
    intent.current = current;
    setPending(true);
    setError("");
    onLockChange?.(true);
    try {
      const recovered = recover
        ? ((await recoverMemberOperation(
            "MEMBER_LINK",
            current.key,
          )) as LinkResult | null)
        : null;
      const result =
        recovered ??
        (await membersApi.link(member.id, current.input, current.key));
      intent.current = null;
      setUncertain(false);
      onLinked(result.member);
    } catch (cause) {
      setError(memberErrorMessage(cause));
      const unknown = isMemberOutcomeUnknown(cause);
      setUncertain(unknown);
      if (!unknown) {
        intent.current = null;
        clearSelection();
        setStale(
          cause instanceof ApiError && cause.code === "VERSION_CONFLICT",
        );
      }
    } finally {
      busy.current = false;
      setPending(false);
      onLockChange?.(intent.current !== null);
    }
  }
  function link(event: FormEvent) {
    event.preventDefault();
    if (
      busy.current ||
      intent.current ||
      !selectedId ||
      !method ||
      !confirmed ||
      note.trim().length < 10
    )
      return;
    void run({
      key: crypto.randomUUID(),
      input: {
        accountId: selectedId,
        version: member.version,
        verificationMethod: method,
        verificationNote: note.trim(),
      },
    });
  }
  async function reload() {
    if (busy.current || intent.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    onLockChange?.(true);
    try {
      const result = await membersApi.detail(member.id);
      setPhone(result.member.phone);
      setStale(false);
      onReloaded(result.member);
    } catch (cause) {
      setError(memberErrorMessage(cause));
    } finally {
      busy.current = false;
      setPending(false);
      onLockChange?.(false);
    }
  }
  const frozen = pending || uncertain || stale;
  return (
    <section aria-label="Liên kết tài khoản" style={{ marginTop: 10 }}>
      {error && (
        <p role="alert" className="gm-form-alert" style={{ marginBottom: 10 }}>
          {error}
        </p>
      )}
      {pending && (
        <p role="status" className="gm-form-note">
          Đang xử lý liên kết…
        </p>
      )}
      {stale && (
        <div className="gm-form-alert" style={{ marginBottom: 10 }}>
          <p>
            Tải lại hồ sơ để lấy phiên bản mới nhất trước khi đối chiếu lại.
          </p>
          <button
            type="button"
            className="secondary"
            disabled={pending}
            onClick={() => void reload()}
          >
            Tải lại dữ liệu liên kết
          </button>
        </div>
      )}
      {uncertain && (
        <div className="gm-form-alert" style={{ marginBottom: 10 }}>
          <p>
            Chưa xác định kết quả. Giữ nguyên dữ liệu và khóa yêu cầu trong
            trang này.
          </p>
          <button
            type="button"
            className="gm-primary"
            disabled={pending}
            onClick={() => intent.current && void run(intent.current, true)}
          >
            Tra cứu / thử lại cùng khóa
          </button>
        </div>
      )}
      <form onSubmit={search}>
        <fieldset
          disabled={frozen}
          style={{ margin: 0, padding: 0, border: 0 }}
        >
          <div className="gm-pos-search-bar">
            <input
              required
              type="tel"
              placeholder="Nhập chính xác số điện thoại tài khoản"
              aria-label="Số điện thoại tài khoản"
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                clearSelection();
              }}
            />
            <button type="submit" className="secondary">
              <Icon name="search" label="Tìm chính xác số điện thoại" />
            </button>
          </div>
        </fieldset>
      </form>
      {candidates?.length === 0 && (
        <p className="gm-form-note" style={{ marginBottom: 0 }}>
          Không tìm thấy tài khoản MEMBER đang hoạt động.
        </p>
      )}
      {!!candidates?.length && (
        <form
          onSubmit={link}
          className="gm-form-meta"
          style={{ marginTop: 10, marginBottom: 0 }}
        >
          <fieldset
            disabled={frozen}
            style={{
              margin: 0,
              padding: 0,
              border: 0,
              display: "grid",
              gap: 10,
            }}
          >
            {candidates.map((candidate) => (
              <label
                key={candidate.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 13,
                }}
              >
                <input
                  type="radio"
                  name="account"
                  required
                  disabled={!candidate.canLink}
                  checked={selectedId === candidate.id}
                  onChange={() => {
                    setSelectedId(candidate.id);
                    setConfirmed(false);
                  }}
                />
                <span>
                  <strong>{candidate.fullName}</strong> —{" "}
                  {localPhone(candidate.phone)}
                  {!candidate.canLink && " (Không đủ điều kiện liên kết)"}
                </span>
              </label>
            ))}
            <div className="gm-form-grid">
              <div className="gm-form-field gm-form-wide">
                <label>
                  Cách đối chiếu *
                  <select
                    required
                    value={method}
                    onChange={(event) => {
                      setMethod(event.target.value as typeof method);
                      setConfirmed(false);
                    }}
                  >
                    <option value="">Chọn cách đối chiếu</option>
                    <option value="IN_PERSON_ACCOUNT">
                      Đối chiếu tài khoản trực tiếp
                    </option>
                    <option value="IN_PERSON_DOCUMENT">
                      Đối chiếu giấy tờ trực tiếp
                    </option>
                  </select>
                </label>
              </div>
              <div className="gm-form-field gm-form-wide">
                <label>
                  Ghi nhận đối chiếu (10–500 ký tự) *
                  <textarea
                    required
                    minLength={10}
                    maxLength={500}
                    placeholder="Mô tả cách đối chiếu tại quầy (tránh ghi số CCCD)"
                    value={note}
                    onChange={(event) => {
                      setNote(event.target.value);
                      setConfirmed(false);
                    }}
                  />
                </label>
              </div>
            </div>
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              <input
                type="checkbox"
                style={{ width: 16, height: 16, marginTop: 2, flex: "none" }}
                required
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              Tôi đã đối chiếu trực tiếp và xác nhận đúng người
            </label>
            <div
              className="jk-dialog-actions"
              style={{ marginTop: 4, paddingTop: 10 }}
            >
              <button
                type="submit"
                className="gm-primary"
                disabled={
                  !selectedId ||
                  !method ||
                  !confirmed ||
                  note.trim().length < 10
                }
              >
                Xác nhận liên kết
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}
