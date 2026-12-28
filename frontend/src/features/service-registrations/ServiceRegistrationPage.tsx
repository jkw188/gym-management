// Tầng giao diện – trang (US-18 bước 3): /member/service-registrations – Member chọn gói, ngày bắt đầu, cách trả dự kiến,
// xem trước giá do server tính, tạo yêu cầu mua, xem hướng dẫn chờ thu, lịch sử mua và tự hủy yêu cầu đúng quyền.
// Giá, ngày kết thúc, canCancel, version lấy nguyên từ server; trang không tự tính và không bao giờ gọi confirm-payment (US-18-F03).
import { LocalPuzzlerTable } from "../../components/LocalPuzzlerTable";
import { StatusChip } from "../../components/StatusChip";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { useAccountId } from '../notifications/inbox-signals';
import { formatVnd } from '../../utils/money';
import { Icon } from '../../components/Icon';
import { VnpayPayButton } from '../payments/VnpayPayButton';
import { comparePlans } from '../services/plan-order';
import { showVnpayButton, toPreferredMethod, useVnpayRedirect, VnpayRedirectStatus, type PaymentChoice } from '../payments/useVnpayRedirect';
import type { PublicPlan } from '../services/services.api';
import { isValidCancelReason, serviceRegistrationsApi, type CancelInput, type MySale, type PaymentInstructions, type RegistrationInput, type RegistrationQuote, type RegistrationResult, type SaleStatus } from './service-registrations.api';

// "2026-12-04" → "04/12/2026" (ngày đã là ngày Việt Nam do server tính).
const formatDay = (day: string) => day.split("-").reverse().join("/");
// Hôm nay theo giờ Việt Nam, dạng YYYY-MM-DD, làm giá trị mặc định cho ô ngày bắt đầu.
const todayVn = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(
    new Date(),
  );

const STATUS_LABELS: Record<SaleStatus, string> = {
  PENDING: "Chờ xác nhận thu",
  SETTLED: "Đã thanh toán",
  CANCELLED: "Đã hủy",
};

// US-18-TC03: lý do server báo chưa đăng ký được (preview canProceed=false).
const BLOCKING_LABELS: Record<string, string> = {
  CURRENT_SERVICE_EXISTS:
    "Bạn đã có gói cùng loại đang hiệu lực hoặc sắp hiệu lực nên chưa thể đăng ký thêm.",
  PENDING_SALE_EXISTS:
    "Bạn đang có yêu cầu mua gói cùng loại chờ nhân viên xác nhận thu. Hãy thanh toán hoặc hủy yêu cầu đó trước.",
};

const NOT_LINKED =
  "Tài khoản của bạn chưa được liên kết hồ sơ hội viên. Vui lòng liên hệ quầy lễ tân để được liên kết trước khi đăng ký gói.";
const TRANSFER_UNAVAILABLE =
  "Chuyển khoản hiện không khả dụng. Vui lòng chọn Tiền mặt.";
const PLAN_CHANGED =
  "Gói đã thay đổi hoặc ngừng bán. Danh mục đã được tải lại, hãy chọn lại gói và xem trước.";

const codeOf = (error: unknown) =>
  error instanceof ApiError ? error.code : undefined;

// 400 hiện message trong error.details (US-18-TC03); lỗi khác hiện message của server.
function describeError(error: unknown, fallback: string) {
  if (error instanceof ApiError) {
    if (error.status === 400 && error.details?.length)
      return error.details.map((detail) => detail.message).join(" ");
    if (error.message) return error.message;
  }
  return fallback;
}

// US-18-TC09: mất phản hồi hoặc 503 hạ tầng → chưa biết server đã tạo hay chưa, phải gửi lại CÙNG key.
// 503 thiếu cấu hình chuyển khoản là lỗi chắc chắn (chưa tạo gì) nên không tính.
function isUnknownOutcome(error: unknown) {
  if (!(error instanceof ApiError)) return true;
  if (error.status === undefined) return true;
  return (
    error.status >= 500 && error.code !== "RECEIVING_ACCOUNTS_NOT_CONFIGURED"
  );
}

