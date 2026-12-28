// Tầng giao diện – trang (US-41 bước 4): /member/checkout – Member xem giá và quầy nhận, nhập người nhận/cách trả, xác nhận đặt hàng một lần.
// Giá, tổng và trạng thái do server quyết định; trang chỉ hiển thị. Không có nút "tôi đã trả" (US-41-F04).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { Icon } from '../../components/Icon';
import { formatVnd } from '../../utils/money';
import { isValidPhone, localPhone } from '../../utils/phone';
import { useAuth } from '../auth/AuthProvider';
import { announceCartQuantity, cartApi, isOutcomeUnknown, type Cart } from '../cart/cart.api';
import { myOrdersApi } from '../orders/my-orders.api';
import { toPreferredMethod, useVnpayRedirect, VnpayRedirectStatus, type PaymentChoice } from '../payments/useVnpayRedirect';
import { checkoutApi, type CreatedOrder, type CreateOrderCommand, type OrderPreview } from './checkout.api';

// US-41-F01: tên người nhận sau trim từ 2 đến 120 ký tự.
const NAME_MIN = 2;
const NAME_MAX = 120;

// US-41-TC18: giá/giỏ đổi → tải lại và yêu cầu xác nhận giá mới.
const CHANGED_CODES = ["QUOTE_STALE", "QUOTE_EXPIRED", "CART_VERSION_CONFLICT"];

// Hạn giữ hàng hiển thị theo giờ Việt Nam, dạng dd/mm/yyyy, HH:mm.
function vietnamTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

// US-41-F04: trạng thái đơn và trạng thái tiền là hai thứ riêng.
function orderStatusText(status: string): string {
  if (status === "PENDING") return "Chờ xác nhận";
  if (status === "CONFIRMED") return "Đã xác nhận";
  return status;
}
function paymentStatusText(status: string): string {
  return status === "SETTLED" ? "Đã thanh toán" : "Chưa thanh toán";
}

// Kiểm tra sơ bộ từng ô, trả về câu lỗi hoặc chuỗi rỗng. Server vẫn kiểm lại theo EN01-D01 (US-41-F01).
function checkName(value: string): string {
  const length = value.trim().length;
  return length < NAME_MIN || length > NAME_MAX
    ? `Tên người nhận từ ${NAME_MIN} đến ${NAME_MAX} ký tự`
    : "";
}
function checkPhone(value: string): string {
  if (!value.trim()) return "Vui lòng nhập số điện thoại người nhận";
  return isValidPhone(value.trim())
    ? ""
    : "Số điện thoại người nhận không hợp lệ";
}

