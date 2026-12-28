// Tầng giao diện: form tạo/sửa chính sách chuyển đổi và ô chọn gói.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { CatalogError, catalogError } from './PlanForm';
import { findCreatedPolicy, plansApi, type CatalogPage, type CatalogStatus, type Plan, type PlanPolicy } from './plans.api';
import { formatVnd } from '../../utils/money';
import { usePlanNames } from './plan-names';
import { Icon } from '../../components/Icon';

// Search/page rather than truncating the selectable catalog to its first 100 entries.
export function PlanPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<CatalogPage<Plan>>();
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    plansApi
      .list({ q, page, limit: 20 }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(catalogError(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [q, page, retry]);
  return (
    <div>
      <label>
        {`Tìm ${label.toLowerCase()}`}
        <input
          value={q}
          maxLength={120}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
      </label>
      <label>
        {label}
        <select
          required
          value={value}
          disabled={loading || Boolean(error)}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Chọn gói</option>
          {value && !result?.items.some((plan) => plan.id === value) && (
            <option value={value}>{value} (đã chọn)</option>
          )}
          {result?.items.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.code} — {plan.kind} — {formatVnd(plan.price)} —{" "}
              {plan.status === "ACTIVE" ? "Đang bán" : "Ngừng bán"}
            </option>
          ))}
        </select>
      </label>
      {loading && <p role="status">Đang tải gói…</p>}
      {!loading && !error && result?.items.length === 0 && (
        <p>Không tìm thấy gói.</p>
      )}
      <CatalogError error={error} />
      {error && (
        <button type="button" onClick={() => setRetry((value) => value + 1)}>
          Thử lại {label.toLowerCase()}
        </button>
      )}
      <div className="pagination">
        <button
          type="button"
          disabled={loading || page <= 1}
          onClick={() => setPage(page - 1)}
        >
          <Icon name="prev" label={`Trang trước ${label.toLowerCase()}`} />
        </button>
        <span>
          {page} / {result?.totalPages ?? 0}
        </span>
        <button
          type="button"
          disabled={loading || !result || page >= result.totalPages}
          onClick={() => setPage(page + 1)}
        >
          <Icon name="next" label={`Trang sau ${label.toLowerCase()}`} />
        </button>
      </div>
    </div>
  );
}

// Form tạo hoặc sửa chính sách chuyển đổi. Có initial là đang sửa.
export function PolicyForm({
  initial,
  onClose,
  onSaved,
}: {
  initial?: PlanPolicy;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [policy, setPolicy] = useState(initial);
  const planName = usePlanNames(Boolean(policy));
  const [from, setFrom] = useState(initial?.fromPlanId ?? "");
  const [to, setTo] = useState(initial?.toPlanId ?? "");
  const [status, setStatus] = useState<CatalogStatus>(
    initial?.status ?? "INACTIVE",
  );
  const [note, setNote] = useState(initial?.note ?? "");
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [notice, setNotice] = useState("");
  const busy = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || uncertain) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      if (policy)
        await plansApi.updatePolicy(policy.id, {
          version: policy.version,
          status,
          note,
        });
      else
        await plansApi.createPolicy({
          fromPlanId: from,
          toPlanId: to,
          status,
          note,
        });
      onSaved();
    } catch (failure) {
      const next = catalogError(failure);
      setError(next);
      if (
        !policy &&
        (!next.status || next.status >= 500 || next.code === "POLICY_EXISTS")
      )
        setUncertain(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function lookup(reload: boolean) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      const found = await findCreatedPolicy(from, to);
      if (found) {
        setPolicy(found);
        setStatus(found.status);
        setNote(found.note ?? "");
        setNotice("Đã tải chính sách hiện tại. Hãy đối chiếu trước khi sửa.");
      } else if (reload)
        throw new ApiError(
          "Không tìm thấy chính sách. Bản nhập vẫn được giữ.",
          404,
        );
      else setNotice("Chưa tìm thấy cặp chính sách. Bạn có thể gửi lại.");
      setUncertain(false);
      setError(null);
    } catch (failure) {
      setError(catalogError(failure));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const fieldError = (field: string) =>
    error?.details
      ?.filter((detail) => detail.field === field)
      .map((detail, i) => (
        <p key={i} className="field-error">
          {detail.message}
        </p>
      ));
  return (
    <section aria-label="Chính sách chuyển đổi">
      <h3>{policy ? "Sửa chính sách" : "Tạo chính sách"}</h3>
      <p className="gm-form-note">
        Cách tính cố định: trừ tiền theo số ngày còn lại của gói cũ. Bật khi hai
        gói đang bán, cùng loại, giá đích cao hơn; số buổi PT của gói đích không
        thấp hơn.
      </p>
      <form onSubmit={(event) => void submit(event)}>
        <fieldset disabled={pending || uncertain}>
          <div className="gm-form-grid">
            {policy ? (
              <div className="gm-form-field gm-form-wide">
                <div className="gm-form-meta" style={{ margin: 0 }}>
                  <dl className="gm-facts">
                    <div>
                      <dt>Gói nguồn</dt>
                      <dd>{planName(from)}</dd>
                    </div>
                    <div>
                      <dt>Gói đích</dt>
                      <dd>{planName(to)}</dd>
                    </div>
                  </dl>
                </div>
              </div>
            ) : (
              <>
                <div className="gm-form-field">
                  <PlanPicker
                    label="Gói nguồn"
                    value={from}
                    onChange={setFrom}
                  />
                  {fieldError("fromPlanId")}
                </div>
                <div className="gm-form-field">
                  <PlanPicker label="Gói đích" value={to} onChange={setTo} />
                  {fieldError("toPlanId")}
                </div>
              </>
            )}
            <div className="gm-form-field gm-form-wide">
              <label htmlFor="policy-status">Trạng thái chính sách</label>
              <select
                id="policy-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as CatalogStatus)}
              >
                <option value="INACTIVE">Ngừng áp dụng</option>
                <option value="ACTIVE">Đang áp dụng</option>
              </select>
              {fieldError("status")}
            </div>
            <div className="gm-form-field gm-form-wide">
              <label htmlFor="policy-note">Ghi chú</label>
              <textarea
                id="policy-note"
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              {fieldError("note")}
            </div>
          </div>
        </fieldset>
        <CatalogError error={error} />
        {notice && (
          <p role="status" className="gm-form-note" style={{ marginTop: 12 }}>
            {notice}
          </p>
        )}
        {error?.code === "VERSION_CONFLICT" && (
          <div className="gm-form-alert">
            <p>
              Bản nhập được giữ. Tải lại sẽ bỏ bản nhập để lấy phiên bản mới.
            </p>
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => void lookup(true)}
            >
              Bỏ bản nhập và tải lại chính sách
            </button>
          </div>
        )}
        {uncertain && (
          <div className="gm-form-alert">
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => void lookup(false)}
            >
              Tra cứu cặp chính sách trước khi thử lại
            </button>
          </div>
        )}
        <div className="jk-dialog-actions">
          <button
            type="button"
            className="secondary"
            disabled={pending}
            onClick={onClose}
          >
            Quay lại
          </button>
          <button
            type="submit"
            disabled={
              pending || uncertain || error?.code === "VERSION_CONFLICT"
            }
          >
            {pending ? "Đang xử lý…" : "Lưu chính sách"}
          </button>
        </div>
      </form>
    </section>
  );
}