// Hai nhóm trong ô chọn gói, thay cho đuôi (GYM)/(PT) sau tên gói.
const PLAN_GROUPS = [
  { kind: "GYM", label: "Gói Gym" },
  { kind: "PT", label: "Gói PT" },
] as const;

// Hội viên tự đăng ký gói online: chọn gói, ngày bắt đầu, cách trả rồi xác nhận.
export function ServiceRegistrationPage() {
  const accountId = useAccountId();
  const [params] = useSearchParams();
  const suggestedPlan = params.get("plan");
  const initialPlan =
    suggestedPlan && /^[a-f0-9]{24}$/i.test(suggestedPlan) ? suggestedPlan : "";

  // Dữ liệu từ server.
  const [plans, setPlans] = useState<PublicPlan[] | null>(null);
  const [plansError, setPlansError] = useState("");
  const [memberLinked, setMemberLinked] = useState<boolean | null>(null);
  const [history, setHistory] = useState<MySale[] | null>(null);
  const [historyError, setHistoryError] = useState("");

  // Form chọn gói/ngày/cách trả.
  const [planId, setPlanId] = useState(initialPlan);
  const [startDate, setStartDate] = useState(todayVn);
  const [method, setMethod] = useState<PaymentChoice>("CASH");
  // US-68 D27: chọn VNPAY thì tạo yêu cầu xong tự mở cổng VNPAY.
  const vnpay = useVnpayRedirect();

  // Xem trước và tạo yêu cầu.
  const [quote, setQuote] = useState<RegistrationQuote | null>(null);
  const [quotedInput, setQuotedInput] = useState<RegistrationInput | null>(
    null,
  );
  const [formError, setFormError] = useState("");
  const [canRetry, setCanRetry] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<RegistrationResult | null>(null);
  // Cách trả của yêu cầu vừa tạo; giữ riêng vì khách có thể đổi lựa chọn trên form sau đó.
  const [resultMethod, setResultMethod] = useState<PaymentChoice>("CASH");

  // Hướng dẫn thanh toán.
  const [guide, setGuide] = useState<PaymentInstructions | null>(null);
  const [guideError, setGuideError] = useState("");
  // Hướng dẫn đang hiện là của giao dịch nào; null = không hiện vùng hướng dẫn.
  const [guideTransactionId, setGuideTransactionId] = useState<string | null>(
    null,
  );

  // Tự hủy yêu cầu.
  const [cancelTarget, setCancelTarget] = useState<MySale | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [cancelNotice, setCancelNotice] = useState("");

  // US-18-TC12: ref chặn bấm kép ngay lập tức (state chỉ cập nhật ở lần render sau).
  const submittingNow = useRef(false);
  const cancellingNow = useRef(false);
  // US-18-TC09: key gắn với nội dung yêu cầu; cùng nội dung (Thử lại) → cùng key, đổi nội dung → key mới.
  const pendingKey = useRef<{ payload: string; key: string } | null>(null);
  const pendingCancelKey = useRef<{ payload: string; key: string } | null>(
    null,
  );
  // Số thứ tự lần tải, bỏ kết quả về muộn của lần tải cũ (hoặc của account cũ).
  const plansLoad = useRef(0);
  const historyLoad = useRef(0);
  const guideLoad = useRef(0);

  const loadPlans = useCallback(async () => {
    const loadNumber = ++plansLoad.current;
    setPlansError("");
    if (!accountId) return;
    try {
      const page = await serviceRegistrationsApi.listPlans();
      if (loadNumber === plansLoad.current)
        setPlans([...page.items].sort(comparePlans));
    } catch (error) {
      if (loadNumber === plansLoad.current)
        setPlansError(describeError(error, "Không tải được danh mục gói."));
    }
  }, [accountId]);

  // Trả về danh sách vừa tải (null nếu lỗi hoặc đã có lần tải mới hơn) để handleCancel đọc trạng thái mới.
  const loadHistory = useCallback(async (): Promise<MySale[] | null> => {
    const loadNumber = ++historyLoad.current;
    setHistoryError("");
    if (!accountId) return null;
    try {
      const page = await serviceRegistrationsApi.listMySales();
      if (loadNumber !== historyLoad.current) return null;
      // US-18-TC02: chưa liên kết hồ sơ → hướng dẫn liên hệ quầy, không cho đăng ký.
      setMemberLinked(page.memberLinked);
      setHistory(page.items);
      return page.items;
    } catch (error) {
      if (loadNumber === historyLoad.current)
        setHistoryError(
          describeError(error, "Không tải được lịch sử mua gói."),
        );
      return null;
    }
  }, [accountId]);

  async function loadGuide(transactionId: string) {
    const loadNumber = ++guideLoad.current;
    setGuide(null);
    setGuideError("");
    setGuideTransactionId(transactionId);
    try {
      const instructions =
        await serviceRegistrationsApi.paymentInstructions(transactionId);
      if (loadNumber === guideLoad.current) setGuide(instructions);
    } catch (error) {
      // US-18-TC07: 404 → báo không tìm thấy giao dịch, không hiện hướng dẫn cũ.
      if (loadNumber === guideLoad.current)
        setGuideError(
          describeError(error, "Không tải được hướng dẫn thanh toán."),
        );
    }
  }

  // US-18-TC02: đổi account thì xóa ngay mọi dữ liệu của account trước (chạy trước các effect tải bên dưới).
  useEffect(() => {
    setPlans(null);
    setMemberLinked(null);
    setHistory(null);
    setPlanId(initialPlan);
    setQuote(null);
    setQuotedInput(null);
    setFormError("");
    setCanRetry(false);
    setResult(null);
    setGuide(null);
    setGuideError("");
    setGuideTransactionId(null);
    setCancelTarget(null);
    setCancelError("");
    setCancelNotice("");
    pendingKey.current = null;
    pendingCancelKey.current = null;
    guideLoad.current += 1;
  }, [accountId, initialPlan]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);
  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Đổi gói/ngày/cách trả thì bản xem trước cũ không còn đúng → phải xem trước lại.
  function clearQuote() {
    setQuote(null);
    setQuotedInput(null);
    setFormError("");
    setCanRetry(false);
  }

  // Lỗi chắc chắn (server đã từ chối) của xem trước hoặc tạo.
  function showRejection(error: unknown) {
    const code = codeOf(error);
    if (code === "MEMBER_PROFILE_REQUIRED") {
      setMemberLinked(false);
      return;
    }
    // US-18-TC08: chuyển khoản chưa cấu hình → gợi ý chọn Tiền mặt trước khi tạo.
    if (code === "RECEIVING_ACCOUNTS_NOT_CONFIGURED") {
      setFormError(TRANSFER_UNAVAILABLE);
      return;
    }
    // US-18-TC03: gói đổi version hoặc ngừng bán → tải lại danh mục để lấy version mới.
    if (code === "PLAN_CHANGED" || code === "PLAN_NOT_AVAILABLE") {
      setFormError(PLAN_CHANGED);
      void loadPlans();
      return;
    }
    setFormError(describeError(error, "Không gửi được yêu cầu."));
  }

  // US-18-TC01: Xem trước gửi ĐÚNG 4 field; planVersion lấy từ danh mục để server phát hiện gói đã đổi.
  async function handlePreview() {
    clearQuote();
    const plan = plans?.find((item) => item.id === planId);
    if (!plan) {
      setFormError("Hãy chọn gói tập.");
      return;
    }
    if (!startDate) {
      setFormError("Hãy chọn ngày bắt đầu.");
      return;
    }
    const input: RegistrationInput = {
      planId: plan.id,
      planVersion: plan.version,
      startDate,
      preferredPaymentMethod: toPreferredMethod(method),
    };
    try {
      const preview = await serviceRegistrationsApi.preview(input);
      setQuote(preview);
      setQuotedInput(input);
    } catch (error) {
      showRejection(error);
    }
  }

  // US-18-TC01, TC05, TC06, TC09, TC12: gửi yêu cầu đúng nội dung vừa xem trước.
  async function handleConfirm() {
    if (!quotedInput || submittingNow.current) return;
    submittingNow.current = true;
    setSubmitting(true);
    setFormError("");
    setCanRetry(false);
    const payload = JSON.stringify(quotedInput);
    if (pendingKey.current?.payload !== payload)
      pendingKey.current = { payload, key: crypto.randomUUID() };

    try {
      const created = await serviceRegistrationsApi.create(
        quotedInput,
        pendingKey.current.key,
      );
      // Xong một ý định: bỏ key, bỏ bản xem trước, hiện kết quả của server.
      pendingKey.current = null;
      setQuote(null);
      setQuotedInput(null);
      setResult(created);
      setResultMethod(method);
      setGuide(null);
      setGuideError("");
      setGuideTransactionId(null);
      // US-18-TC06: gói 0đ đã hoàn tất, không cần hướng dẫn thanh toán.
      const needsPayment =
        created.transactionStatus === "PENDING" && created.amountDue !== "0";
      // US-68 D27: chọn VNPAY → mở cổng VNPAY thay cho cửa sổ số tài khoản ngân hàng.
      if (needsPayment && method === "VNPAY") {
        void vnpay.payFromInstructions(
          () =>
            serviceRegistrationsApi.paymentInstructions(created.transactionId),
          created.transactionId,
        );
      } else if (needsPayment) {
        void loadGuide(created.transactionId);
      }
      void loadHistory();
    } catch (error) {
      if (isUnknownOutcome(error)) {
        // US-18-TC09: giữ bản xem trước và key; "Thử lại" gửi lại CÙNG key nên server không tạo hai yêu cầu.
        setFormError(
          `${describeError(error, "Không gửi được yêu cầu.")} Chưa rõ yêu cầu đã được ghi nhận chưa, bấm "Thử lại".`,
        );
        setCanRetry(true);
      } else {
        pendingKey.current = null;
        setQuote(null);
        setQuotedInput(null);
        showRejection(error);
        void loadHistory();
      }
    } finally {
      submittingNow.current = false;
      setSubmitting(false);
    }
  }

  // US-18-TC11: nút "Hủy yêu cầu" chỉ mở ô nhập lý do, chưa gửi gì.
  function openCancel(sale: MySale) {
    setCancelTarget(sale);
    setCancelReason("");
    setCancelError("");
    setCancelNotice("");
  }

  // Đóng cửa sổ hủy (nút X, nút "Đóng", phím Esc). Đang gửi yêu cầu hủy thì không cho đóng giữa chừng.
  function closeCancel() {
    if (cancellingNow.current) return;
    setCancelTarget(null);
    setCancelError("");
  }

  // Đóng cửa sổ hướng dẫn thanh toán.
  function closeGuide() {
    setGuideTransactionId(null);
  }

  // Phím Esc đóng cửa sổ đang mở trên cùng: cửa sổ hủy trước, rồi đến hướng dẫn thanh toán.
  // Không ghi danh sách phụ thuộc: effect chạy lại mỗi lần render để luôn dùng closeCancel/closeGuide mới nhất.
  useEffect(() => {
    if (!cancelTarget && !guideTransactionId) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (cancelTarget) closeCancel();
      else closeGuide();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  });

  // US-18-TC11, TC12: giao dịch không còn PENDING (đã hủy, hoặc nhân viên đã thu) thì "Kết quả đăng ký" đổi theo trạng thái mới
  // và ẩn "Hướng dẫn thanh toán" nếu đang hiện cho đúng giao dịch đó – không còn bảo Member trả tiền cho yêu cầu đã kết thúc.
  function applyFinalStatus(transactionId: string, status: SaleStatus) {
    if (status === "PENDING") return;
    setResult((current) =>
      current && current.transactionId === transactionId
        ? { ...current, transactionStatus: status }
        : current,
    );
    setGuideTransactionId((current) =>
      current === transactionId ? null : current,
    );
  }

  // US-18-TC11, TC12: gửi hủy với version của server và Idempotency-Key.
  async function handleCancel() {
    if (
      !cancelTarget ||
      cancellingNow.current ||
      !isValidCancelReason(cancelReason)
    )
      return;
    cancellingNow.current = true;
    setCancelling(true);
    setCancelError("");
    const input: CancelInput = {
      version: cancelTarget.transactionVersion ?? 0,
      reason: cancelReason.trim(),
    };
    const payload = JSON.stringify({ id: cancelTarget.id, ...input });
    if (pendingCancelKey.current?.payload !== payload)
      pendingCancelKey.current = { payload, key: crypto.randomUUID() };

    try {
      await serviceRegistrationsApi.cancel(
        cancelTarget.id,
        input,
        pendingCancelKey.current.key,
      );
      pendingCancelKey.current = null;
      setCancelNotice(`Yêu cầu "${cancelTarget.planName}" đã được hủy.`);
      setCancelTarget(null);
      // Hủy thành công thì giao dịch chắc chắn đã CANCELLED.
      applyFinalStatus(cancelTarget.transactionId, "CANCELLED");
      await loadHistory();
    } catch (error) {
      setCancelError(describeError(error, "Không gửi được yêu cầu hủy."));
      if (!isUnknownOutcome(error)) {
        // Server từ chối (vd nhân viên vừa thu tiền – 409): đóng ô hủy, tải lại lịch sử để thấy trạng thái mới.
        pendingCancelKey.current = null;
        setCancelTarget(null);
        // Trạng thái thật (CANCELLED hay SETTLED) lấy từ lịch sử vừa tải lại, không tự đoán.
        const fresh = await loadHistory();
        const latest = fresh?.find(
          (sale) => sale.transactionId === cancelTarget.transactionId,
        );
        if (latest?.status)
          applyFinalStatus(cancelTarget.transactionId, latest.status);
      }
    } finally {
      cancellingNow.current = false;
      setCancelling(false);
    }
  }

  return (
    <section className="auth-card service-registrations">
      <h2 className="sr-only">Đăng ký gói tập</h2>

      {memberLinked === false && <p className="hint">{NOT_LINKED}</p>}
      <div className="jk-work-columns">
        <div className="jk-glass-panel">
          <section aria-labelledby="registration-form">
            <h3 id="registration-form" className="sr-only">
              Chọn gói
            </h3>
            {plansError && <p role="alert">{plansError}</p>}
            <label>
              Gói tập
              <select
                value={planId}
                onChange={(event) => {
                  setPlanId(event.target.value);
                  clearQuote();
                }}
              >
                <option value="">-- Chọn gói --</option>
                {PLAN_GROUPS.map((group) => (
                  <optgroup key={group.kind} label={group.label}>
                    {(plans ?? [])
                      .filter((plan) => plan.kind === group.kind)
                      .map((plan) => (
                        <option key={plan.id} value={plan.id}>
                          {plan.name} – {formatVnd(plan.price)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label>
              Ngày bắt đầu
              <input
                type="date"
                value={startDate}
                min={todayVn()}
                onChange={(event) => {
                  setStartDate(event.target.value);
                  clearQuote();
                }}
              />
            </label>
            <fieldset
              className="jk-payment-methods"
              disabled={memberLinked === false}
            >
              <legend>Phương thức thanh toán</legend>
              <label>
                <input
                  type="radio"
                  name="preferred-method"
                  checked={method === "CASH"}
                  onChange={() => {
                    setMethod("CASH");
                    clearQuote();
                  }}
                />{" "}
                Tiền mặt tại quầy
              </label>
              <label>
                <input
                  type="radio"
                  name="preferred-method"
                  checked={method === "TRANSFER"}
                  onChange={() => {
                    setMethod("TRANSFER");
                    clearQuote();
                  }}
                />{" "}
                Chuyển khoản ngân hàng
              </label>
              {/* US-68 D27: lựa chọn thứ ba, gửi lên vẫn là TRANSFER rồi tự mở VNPAY sau khi tạo yêu cầu. */}
              <label>
                <input
                  type="radio"
                  name="preferred-method"
                  checked={method === "VNPAY"}
                  onChange={() => {
                    setMethod("VNPAY");
                    clearQuote();
                  }}
                />{" "}
                Chuyển khoản qua VNPAY
              </label>
            </fieldset>
            <button
              type="button"
              className="jk-work-primary"
              disabled={memberLinked === false}
              onClick={() => void handlePreview()}
            >
              Xem trước
            </button>
            {formError && (
              <p className="form-error" role="alert">
                {formError}
              </p>
            )}
            {canRetry && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirm()}
              >
                Thử lại
              </button>
            )}
          </section>

          {quote && (
            <section aria-labelledby="registration-preview">
              <h3 id="registration-preview">Xem trước</h3>
              <p>Số tiền phải trả: {formatVnd(quote.amountDue)}</p>
              <p>
                Thời gian dự kiến: {formatDay(quote.requestedStartDate)} –{" "}
                {formatDay(quote.expectedEndDate)}
              </p>
              <p className="hint">
                Số tiền và ngày do hệ thống tính. {activationText(method)}
              </p>
              {quote.canProceed ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirm()}
                >
                  Xác nhận đăng ký
                </button>
              ) : (
                <p>
                  {(quote.blockingCode &&
                    BLOCKING_LABELS[quote.blockingCode]) ||
                    "Hiện chưa thể đăng ký gói này."}
                </p>
              )}
            </section>
          )}

          {result && (
            <section aria-labelledby="registration-result">
              <h3 id="registration-result">Kết quả đăng ký</h3>
              <p>Mã giao dịch: {result.transactionCode}</p>
              {result.transactionStatus !== "CANCELLED" && (
                <p>Số tiền: {formatVnd(result.amountDue)}</p>
              )}
              <p>
                Thời gian: {formatDay(result.startDate)} –{" "}
                {formatDay(result.endDate)}
              </p>
              <p>{resultMessage(result, resultMethod)}</p>
              {/* US-68 D27 (TC04, TC05): đang chuyển sang VNPAY, VNPAY không khả dụng, hoặc lỗi + "Thử lại" cùng key. */}
              <VnpayRedirectStatus vnpay={vnpay} />
            </section>
          )}
        </div>
        {/* Hướng dẫn thanh toán mở thành cửa sổ nổi; chỉ để đọc nên bấm nền tối cũng đóng. */}
        {guideTransactionId && (guide || guideError) && (
          <div className="modal-backdrop" onClick={closeGuide}>
            <div
              className="modal-card"
              role="dialog"
              aria-modal="true"
              aria-labelledby="payment-guide"
              onClick={(event) => event.stopPropagation()}
            >
              <PaymentGuide
                guide={guide}
                error={guideError}
                onClose={closeGuide}
                transactionId={guideTransactionId}
              />
            </div>
          </div>
        )}

        <section
          className="jk-glass-panel"
          aria-labelledby="registration-history"
        >
          <h3 id="registration-history" className="sr-only">
            Yêu cầu mua gói của tôi
          </h3>
          {historyError && <p role="alert">{historyError}</p>}
          {/* Cửa sổ hủy đang mở thì lỗi hiện trong cửa sổ; đã đóng (server từ chối) thì hiện ở đây. */}
          {cancelError && !cancelTarget && <p role="alert">{cancelError}</p>}
          {history === null && !historyError && (
            <p className="sr-only" role="status">
              Đang tải…
            </p>
          )}
          <LocalPuzzlerTable
            items={history ?? []}
            label="Yêu cầu mua gói"
            loading={history === null && !historyError}
            emptyText={
              history?.length === 0
                ? "Bạn chưa có yêu cầu mua gói nào."
                : undefined
            }
            columnWidths={["20%", "17%", "18%", "18%", "12%", "15%"]}
            headers={[
              "Gói tập",
              "Trạng thái",
              "Số tiền",
              "Thời gian",
              "Kênh",
              "Thao tác",
            ]}
            row={(sale) => (
              <SaleCard
                key={sale.id}
                sale={sale}
                onShowGuide={() => void loadGuide(sale.transactionId)}
                onOpenCancel={() => openCancel(sale)}
              />
            )}
          />
        </section>
      </div>
      {/* Hủy yêu cầu mở thành cửa sổ nổi. Không đóng khi bấm nền tối để khỏi mất lý do đang gõ. */}
      {cancelTarget && (
        <div className="modal-backdrop">
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-title"
          >
            <CancelDialog
              sale={cancelTarget}
              reason={cancelReason}
              cancelling={cancelling}
              error={cancelError}
              onReasonChange={setCancelReason}
              onConfirm={() => void handleCancel()}
              onClose={closeCancel}
            />
          </div>
        </div>
      )}
      {cancelNotice && <p role="status">{cancelNotice}</p>}
    </section>
  );
}

// Gói được kích hoạt khi nào: VNPAY thì hệ thống tự ghi nhận, tiền mặt/chuyển khoản thì chờ nhân viên thu.
function activationText(method: PaymentChoice) {
  return method === "VNPAY"
    ? "Gói được ghi nhận tự động khi VNPAY báo thanh toán thành công."
    : "Gói chỉ có hiệu lực sau khi nhân viên xác nhận đã thu đủ tiền.";
}

// Dòng trạng thái của "Kết quả đăng ký" theo trạng thái giao dịch (US-18-TC05, TC06, TC11).
function resultMessage(result: RegistrationResult, method: PaymentChoice) {
  if (result.transactionStatus === "CANCELLED")
    return "Yêu cầu đã hủy, không cần thanh toán.";
  if (result.transactionStatus === "SETTLED") {
    return result.amountDue === "0"
      ? "Đăng ký hoàn tất: gói miễn phí đã có hiệu lực, không cần thanh toán."
      : "Đã thu đủ tiền, gói đã được ghi nhận.";
  }
  return `${method === "VNPAY" ? "Chờ thanh toán qua VNPAY." : "Chờ nhân viên xác nhận thu."} ${activationText(method)}`;
}

// US-18-TC07, TC08: hướng dẫn thanh toán; mỗi tài khoản nhận là một thẻ. Không có transferOptions thì không hiện tài khoản nào.
function PaymentGuide({
  guide,
  error,
  onClose,
  transactionId,
}: {
  guide: PaymentInstructions | null;
  error: string;
  onClose: () => void;
  transactionId: string;
}) {
  return (
    <section aria-labelledby="payment-guide">
      <div className="modal-head">
        <h3 id="payment-guide">Hướng dẫn thanh toán</h3>
        <button type="button" className="close-x" onClick={onClose}>
          <Icon name="close" label="Đóng" />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {guide && (
        <>
          <p>Mã giao dịch: {guide.transactionCode}</p>
          <p>Số tiền cần trả: {formatVnd(guide.amountDue)}</p>
          <p>{guide.cashInstruction}</p>
          {(guide.transferOptions ?? []).map((option) => (
            <article
              key={option.receivingAccountCode}
              aria-label={option.bankName}
            >
              <h4>{option.bankName}</h4>
              <p>Số tài khoản: {option.accountNumber}</p>
              <p>Chủ tài khoản: {option.accountName}</p>
              <p>Nội dung chuyển khoản: {option.transferContent}</p>
            </article>
          ))}
          {/* Khách chọn tiền mặt thì không nhắc chuyển khoản. */}
          {guide.preferredPaymentMethod !== "CASH" && (
            <p className="hint">
              Sau khi chuyển khoản ngân hàng, nhân viên sẽ đối chiếu và xác nhận
              thu; trang này không tự xác nhận đã nhận tiền.
            </p>
          )}
          {/* US-68-TC05: chỉ hiện nút VNPAY khi backend báo đã cấu hình (vnpayAvailable); thiếu cấu hình thì ẩn. */}
          {showVnpayButton(guide) && (
            <VnpayPayButton
              transactionId={transactionId}
              transactionVersion={guide.transactionVersion ?? 0}
            />
          )}
        </>
      )}
    </section>
  );
}

// Một lần mua trong lịch sử. Nút "Hủy yêu cầu" chỉ khi server báo canCancel (US-18-TC11).
function SaleCard({
  sale,
  onShowGuide,
  onOpenCancel,
}: {
  sale: MySale;
  onShowGuide: () => void;
  onOpenCancel: () => void;
}) {
  return (
    <tr aria-label={sale.planName}>
      <td>
        <strong>{sale.planName}</strong>
      </td>
      <td>
        <StatusChip
          tone={
            sale.status === "SETTLED"
              ? "good"
              : sale.status === "CANCELLED"
                ? "bad"
                : "warn"
          }
        >
          {sale.status ? STATUS_LABELS[sale.status] : "Chưa rõ trạng thái"}
        </StatusChip>
      </td>
      <td>
        {sale.amountDue !== undefined ? (
          <>Số tiền: {formatVnd(sale.amountDue)}</>
        ) : (
          "—"
        )}
      </td>
      <td>
        {formatDay(sale.startDate)} – {formatDay(sale.endDate)}
      </td>
      <td>{sale.channel === "SELF_SERVICE" ? "Tự đăng ký" : "Mua tại quầy"}</td>
      <td className="sale-actions">
        <div className="gm-row-actions">
          {sale.status === "PENDING" && (
            <button
              type="button"
              className="gm-row-link"
              aria-label="Xem hướng dẫn thanh toán"
              onClick={onShowGuide}
            >
              Hướng dẫn <Icon name="next" />
            </button>
          )}
          {sale.canCancel && (
            <button
              type="button"
              className="gm-row-link"
              aria-label="Hủy yêu cầu"
              onClick={onOpenCancel}
            >
              Hủy <Icon name="next" />
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

interface CancelDialogProps {
  sale: MySale;
  reason: string;
  cancelling: boolean;
  error: string;
  onReasonChange: (reason: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

// Nội dung cửa sổ "Hủy yêu cầu": nhập lý do rồi xác nhận (US-18-TC11, TC12).
function CancelDialog(props: CancelDialogProps) {
  return (
    <>
      <div className="modal-head">
        <h3 id="cancel-title">Hủy yêu cầu</h3>
        <button
          type="button"
          className="close-x"
          disabled={props.cancelling}
          onClick={props.onClose}
        >
          <Icon name="close" label="Đóng" />
        </button>
      </div>
      <p>{props.sale.planName}</p>
      {props.error && <p role="alert">{props.error}</p>}
      <label>
        Lý do hủy
        <textarea
          value={props.reason}
          maxLength={500}
          onChange={(event) => props.onReasonChange(event.target.value)}
        />
      </label>
      <p className="hint">Lý do dài 10–500 ký tự.</p>
      <div className="user-actions">
        <button
          type="button"
          disabled={props.cancelling || !isValidCancelReason(props.reason)}
          onClick={props.onConfirm}
        >
          Xác nhận hủy
        </button>
        <button
          type="button"
          className="secondary"
          disabled={props.cancelling}
          onClick={props.onClose}
        >
          Đóng
        </button>
      </div>
    </>
  );
}
