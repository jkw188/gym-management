import { useState, type FormEvent } from "react";
import { orderDate, orderMoney } from "../orders/orders.api";
import { CommandRecovery, useReturnCommand } from "../returns/useReturnCommand";
import type { RefundDetail } from "./refunds.api";

export function RefundPayout({
  refund,
  onChanged,
}: {
  refund: RefundDetail;
  onChanged: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"confirm" | "fail">("confirm");
  const [method, setMethod] = useState("CASH"),
    [paidOutAt, setPaidOutAt] = useState(""),
    [evidenceNote, setEvidenceNote] = useState("");
  const [payoutAccountCode, setAccount] = useState(""),
    [bankReference, setBank] = useState(""),
    [cashVoucherReference, setVoucher] = useState("");
  const [failureReason, setReason] = useState(""),
    [checked, setChecked] = useState(false);
  const state = useReturnCommand<{ id: string }>("payout", onChanged);
  const locked =
    Boolean(state.command) ||
    state.pending ||
    state.denied ||
    refund.status === "SUCCEEDED";

  function confirm(event: FormEvent) {
    event.preventDefault();
    if (!checked || locked) return;
    state.submit(
      {
        version: refund.version ?? 0,
        amount: refund.amount,
        method,
        paidOutAt: new Date(`${paidOutAt}+07:00`).toISOString(),
        evidenceNote: evidenceNote.trim(),
        ...(method === "CASH"
          ? { cashVoucherReference: cashVoucherReference.trim() }
          : {
              payoutAccountCode: payoutAccountCode.trim(),
              bankReference: bankReference.trim(),
            }),
      },
      refund.id,
      "REFUND_CONFIRM",
    );
  }
  function fail(event: FormEvent) {
    event.preventDefault();
    if (!locked)
      state.submit(
        {
          version: refund.version ?? 0,
          evidenceNote: evidenceNote.trim(),
          failureReason: failureReason.trim(),
        },
        refund.id,
        "REFUND_FAIL",
      );
  }

  return (
    <section aria-label="Đối soát thực chi">
      <CommandRecovery state={state} />
      {refund.status !== "SUCCEEDED" && (
        <div className="gm-form-meta" style={{ marginBottom: 0 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
              marginBottom: 12,
            }}
          >
            <strong style={{ fontSize: 13, color: "#122346" }}>
              Đối soát thực chi
            </strong>
            <div
              className="jk-desk-tabs"
              role="group"
              aria-label="Chọn thao tác hoàn tiền"
              style={{ margin: 0 }}
            >
              <button
                type="button"
                aria-pressed={mode === "confirm"}
                onClick={() => setMode("confirm")}
              >
                Xác nhận đã chi
              </button>
              <button
                type="button"
                aria-pressed={mode === "fail"}
                onClick={() => setMode("fail")}
              >
                Ghi nhận thất bại
              </button>
            </div>
          </div>
          <p className="gm-form-note" style={{ marginBottom: 12 }}>
            Số tiền phải chi đủ: <strong>{orderMoney(refund.amount)}</strong>.
            Chỉ xác nhận sau khi đã trả tiền thật và có chứng từ hợp lệ.
          </p>
          <fieldset
            disabled={locked}
            style={{ margin: 0, padding: 0, border: 0 }}
          >
            {mode === "confirm" ? (
              <form onSubmit={confirm}>
                <div className="gm-form-grid">
                  <div className="gm-form-field">
                    <label>
                      Phương thức chi
                      <select
                        value={method}
                        onChange={(event) => setMethod(event.target.value)}
                      >
                        <option value="CASH">Tiền mặt</option>
                        <option value="TRANSFER">Chuyển khoản</option>
                      </select>
                    </label>
                  </div>
                  <div className="gm-form-field">
                    <label>
                      Thời điểm thực chi (VN) *
                      <input
                        required
                        type="datetime-local"
                        value={paidOutAt}
                        onChange={(event) => setPaidOutAt(event.target.value)}
                      />
                    </label>
                  </div>
                  {method === "CASH" ? (
                    <div className="gm-form-field gm-form-wide">
                      <label>
                        Số phiếu chi *
                        <input
                          required
                          maxLength={100}
                          placeholder="Ví dụ PC-2026-001"
                          value={cashVoucherReference}
                          onChange={(event) => setVoucher(event.target.value)}
                        />
                      </label>
                    </div>
                  ) : (
                    <>
                      <div className="gm-form-field">
                        <label>
                          Mã tài khoản chi *
                          <input
                            required
                            maxLength={40}
                            placeholder="Ví dụ GM_VND"
                            value={payoutAccountCode}
                            onChange={(event) => setAccount(event.target.value)}
                          />
                        </label>
                      </div>
                      <div className="gm-form-field">
                        <label>
                          Mã giao dịch ngân hàng *
                          <input
                            required
                            maxLength={100}
                            value={bankReference}
                            onChange={(event) => setBank(event.target.value)}
                          />
                        </label>
                      </div>
                    </>
                  )}
                  <div className="gm-form-field gm-form-wide">
                    <label>
                      Bằng chứng đối soát (10–500 ký tự) *
                      <textarea
                        required
                        minLength={10}
                        maxLength={500}
                        value={evidenceNote}
                        onChange={(event) =>
                          setEvidenceNote(event.target.value)
                        }
                      />
                    </label>
                  </div>
                  <div className="gm-form-field gm-form-wide">
                    <label>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => setChecked(event.target.checked)}
                      />
                      Đã xác minh tiền được trả thật, chứng từ chưa dùng cho
                      khoản khác
                    </label>
                  </div>
                </div>
                <div
                  className="jk-dialog-actions"
                  style={{ marginTop: 12, paddingTop: 12 }}
                >
                  <button
                    type="submit"
                    disabled={!checked || evidenceNote.trim().length < 10}
                  >
                    Xác nhận đã hoàn tiền
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={fail}>
                <div className="gm-form-grid">
                  <div className="gm-form-field gm-form-wide">
                    <label>
                      Bằng chứng đối soát (10–500 ký tự) *
                      <textarea
                        required
                        minLength={10}
                        maxLength={500}
                        value={evidenceNote}
                        onChange={(event) =>
                          setEvidenceNote(event.target.value)
                        }
                      />
                    </label>
                  </div>
                  <div className="gm-form-field gm-form-wide">
                    <label>
                      Lý do xác minh chưa chi thành công *
                      <textarea
                        required
                        minLength={10}
                        maxLength={500}
                        value={failureReason}
                        onChange={(event) => setReason(event.target.value)}
                      />
                    </label>
                  </div>
                </div>
                <div
                  className="jk-dialog-actions"
                  style={{ marginTop: 12, paddingTop: 12 }}
                >
                  <button
                    type="submit"
                    className="danger"
                    disabled={
                      evidenceNote.trim().length < 10 ||
                      failureReason.trim().length < 10
                    }
                  >
                    Ghi nhận chi chưa thành công
                  </button>
                </div>
              </form>
            )}
          </fieldset>
        </div>
      )}

      {refund.payoutEvidence && (
        <div
          className="gm-form-meta"
          style={{ marginTop: 12, marginBottom: 0 }}
        >
          <dl className="gm-facts">
            <div>
              <dt>Chứng từ thực chi</dt>
              <dd>
                {refund.payoutEvidence.cashVoucherReference ??
                  refund.payoutEvidence.bankReference ??
                  "—"}
              </dd>
            </div>
            <div>
              <dt>Ghi chú đối soát</dt>
              <dd>{refund.payoutEvidence.evidenceNote}</dd>
            </div>
          </dl>
        </div>
      )}

      {refund.attempts && refund.attempts.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <strong style={{ fontSize: 12, color: "#354666" }}>
            Lịch sử đối soát ({refund.attempts.length})
          </strong>
          {refund.attempts.map((attempt) => (
            <p
              key={attempt.id}
              style={{ margin: "6px 0 0", fontSize: 12, color: "#425a79" }}
            >
              <b>{orderDate(attempt.occurredAt)}</b> · {attempt.statusBefore} →{" "}
              {attempt.statusAfter} · {attempt.evidenceNote}
              {attempt.failureReason ? ` (${attempt.failureReason})` : ""}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