// Trang đặt hàng: xem giá do server tính, chọn cách trả rồi xác nhận.
export function CheckoutPage() {
  const { user } = useAuth();
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [empty, setEmpty] = useState(false);
  // Lỗi khi tải giỏ/xem giá (chưa có giá để hiện).
  const [loadError, setLoadError] = useState("");

  // Thông tin người nhận: điền sẵn theo tài khoản, hội viên sửa được; giữ nguyên khi tải lại giá (US-41-TC18).
  const [recipientName, setRecipientName] = useState(user?.fullName ?? "");
  const [recipientPhone, setRecipientPhone] = useState(
    user ? localPhone(user.phone) : "",
  );
  const [method, setMethod] = useState<PaymentChoice>("CASH");
  // US-68 D27: chọn VNPAY thì tạo đơn xong tự mở cổng VNPAY.
  const vnpay = useVnpayRedirect();
  const [nameError, setNameError] = useState("");
  const [phoneError, setPhoneError] = useState("");

  // Đang có lỗi mà gõ lại thì kiểm tra ngay, để lỗi mất đi khi đã đúng.
  function changeName(value: string) {
    setRecipientName(value);
    if (nameError) setNameError(checkName(value));
  }
  function changePhone(value: string) {
    setRecipientPhone(value);
    if (phoneError) setPhoneError(checkPhone(value));
  }

  // Lỗi của lệnh tạo đơn; failedCommand còn giữ khi chưa biết kết quả để "Thử lại" cùng key.
  const [alert, setAlert] = useState("");
  const [failedCommand, setFailedCommand] = useState<CreateOrderCommand | null>(
    null,
  );
  // Đang gửi lệnh → khóa nút (US-41-TC18: bấm đúp chỉ một POST).
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [created, setCreated] = useState<CreatedOrder | null>(null);

  // Lấy giỏ hiện tại rồi xem giá theo đúng version giỏ đó. Không tự gửi lệnh tạo đơn.
  const load = useCallback(async () => {
    setLoadError("");
    try {
      const currentCart = await cartApi.get();
      setCart(currentCart);
      if (!currentCart.memberLinked || currentCart.items.length === 0) {
        setEmpty(currentCart.items.length === 0);
        return;
      }
      const result = await checkoutApi.preview(currentCart.version);
      setEmpty(false);
      setPreview(result);
    } catch (failure) {
      // US-41-TC18: server báo giỏ trống → không hiện form.
      if (failure instanceof ApiError && failure.code === "CART_EMPTY") {
        setEmpty(true);
        setPreview(null);
        return;
      }
      // US-41-TC18: không lấy được giá mới thì bỏ giá và quote cũ, chỉ hiện lỗi + "Thử lại"; không cho xác nhận theo giá cũ.
      setPreview(null);
      setLoadError(
        failure instanceof ApiError
          ? failure.message
          : "Không tải được giá đơn hàng.",
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Gửi lệnh tạo đơn. Không tự gửi lại khi lỗi.
  async function send(command: CreateOrderCommand) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setAlert("");
    try {
      const result = await checkoutApi.create(command);
      setFailedCommand(null);
      setCreated(result);
      // Server đã làm trống giỏ khi tạo đơn, nên biểu tượng giỏ cũng về 0.
      announceCartQuantity(0);
      // US-68 D27: đơn tạo với ý định VNPAY → đọc hướng dẫn thanh toán của đơn rồi mở VNPAY.
      if (method === "VNPAY")
        await vnpay.payFromInstructions(
          () => myOrdersApi.paymentInstructions(result.id),
          result.transactionId,
        );
    } catch (failure) {
      if (isOutcomeUnknown(failure)) {
        // Lỗi mạng/503: chưa biết đơn đã tạo chưa → giữ đúng lệnh (cùng key, cùng body) cho nút "Thử lại".
        setFailedCommand(command);
        setAlert(
          'Chưa rõ đơn đã được tạo hay chưa. Bấm "Thử lại" để kiểm tra, hệ thống không tạo đơn thứ hai.',
        );
      } else {
        // Lỗi rõ ràng: bỏ lệnh cũ; tải lại giỏ + giá trước rồi mới báo, lần xác nhận sau là ý định mới với key mới.
        setFailedCommand(null);
        await load();
        // Server chỉ rõ ô sai thì báo ngay dưới ô đó, không hiện câu chung "Dữ liệu không hợp lệ".
        const details =
          failure instanceof ApiError ? (failure.details ?? []) : [];
        const nameDetail = details.find(
          (detail) =>
            detail.field === "recipientName" || detail.field === "fullName",
        );
        const phoneDetail = details.find(
          (detail) =>
            detail.field === "recipientPhone" || detail.field === "phone",
        );
        if (nameDetail) setNameError(nameDetail.message);
        if (phoneDetail) setPhoneError(phoneDetail.message);
        const code = failure instanceof ApiError ? (failure.code ?? "") : "";
        if (!nameDetail && !phoneDetail)
          setAlert(
            CHANGED_CODES.includes(code)
              ? "Giá hoặc giỏ hàng đã thay đổi. Vui lòng xem lại giá mới rồi xác nhận lại."
              : (failure as ApiError).message,
          );
      }
    }
    busyRef.current = false;
    setBusy(false);
  }

  // US-41-TC18: mỗi lần bấm "Xác nhận đặt hàng" là một ý định mới → Idempotency-Key mới.
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!cart || !preview || busyRef.current) return;
    // Kiểm tra TẤT CẢ các ô rồi mới dừng, để người dùng thấy hết lỗi trong một lần bấm.
    const nameMessage = checkName(recipientName);
    const phoneMessage = checkPhone(recipientPhone);
    setNameError(nameMessage);
    setPhoneError(phoneMessage);
    if (nameMessage || phoneMessage) return;
    void send({
      key: crypto.randomUUID(),
      body: {
        cartVersion: cart.version,
        quoteToken: preview.quoteToken,
        recipientName: recipientName.trim(),
        recipientPhone: recipientPhone.trim(),
        preferredPaymentMethod: toPreferredMethod(method),
      },
    });
  }

  // ---------- Hiển thị ----------

  // Tạo đơn xong: hiện mã đơn, trạng thái đơn và trạng thái tiền riêng. Chưa bàn giao (US-44).
  if (created) {
    return (
      <section className="auth-card jk-checkout-page">
        <div className="jk-screen-bar">
          <h1>Đặt hàng</h1>
        </div>
        <div className="jk-glass-panel jk-checkout-result">
          <p role="status">
            <strong>Đã tạo đơn {created.code}</strong>
          </p>
          <p>Trạng thái đơn: {orderStatusText(created.status)}</p>
          <p>Thanh toán: {paymentStatusText(created.transactionStatus)}</p>
          <p>Tổng cộng: {formatVnd(created.total)}</p>
          <p>
            Giữ hàng tại quầy đến {vietnamTime(created.reservationExpiresAt)}{" "}
            (giờ Việt Nam).
          </p>
          {/* US-68 D27 (TC04, TC05): đang chuyển sang VNPAY, VNPAY không khả dụng, hoặc lỗi + "Thử lại" cùng key. */}
          <VnpayRedirectStatus vnpay={vnpay} />
          <div className="jk-checkout-actions">
            <Link to="/member/orders" className="jk-work-primary">
              Xem đơn hàng của tôi
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (cart && !cart.memberLinked) {
    return (
      <section className="auth-card jk-checkout-page">
        <div className="jk-screen-bar">
          <h1>Đặt hàng</h1>
        </div>
        <div className="jk-glass-panel">
          <p>
            Tài khoản của bạn chưa được liên kết hồ sơ hội viên. Vui lòng liên
            hệ quầy lễ tân để liên kết trước khi đặt hàng.
          </p>
        </div>
      </section>
    );
  }

  if (empty) {
    return (
      <section className="auth-card jk-checkout-page">
        <div className="jk-screen-bar">
          <h1>Đặt hàng</h1>
        </div>
        <div className="jk-glass-panel">
          <p>Giỏ hàng trống</p>
          <Link to="/member/cart" className="jk-cart-continue">
            Quay lại giỏ hàng
          </Link>
        </div>
      </section>
    );
  }

  if (!preview) {
    return (
      <section className="auth-card jk-checkout-page">
        <div className="jk-screen-bar">
          <h1>Đặt hàng</h1>
        </div>
        <div className="jk-glass-panel">
          {loadError ? (
            <div className="form-error" role="alert">
              <p>{loadError}</p>
              <button type="button" onClick={() => void load()}>
                <Icon name="retry" label="Thử lại" />
              </button>
            </div>
          ) : (
            <p>Đang tải giá đơn hàng...</p>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="auth-card jk-checkout-page">
      <div className="jk-screen-bar">
        <h1>Đặt hàng</h1>
        <Link to="/member/cart" className="jk-cart-continue">
          Sửa giỏ hàng
        </Link>
      </div>

      {alert && (
        <div className="form-error" role="alert">
          <p>{alert}</p>
          {failedCommand && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void send(failedCommand)}
            >
              <Icon name="retry" label="Thử lại" />
            </button>
          )}
        </div>
      )}

      <div className="jk-work-columns jk-cart-columns">
        <div className="jk-glass-panel">
          <h2>Thông tin nhận tại quầy</h2>
          <form onSubmit={submit} noValidate>
            <label>
              Tên người nhận
              <input
                value={recipientName}
                onChange={(event) => changeName(event.target.value)}
                autoComplete="name"
                onBlur={() => setNameError(checkName(recipientName))}
                aria-invalid={Boolean(nameError)}
                aria-describedby={nameError ? "checkout-name-error" : undefined}
              />
            </label>
            {nameError && (
              <p id="checkout-name-error" className="form-error">
                {nameError}
              </p>
            )}
            <label>
              Số điện thoại người nhận
              <input
                value={recipientPhone}
                onChange={(event) => changePhone(event.target.value)}
                autoComplete="tel"
                inputMode="tel"
                onBlur={() => setPhoneError(checkPhone(recipientPhone))}
                aria-invalid={Boolean(phoneError)}
                aria-describedby={
                  phoneError ? "checkout-phone-error" : undefined
                }
              />
            </label>
            {phoneError && (
              <p id="checkout-phone-error" className="form-error">
                {phoneError}
              </p>
            )}

            <fieldset className="jk-payment-methods">
              <legend>Cách thanh toán dự kiến</legend>
              <label>
                <input
                  type="radio"
                  name="method"
                  checked={method === "CASH"}
                  onChange={() => setMethod("CASH")}
                />{" "}
                Tiền mặt tại quầy
              </label>
              <label>
                <input
                  type="radio"
                  name="method"
                  checked={method === "TRANSFER"}
                  onChange={() => setMethod("TRANSFER")}
                />{" "}
                Chuyển khoản ngân hàng
              </label>
              {/* US-68 D27: lựa chọn thứ ba, gửi lên vẫn là TRANSFER rồi tự mở VNPAY sau khi tạo đơn. */}
              <label>
                <input
                  type="radio"
                  name="method"
                  checked={method === "VNPAY"}
                  onChange={() => setMethod("VNPAY")}
                />{" "}
                Chuyển khoản qua VNPAY
              </label>
            </fieldset>
            {/* US-41-F04: chuyển khoản ngân hàng chỉ là ý định; nhân viên xác minh mới ghi nhận đã trả. */}
            {method === "TRANSFER" && (
              <p>
                Đơn chuyển khoản phải chờ nhân viên xác minh khoản tiền trước
                khi ghi nhận thanh toán.
              </p>
            )}

            <button type="submit" className="jk-work-primary" disabled={busy}>
              Xác nhận đặt hàng
            </button>
          </form>
        </div>

        <aside
          className="jk-glass-panel cart-summary"
          aria-label="Tóm tắt đơn hàng"
        >
          <h2>Tóm tắt đơn hàng</h2>
          <ul aria-label="Dòng đơn hàng" className="cart-lines">
            {preview.items.map((item) => (
              <li key={item.productId}>
                <p>
                  <strong>{item.name}</strong>
                </p>
                <p>
                  Số lượng: {item.quantity} × {formatVnd(item.unitPrice)}
                </p>
                <p>Thành tiền: {formatVnd(item.lineTotal)}</p>
              </li>
            ))}
          </ul>
          <p className="jk-checkout-total">
            <strong>Tổng cộng: {formatVnd(preview.total)}</strong>
          </p>
          <p>Nhận tại: {preview.pickupLocation}</p>
        </aside>
      </div>
    </section>
  );
}
