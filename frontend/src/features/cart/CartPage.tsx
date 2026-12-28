// Tầng giao diện – trang (US-40 bước 3): /member/cart – Member xem giỏ, tăng/giảm/nhập số lượng, xóa dòng và xem tạm tính.
// Mọi số tiền, trạng thái dòng và tổng do server tính; trang chỉ hiển thị. Liên kết "Đặt hàng" theo canCheckout (US-41 S06).
import { useCallback, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { Icon } from '../../components/Icon';
import { formatVnd } from '../../utils/money';
import { useAuth } from '../auth/AuthProvider';
import { ShopImage } from '../shop/ShopParts';
import { cartApi, isOutcomeUnknown, type Cart, type CartCommand, type CartItem, type CartLineReason } from './cart.api';

// US-40-F02: mỗi dòng 1–999.
const MIN_QUANTITY = 1;
const MAX_QUANTITY = 999;

// US-40-TC08: sản phẩm không còn tồn tại thì server trả name null.
const MISSING_NAME = "Sản phẩm không còn tồn tại";

// US-40-TC05: chữ hiển thị cho lý do dòng bị chặn.
function reasonText(reason: CartLineReason, item: CartItem): string {
  if (reason === "PRODUCT_UNAVAILABLE") return "Sản phẩm ngừng bán";
  if (reason === "INVENTORY_UNAVAILABLE") return "Chưa có thông tin tồn kho";
  return `Chỉ còn ${item.availableQuantity ?? 0}`;
}

// US-40-TC08: tạm tính null thì nói rõ vì sao, không hiện số giả.
function subtotalText(cart: Cart): string {
  if (cart.subtotal !== null) return formatVnd(cart.subtotal);
  if (cart.totalsState === "OVER_LIMIT") return "Tổng tiền vượt mức cho phép";
  return "Chưa tính được tạm tính";
}

// Trang giỏ hàng: xem, đổi số lượng, bỏ sản phẩm rồi sang đặt hàng.
export function CartPage() {
  const auth = useAuth();
  const userId = auth.user?.id;
  const [cart, setCart] = useState<Cart | null>(null);
  // Lỗi khi tải giỏ (chưa có dữ liệu để hiện).
  const [loadError, setLoadError] = useState("");
  // Lỗi của lệnh ghi; failedCommand còn giữ khi chưa biết kết quả để "Thử lại" cùng key.
  const [alert, setAlert] = useState("");
  const [failedCommand, setFailedCommand] = useState<CartCommand | null>(null);
  // Đang gửi lệnh hoặc đang tải lại sau lệnh → khóa mọi nút (US-40-TC10: bấm đúp chỉ một request).
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // Số đang gõ trong ô số lượng của từng dòng (theo productId), chưa gửi.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Lỗi của riêng một dòng (nhập sai số, vượt tồn…), hiện ngay tại sản phẩm đó.
  const [lineError, setLineError] = useState<{
    productId: string;
    text: string;
  } | null>(null);
  // Đã chặn một lần bấm "Tiếp tục đặt hàng" để người mua kiểm tra lại số lượng.
  const [checkQuantity, setCheckQuantity] = useState(false);
  // Chỉ nhận kết quả của lần tải mới nhất (bỏ kết quả cũ về muộn).
  const loadNo = useRef(0);
  // Giỏ đang hiện trên màn hình, để lần tải sau so đơn giá. Dùng ref vì loadCart không đọc lại state mới nhất.
  const shownCart = useRef<Cart | null>(null);
  // productId của các dòng có đơn giá khác lần hiển thị trước (spec mục 3: giá thay khi refresh phải cập nhật rõ).
  const [priceChanged, setPriceChanged] = useState<string[]>([]);

  // Tải giỏ từ server. Lần đầu (chưa có giỏ) hiện "Đang tải"; tải lại sau lệnh thì giữ giỏ cũ trên màn hình.
  const loadCart = useCallback(async () => {
    const myNo = ++loadNo.current;
    setLoadError("");
    try {
      const result = await cartApi.get();
      if (myNo !== loadNo.current) return;
      // US-40-TC16: dòng vẫn còn trong giỏ nhưng đơn giá khác lần trước → đánh dấu để báo "Giá đã thay đổi".
      // Lần tải đầu (chưa có giỏ cũ) thì không báo.
      const previous = shownCart.current;
      const changed =
        previous === null
          ? []
          : result.items
              .filter((item) => {
                const old = previous.items.find(
                  (oldItem) => oldItem.productId === item.productId,
                );
                return old !== undefined && old.unitPrice !== item.unitPrice;
              })
              .map((item) => item.productId);
      shownCart.current = result;
      setPriceChanged(changed);
      setCart(result);
      setDrafts({});
    } catch (failure) {
      if (myNo !== loadNo.current) return;
      setLoadError(
        failure instanceof ApiError
          ? failure.message
          : "Không tải được giỏ hàng.",
      );
    }
  }, []);

  // US-40-TC16: đổi tài khoản thì bỏ giỏ, lỗi và lệnh đang giữ của tài khoản trước rồi tải giỏ mới.
  useEffect(() => {
    setCart(null);
    shownCart.current = null;
    setPriceChanged([]);
    setAlert("");
    setLineError(null);
    setFailedCommand(null);
    void loadCart();
    return () => {
      loadNo.current++;
    };
  }, [userId, loadCart]);

  // Gửi một lệnh ghi rồi tải lại giỏ. Không tự gửi lại khi lỗi (US-40-TC09).
  async function run(command: CartCommand) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setAlert("");
    setLineError(null);
    setCheckQuantity(false);
    try {
      await cartApi.send(command);
      setFailedCommand(null);
    } catch (failure) {
      const message =
        failure instanceof ApiError
          ? failure.message
          : "Không kết nối được máy chủ.";
      if (
        failure instanceof ApiError &&
        failure.code === "CART_VERSION_CONFLICT"
      ) {
        // US-40-TC09: giỏ đã đổi ở tab khác → báo và tải lại, KHÔNG gửi lại lệnh cũ.
        setAlert("Giỏ hàng đã thay đổi, vui lòng kiểm tra lại.");
        setFailedCommand(null);
      } else if (isOutcomeUnknown(failure)) {
        // US-40-TC10: chưa biết kết quả → giữ nguyên lệnh (cùng key, cùng body) cho nút "Thử lại".
        setAlert(message);
        setFailedCommand(command);
        busyRef.current = false;
        setBusy(false);
        return;
      } else {
        // Lỗi nghiệp vụ rõ ràng (ngừng bán, vượt tồn…): báo lý do của server tại sản phẩm đó rồi tải lại.
        setLineError({
          productId:
            command.kind === "ADD" ? command.body.productId : command.productId,
          text: message,
        });
        setFailedCommand(null);
      }
    }
    // Thành công hoặc lỗi rõ ràng: lấy lại giỏ để có version, giá, tồn và tổng mới nhất.
    await loadCart();
    busyRef.current = false;
    setBusy(false);
  }

  // Mỗi thao tác mới của người dùng có Idempotency-Key mới; chỉ "Thử lại" mới dùng lại key cũ.
  function setQuantity(item: CartItem, quantity: number) {
    if (!cart) return;
    void run({
      kind: "SET",
      key: crypto.randomUUID(),
      productId: item.productId,
      body: { version: cart.version, quantity },
    });
  }

  function remove(item: CartItem) {
    if (!cart) return;
    void run({
      kind: "REMOVE",
      key: crypto.randomUUID(),
      productId: item.productId,
      version: cart.version,
    });
  }

  // US-40-TC01, TC04: nhập số rồi Enter hoặc rời ô → PUT số tuyệt đối; sai định dạng thì báo, không gửi.
  function submitQuantity(item: CartItem) {
    const text = (drafts[item.productId] ?? String(item.quantity)).trim();
    const value = Number(text);
    if (!/^\d+$/.test(text) || value < MIN_QUANTITY || value > MAX_QUANTITY) {
      setLineError({
        productId: item.productId,
        text: `Số lượng từ ${MIN_QUANTITY} đến ${MAX_QUANTITY}. Muốn bỏ sản phẩm hãy bấm Xóa.`,
      });
      return;
    }
    setLineError(null);
    if (value !== item.quantity) setQuantity(item, value);
  }

  // Báo ngay lúc đang gõ, chỉ để người mua biết sớm; server vẫn kiểm tồn khi nhận số lượng.
  function isDraftOverStock(item: CartItem): boolean {
    const draft = drafts[item.productId];
    return (
      draft !== undefined &&
      item.availableQuantity !== null &&
      Number(draft) > item.availableQuantity
    );
  }

  function onQuantityKey(
    event: KeyboardEvent<HTMLInputElement>,
    item: CartItem,
  ) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    submitQuantity(item);
  }

  // Gắn ở cả dòng sản phẩm: chuyển sang nút Tăng/Giảm/Xóa của dòng này thì để nút đó xử lý, rời khỏi dòng mới gửi số đang gõ.
  function onLineBlur(event: FocusEvent<HTMLLIElement>, item: CartItem) {
    if (drafts[item.productId] === undefined) return;
    if (event.currentTarget.contains(event.relatedTarget)) return;
    submitQuantity(item);
  }

  // Không sang trang đặt hàng khi số lượng đang gõ chưa được server nhận, hoặc vừa bị từ chối mà người mua chưa xem lại.
  function onCheckoutClick(event: MouseEvent<HTMLAnchorElement>) {
    const unsent = cart?.items.find((item) => {
      const draft = drafts[item.productId];
      return draft !== undefined && draft.trim() !== String(item.quantity);
    });
    const mustCheck =
      busyRef.current ||
      unsent !== undefined ||
      (lineError !== null && !checkQuantity);
    if (!mustCheck) return;
    event.preventDefault();
    if (unsent && !busyRef.current) submitQuantity(unsent);
    setCheckQuantity(true);
  }

  // ---------- Hiển thị ----------

  if (!cart) {
    return (
      <section className="auth-card jk-cart-page">
        <h1 className="sr-only">Giỏ hàng</h1>
        {loadError ? (
          // US-40-TC16: lỗi mạng/503 có nút thử lại, không hiện giỏ giả.
          <div className="form-error" role="alert">
            <p>{loadError}</p>
            <button type="button" onClick={() => void loadCart()}>
              <Icon name="retry" label="Thử lại" />
            </button>
          </div>
        ) : (
          <p>Đang tải giỏ hàng...</p>
        )}
      </section>
    );
  }

  // US-40-F01, US-40-TC03: chưa liên kết hồ sơ → chỉ báo, không có danh sách hay nút sửa.
  if (!cart.memberLinked) {
    return (
      <section className="auth-card jk-cart-page">
        <h1 className="sr-only">Giỏ hàng</h1>
        <p>
          Tài khoản của bạn chưa được liên kết hồ sơ hội viên. Vui lòng liên hệ
          quầy lễ tân để liên kết trước khi dùng giỏ hàng.
        </p>
      </section>
    );
  }

  return (
    <section className="auth-card jk-cart-page">
      <h1 className="sr-only">Giỏ hàng</h1>

      {alert && (
        <div className="form-error" role="alert">
          <p>{alert}</p>
          {failedCommand && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(failedCommand)}
            >
              <Icon name="retry" label="Thử lại" />
            </button>
          )}
        </div>
      )}
      {/* Sản phẩm bị lỗi không còn trong giỏ sau khi tải lại thì báo lỗi ở đầu trang. */}
      {lineError &&
        !cart.items.some((item) => item.productId === lineError.productId) && (
          <p className="form-error" role="alert">
            {lineError.text}
          </p>
        )}
      {/* Tải lại sau thao tác bị lỗi: giữ giỏ đang hiện và báo để người dùng tải lại trang. */}
      {loadError && (
        <p className="form-error">Chưa tải lại được giỏ hàng: {loadError}</p>
      )}

      {/* US-40-TC16: giỏ trống, tạm tính 0, không có nút thanh toán. */}
      <div className="jk-work-columns jk-cart-columns">
        <div className="jk-cart-items">
          <h2 className="sr-only">Sản phẩm trong giỏ</h2>
          <div className="jk-cart-labels" aria-hidden="true">
            <span>Sản phẩm</span>
            <span>Số lượng</span>
            <span>Tạm tính</span>
          </div>
          {cart.items.length === 0 ? (
            <p>Giỏ hàng trống</p>
          ) : (
            <ul aria-label="Dòng giỏ hàng" className="cart-lines">
              {cart.items.map((item) => {
                const name = item.name ?? MISSING_NAME;
                return (
                  <li
                    key={item.productId}
                    className="cart-line"
                    onBlur={(event) => onLineBlur(event, item)}
                  >
                    {/* Ảnh sản phẩm: dùng lại ShopImage của Cửa hàng (không có ảnh hoặc ảnh lỗi thì hiện "Không có ảnh"). */}
                    <div className="cart-line-image">
                      <ShopImage
                        url={item.imageUrl ?? undefined}
                        name={name}
                        size={96}
                      />
                    </div>
                    <div className="cart-line-info">
                      <p className="cart-line-name">
                        <strong>{name}</strong>
                      </p>
                      <p className="cart-line-meta">
                        Đơn giá:{" "}
                        {item.unitPrice !== null
                          ? formatVnd(item.unitPrice)
                          : "Chưa có giá"}
                      </p>
                      {/* Tồn hiện tại chỉ để chủ giỏ biết mà sửa số lượng; giỏ không giữ hàng. */}
                      {item.lineState === "OK" &&
                        item.availableQuantity !== null && (
                          <p className="cart-line-meta">
                            Còn {item.availableQuantity} sản phẩm
                          </p>
                        )}
                      {/* US-40-TC05: dòng bị chặn vẫn giữ trong giỏ và nói rõ lý do. */}
                      {item.reasons.map((reason) => (
                        <p key={reason} className="form-error">
                          {reasonText(reason, item)}
                        </p>
                      ))}
                      {/* US-40-TC16: báo rõ giá mới, không giữ hay tự chốt giá cũ. */}
                      {priceChanged.includes(item.productId) && (
                        <p role="status">
                          Giá đã thay đổi, đơn giá trên là giá hiện tại.
                        </p>
                      )}
                      <button
                        type="button"
                        className="secondary cart-remove"
                        aria-label={`Xóa ${name}`}
                        disabled={busy}
                        onClick={() => remove(item)}
                      >
                        Xóa
                      </button>
                    </div>
                    <div className="cart-qty">
                      {/* US-40-TC04, TC06: giảm khóa khi còn 1 (bỏ thì bấm Xóa); dòng bị chặn vẫn giảm được để dọn giỏ. */}
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`Giảm ${name}`}
                        disabled={busy || item.quantity <= MIN_QUANTITY}
                        onClick={() => setQuantity(item, item.quantity - 1)}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        aria-label={`Số lượng ${name}`}
                        min={MIN_QUANTITY}
                        max={MAX_QUANTITY}
                        step={1}
                        disabled={busy}
                        value={drafts[item.productId] ?? String(item.quantity)}
                        onChange={(event) =>
                          setDrafts((current) => ({
                            ...current,
                            [item.productId]: event.target.value,
                          }))
                        }
                        onKeyDown={(event) => onQuantityKey(event, item)}
                      />
                      {/* US-40-TC05: dòng bị chặn không được tăng; đủ 999 cũng khóa. */}
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`Tăng ${name}`}
                        disabled={
                          busy ||
                          item.lineState === "BLOCKED" ||
                          item.quantity >= MAX_QUANTITY
                        }
                        onClick={() => setQuantity(item, item.quantity + 1)}
                      >
                        +
                      </button>
                    </div>
                    <div className="cart-line-total">
                      <p>
                        <strong>
                          {item.lineTotal !== null
                            ? formatVnd(item.lineTotal)
                            : "Chưa tính được"}
                        </strong>
                      </p>
                    </div>
                    {/* Lỗi của dòng này nằm trọn một hàng bên dưới cho dễ đọc. */}
                    {lineError?.productId === item.productId && (
                      <p className="form-error cart-line-error" role="alert">
                        {lineError.text}
                      </p>
                    )}
                    {isDraftOverStock(item) &&
                      lineError?.productId !== item.productId && (
                        <p className="form-error cart-line-error" role="alert">
                          Bạn nhập quá số hàng còn lại, chỉ còn{" "}
                          {item.availableQuantity} sản phẩm.
                        </p>
                      )}
                  </li>
                );
              })}
            </ul>
          )}
          <Link className="jk-cart-continue" to="/member#home-shop">
            Tiếp tục mua sắm ↗
          </Link>
        </div>

        {/* Khối tổng cuối giỏ: tạm tính bên trái, nút đặt hàng bên phải. */}
        <div className="cart-summary jk-glass-panel">
          <h2>Tóm tắt đơn hàng</h2>
          <dl className="jk-cart-totals">
            <div>
              <dt>Tạm tính</dt>
              <dd>{subtotalText(cart)}</dd>
            </div>
            <div>
              <dt>Hình thức nhận</dt>
              <dd>Nhận tại quầy</dd>
            </div>
            <div>
              <dt>Tổng tiền</dt>
              <dd>{subtotalText(cart)}</dd>
            </div>
          </dl>
          {/* US-41-TC18: chỉ có liên kết "Đặt hàng" khi server trả canCheckout true; giá và tồn vẫn được kiểm lại khi đặt. */}
          {cart.canCheckout && (
            <Link
              className="button-link jk-work-primary"
              to="/member/checkout"
              onClick={onCheckoutClick}
            >
              Tiếp tục đặt hàng
            </Link>
          )}
          {checkQuantity && !busy && (
            <p role="status">
              Hãy kiểm tra lại số lượng trong giỏ rồi bấm "Tiếp tục đặt hàng"
              lần nữa.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
