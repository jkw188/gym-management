// Tầng giao diện – trang: bán hàng tại quầy.
import { useEffect, useRef, useState } from 'react';
import { useViewportList } from '../../components/useViewportList';
import { Icon } from '../../components/Icon';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { apiClient, ApiError } from '../../api/client';
import { membersApi, type MemberListItem, type MemberPage } from '../members/members.api';
import { OrderCancellation } from '../orders/OrderCancellation';
import { OrderFulfillment } from '../orders/OrderFulfillment';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';
import { ordersApi, orderDate, orderMoney, type OrderDetail } from '../orders/orders.api';
import { InvoiceDetails } from '../payments/InvoiceDetails';
import { PaymentReviewForm } from '../payments/PaymentReviewForm';
import { paymentsApi } from '../payments/payments.api';
import { posApi, type PosCreated, type PosInput, type PosProduct, type PosQuote } from './pos.api';
import { localPhone } from '../../utils/phone';

type Recovery = { key: string } | { orderId: string };
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Không thể kết nối máy chủ";
const methodLabels: Record<"CASH" | "TRANSFER", string> = {
  CASH: "Tiền mặt",
  TRANSFER: "Chuyển khoản",
};

// Đọc lại đơn đang làm dở hoặc chưa rõ kết quả đã lưu trong trình duyệt.
function recover(storageKey: string): Recovery | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null",
    ) as Recovery | null;
    if (
      value &&
      (("orderId" in value && /^[a-f\d]{24}$/i.test(value.orderId)) ||
        ("key" in value &&
          /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(
            value.key,
          )))
    )
      return value;
  } catch {
    /* Keep the screen usable when storage is unavailable. */
  }
  return null;
}

// Ô gõ số lượng. Chữ đang gõ giữ riêng để được xóa trống tạm; chỉ số từ 1 tới số hàng còn mới ghi vào giỏ.
function QuantityInput({
  name,
  value,
  max,
  onChange,
}: {
  name: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [capped, setCapped] = useState(false);
  useEffect(() => {
    setText(String(value));
  }, [value]);
  function type(next: string) {
    if (!/^\d*$/.test(next)) return;
    const wanted = Number(next);
    setCapped(wanted > max);
    const quantity = Math.min(wanted, max);
    setText(next === "" ? "" : String(quantity));
    if (quantity >= 1) onChange(quantity);
  }
  return (
    <>
      <input
        className="gm-pos-qty-input"
        inputMode="numeric"
        aria-label={`Số lượng ${name}`}
        value={text}
        onChange={(event) => type(event.target.value)}
        onBlur={() => setText(String(value))}
      />
      {/* Rời ô rồi vẫn giữ câu báo để nhân viên biết vì sao số bị giảm; đổi sang số khác thì câu này ẩn đi. */}
      {capped && value === max && (
        <small role="status" className="gm-pos-qty-note">
          Chỉ còn {max}
        </small>
      )}
    </>
  );
}

// Trang bán tại quầy: chọn hàng, chọn khách, tính tiền, tạo đơn, thu tiền và bàn giao.
export function PosPage() {
  const storageKey = `pos:${apiClient.getSnapshot().user?.id ?? "session"}`;
  const [recovery, setRecovery] = useState(() => recover(storageKey));
  const [order, setOrder] = useState<OrderDetail | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false),
    [denied, setDenied] = useState(false);
  const [q, setQ] = useState(""),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(1),
    [reload, setReload] = useState(0);
  const { listRef, limit, ready } = useViewportList(() => setPage(1), {
    rowHeight: 62,
    headerHeight: 0,
    section: true,
  });
  const [products, setProducts] =
      useState<Awaited<ReturnType<typeof posApi.products>>>(),
    [loading, setLoading] = useState(true);
  const [lines, setLines] = useState<
    { product: PosProduct; quantity: number }[]
  >([]);
  const [deskTab, setDeskTab] = useState<"buyer" | "products" | "cart">(
    "buyer",
  );
  const [buyerType, setBuyerType] = useState("ANONYMOUS"),
    [buyerName, setBuyerName] = useState(""),
    [phone, setPhone] = useState("");
  const [memberQuery, setMemberQuery] = useState(""),
    [member, setMember] = useState<MemberListItem | null>(null);
  const [memberSearch, setMemberSearch] = useState<{
    q: string;
    page: number;
  }>();
  const [members, setMembers] = useState<MemberPage<MemberListItem>>(),
    [memberLoading, setMemberLoading] = useState(false);
  const memberViewport = useViewportList(
    () =>
      setMemberSearch((current) =>
        current && current.page !== 1 ? { ...current, page: 1 } : current,
      ),
    { rowHeight: 46, headerHeight: 0, section: true },
  );
  const [method, setMethod] = useState<"CASH" | "TRANSFER">("CASH"),
    [quote, setQuote] = useState<PosQuote | null>(null);
  const [paymentLocked, setPaymentLocked] = useState(false),
    [fulfillLocked, setFulfillLocked] = useState(false),
    [cancelLocked, setCancelLocked] = useState(false);
  const [payment, setPayment] = useState<Awaited<
    ReturnType<typeof paymentsApi.detail>
  > | null>(null);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const busy = useRef(false),
    command = useRef<(PosInput & { quoteToken: string }) | null>(null);
  const locked =
    pending ||
    Boolean(recovery && "key" in recovery) ||
    paymentLocked ||
    fulfillLocked ||
    cancelLocked;
  const expired = Boolean(
    order &&
    (order.expired ||
      Date.parse(order.asOf) + elapsed >=
        Date.parse(order.reservationExpiresAt)),
  );
  const quantitiesValid = lines.every(
    ({ product, quantity }) =>
      Number.isInteger(quantity) &&
      quantity >= 1 &&
      quantity <= Math.min(999, product.available),
  );
  const estimatedTotal =
    quantitiesValid && lines.every(({ product }) => /^\d+$/.test(product.price))
      ? lines
          .reduce(
            (sum, { product, quantity }) =>
              sum + BigInt(product.price) * BigInt(quantity),
            0n,
          )
          .toString()
      : null;
  const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  const step = order ? 3 : quote ? 2 : 1;

  useEffect(() => {
    setElapsed(0);
    const start = Date.now(),
      timer = setInterval(() => setElapsed(Date.now() - start), 1000);
    return () => clearInterval(timer);
  }, [order]);

  function keep(value: Recovery | null) {
    setRecovery(value);
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {
      setNotice(
        "Không lưu được khóa trên trình duyệt. Giữ trang mở để tra cứu cùng yêu cầu.",
      );
    }
  }
  function report(cause: unknown) {
    setError(message(cause));
    if (cause instanceof ApiError && [401, 403].includes(cause.status ?? 0))
      setDenied(true);
  }
  async function loadOrder(id: string) {
    const row = await ordersApi.detail(id);
    setOrder(row);
    setPayment(null);
    if (
      row.transactionStatus === "PENDING" &&
      !row.expired &&
      row.status === "CONFIRMED"
    )
      setPayment(await paymentsApi.detail(row.transactionId));
  }
  useEffect(() => {
    if (recovery && "orderId" in recovery)
      void loadOrder(recovery.orderId).catch(report);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    posApi
      .products(search, page, controller.signal, limit)
      .then((value) => {
        if (!controller.signal.aborted) setProducts(value);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setProducts(undefined);
          report(cause);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [search, page, reload, ready, limit]);
  useEffect(() => {
    if (
      !memberSearch ||
      !memberViewport.ready ||
      buyerType !== "MEMBER" ||
      recovery ||
      order
    )
      return;
    const controller = new AbortController();
    setMemberLoading(true);
    setMembers(undefined);
    setError("");
    membersApi
      .list(
        { ...memberSearch, limit: memberViewport.limit ?? 20 },
        controller.signal,
      )
      .then((value) => {
        if (!controller.signal.aborted) setMembers(value);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) report(cause);
      })
      .finally(() => {
        if (!controller.signal.aborted) setMemberLoading(false);
      });
    return () => controller.abort();
  }, [
    memberSearch,
    memberViewport.ready,
    memberViewport.limit,
    buyerType,
    recovery,
    order,
  ]);

  const input: PosInput = {
    ...(buyerType === "MEMBER"
      ? { memberId: member?.id }
      : {
          ...(buyerName.trim() ? { buyerName: buyerName.trim() } : {}),
          ...(phone.trim() ? { recipientPhone: phone.trim() } : {}),
        }),
    preferredPaymentMethod: method,
    items: lines.map((line) => ({
      productId: line.product.id,
      quantity: line.quantity,
    })),
  };

  async function preview() {
    if (busy.current || locked || denied) return;
    busy.current = true;
    setPending(true);
    setError("");
    setQuote(null);
    try {
      setQuote(await posApi.preview(input));
    } catch (cause) {
      report(cause);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function complete(result: PosCreated) {
    if (result.channel !== "POS" || !result.id)
      throw new ApiError("Kết quả không khớp đơn POS; giữ khóa để đối soát");
    keep({ orderId: result.id });
    command.current = null;
    setQuote(null);
    setLines([]);
    setNotice(
      "Đã lập đơn tại quầy. Xác nhận thu tiền và bàn giao hàng bên dưới.",
    );
    try {
      await loadOrder(result.id);
    } catch (cause) {
      report(cause);
    }
  }
  async function send(key: string) {
    if (busy.current || !command.current || denied) return;
    busy.current = true;
    setPending(true);
    setError("");
    keep({ key });
    try {
      await complete(await posApi.create(command.current, key));
    } catch (cause) {
      report(cause);
      const unresolved =
        !(cause instanceof ApiError) ||
        !cause.status ||
        cause.status >= 500 ||
        [401, 403].includes(cause.status) ||
        cause.code === "IDEMPOTENCY_CONFLICT";
      if (!unresolved) {
        keep(null);
        command.current = null;
        setQuote(null);
        setReload((value) => value + 1);
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function lookup() {
    if (busy.current || !recovery || !("key" in recovery)) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await complete((await posApi.lookup(recovery.key)).responseBody);
    } catch (cause) {
      report(cause);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function addProduct(product: PosProduct) {
    setQuote(null);
    setLines((current) =>
      current.some((line) => line.product.id === product.id)
        ? current.map((line) =>
            line.product.id === product.id
              ? {
                  product,
                  quantity: Math.min(
                    Math.min(999, product.available),
                    line.quantity + 1,
                  ),
                }
              : line,
          )
        : [...current, { product, quantity: 1 }],
    );
  }
  function updateQty(productId: string, nextQty: number) {
    setQuote(null);
    if (nextQty <= 0)
      setLines((current) =>
        current.filter((item) => item.product.id !== productId),
      );
    else
      setLines((current) =>
        current.map((item) =>
          item.product.id === productId ? { ...item, quantity: nextQty } : item,
        ),
      );
  }

  return (
    <section className="gm-pos">
      <h2>Bán sản phẩm tại quầy</h2>
      <ol className="gm-pos-steps" aria-label="Tiến độ lập đơn">
        <li
          className={step > 1 ? "is-done" : undefined}
          aria-current={step === 1 ? "step" : undefined}
        >
          Khách và hàng
        </li>
        <li
          className={step > 2 ? "is-done" : undefined}
          aria-current={step === 2 ? "step" : undefined}
        >
          Báo giá và lập đơn
        </li>
        <li aria-current={step === 3 ? "step" : undefined}>Thu và bàn giao</li>
      </ol>
      {error && (
        <p role="alert" className="gm-form-alert" style={{ marginBottom: 12 }}>
          {error}
        </p>
      )}
      {/* Đơn đã hủy thì câu "Đã lập đơn… thu tiền và bàn giao" không còn đúng nên ẩn; phần hủy đơn có câu báo riêng. */}
      {notice && order?.status !== "CANCELLED" && (
        <p role="status" className="gm-form-note">
          {notice}
        </p>
      )}
      {pending && (
        <p role="status" className="sr-only">
          Đang xử lý…
        </p>
      )}

      {recovery && "key" in recovery ? (
        <section className="gm-panel gm-pos-card">
          <p>
            Chưa xác định kết quả lập POS. Khóa: <strong>{recovery.key}</strong>
            . Tra cứu chưa thấy không chứng minh thất bại; giữ nguyên ý định,
            không tạo đơn mới.
          </p>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => void lookup()}
            >
              Tra cứu kết quả lập POS
            </button>
            {command.current && (
              <button
                type="button"
                className="gm-primary"
                disabled={pending || denied}
                onClick={() => void send(recovery.key)}
              >
                Gửi lại cùng yêu cầu
              </button>
            )}
          </div>
        </section>
      ) : order ? (
        <div className="gm-pos-columns">
          <section
            className="gm-panel gm-pos-card"
            aria-label="Đơn POS hiện tại"
          >
            <div className="gm-pos-card-head">
              <div>
                <h3>Đơn {order.code}</h3>
                <small>
                  {order.recipient.name}
                  {order.recipient.phone
                    ? ` · ${localPhone(order.recipient.phone)}`
                    : ""}{" "}
                  · {order.pickupLocation}
                </small>
              </div>
              <button
                type="button"
                className="secondary"
                title="Tải lại đơn POS"
                disabled={locked}
                onClick={() => void loadOrder(order.id).catch(report)}
              >
                <Icon name="retry" label="Tải lại đơn POS" />
              </button>
            </div>
            <div className="gm-pos-summary-line">
              <span>Đơn hàng</span>
              <StatusChip
                tone={
                  order.status === "COMPLETED"
                    ? "good"
                    : order.status === "CANCELLED"
                      ? "bad"
                      : "info"
                }
              >
                {order.status === "COMPLETED"
                  ? "Đã bàn giao"
                  : order.status === "CANCELLED"
                    ? "Đã hủy"
                    : "Chờ bàn giao"}
              </StatusChip>
            </div>
            <div className="gm-pos-summary-line">
              <span>Thanh toán</span>
              <StatusChip
                tone={
                  order.transactionStatus === "SETTLED"
                    ? "good"
                    : order.transactionStatus === "CANCELLED"
                      ? "bad"
                      : "warn"
                }
              >
                {order.transactionStatus === "SETTLED"
                  ? "Đã thanh toán"
                  : order.transactionStatus === "CANCELLED"
                    ? "Đã hủy"
                    : "Chờ thu"}
              </StatusChip>
            </div>
            <div className="gm-pos-summary-line">
              <span>Hạn giữ hàng</span>
              <strong>
                {orderDate(order.reservationExpiresAt)}
                {expired ? " (Hết hạn)" : ""}
              </strong>
            </div>
            {order.invoice && (
              <div className="gm-pos-summary-line">
                <span>Chứng từ</span>
                <button
                  type="button"
                  className="gm-row-link"
                  onClick={() => setInvoiceModalOpen(true)}
                >
                  Xem {order.invoice.invoiceNo} <Icon name="next" />
                </button>
              </div>
            )}
            {!locked &&
              (order.status === "COMPLETED" || order.refunds.length > 0) && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 10,
                    marginTop: 12,
                  }}
                >
                  {order.status === "COMPLETED" && (
                    <OperationsRecordLink record="returnOrder" id={order.id}>
                      Tra cứu nhận hàng trả
                    </OperationsRecordLink>
                  )}
                  {order.refunds.map((refund) => (
                    <OperationsRecordLink
                      key={refund.id}
                      record="refund"
                      id={refund.id}
                    >
                      Mở nghĩa vụ hoàn tiền
                    </OperationsRecordLink>
                  ))}
                </div>
              )}
            {order.status !== "COMPLETED" &&
              order.status !== "CANCELLED" &&
              order.transactionStatus === "SETTLED" && (
                <div
                  className="gm-form-meta"
                  style={{ marginTop: 14, marginBottom: 0 }}
                >
                  <fieldset
                    disabled={denied || paymentLocked || cancelLocked}
                    style={{ margin: 0, padding: 0, border: 0 }}
                  >
                    <OrderFulfillment
                      order={order}
                      expired={expired}
                      onLockedChange={setFulfillLocked}
                      onConflict={async (text) => {
                        setError(text);
                        await loadOrder(order.id);
                      }}
                      onCompleted={async () => {
                        setNotice("Đã bàn giao đủ sản phẩm.");
                        await loadOrder(order.id);
                      }}
                    />
                  </fieldset>
                </div>
              )}
            <div className="jk-dialog-actions">
              <OrderCancellation
                order={order}
                dialog
                disabled={denied || paymentLocked || fulfillLocked}
                onLockedChange={setCancelLocked}
                onChanged={() => loadOrder(order.id)}
              />
              {payment && !expired && (
                <button
                  type="button"
                  className="gm-primary"
                  disabled={denied || fulfillLocked || cancelLocked}
                  onClick={() => setPaymentModalOpen(true)}
                >
                  Xác nhận thu tiền
                </button>
              )}
              {(order.status === "COMPLETED" ||
                order.status === "CANCELLED") && (
                <button
                  type="button"
                  className="gm-primary"
                  disabled={locked || denied}
                  onClick={() => {
                    keep(null);
                    setOrder(null);
                    setPayment(null);
                    setQuote(null);
                    setNotice("");
                    setReload((value) => value + 1);
                  }}
                >
                  <Icon name="plus" />
                  Tạo đơn mới
                </button>
              )}
              {order.status !== "COMPLETED" && order.status !== "CANCELLED" && (
                <button
                  type="button"
                  className="secondary"
                  disabled={locked || denied}
                  onClick={() => {
                    keep(null);
                    setOrder(null);
                    setPayment(null);
                    setQuote(null);
                    setNotice("");
                    setReload((value) => value + 1);
                  }}
                >
                  Lập đơn mới
                </button>
              )}
            </div>
          </section>

          <section
            className="gm-panel gm-pos-card"
            aria-label="Chi tiết sản phẩm đơn POS"
          >
            <div className="gm-pos-card-head">
              <h3>Giỏ hàng</h3>
              <small>
                {order.items.reduce((sum, i) => sum + i.quantity, 0)} sản phẩm
              </small>
            </div>
            {order.items.map((line) => (
              <div className="gm-pos-cart-row" key={line.id}>
                <div className="gm-pos-row-label">
                  <strong>{line.nameSnapshot}</strong>
                  <small>
                    {orderMoney(line.unitPrice)} / sản phẩm · SL {line.quantity}
                  </small>
                </div>
                <span className="gm-pos-money">
                  {orderMoney(line.lineTotal)}
                </span>
              </div>
            ))}
            <div className="jk-pos-subtotal">
              <span>Tổng tiền</span>
              <strong>{orderMoney(order.total ?? "0")}</strong>
            </div>
          </section>

          {paymentModalOpen && payment && (
            <WorkspaceDialog
              title="Đối chiếu thanh toán"
              busy={paymentLocked}
              onClose={() => setPaymentModalOpen(false)}
            >
              <PaymentReviewForm
                key={order.transactionId}
                transaction={payment.transaction}
                onLockedChange={setPaymentLocked}
                onRefresh={() => {
                  void loadOrder(order.id).catch(report);
                }}
                onSettled={() => {
                  setPaymentLocked(false);
                  setPaymentModalOpen(false);
                  void loadOrder(order.id).catch(report);
                }}
              />
            </WorkspaceDialog>
          )}

          {invoiceModalOpen && order.invoice && (
            <WorkspaceDialog
              title={`Chứng từ · ${order.invoice.invoiceNo}`}
              onClose={() => setInvoiceModalOpen(false)}
            >
              <InvoiceDetails id={order.invoice.id} initiallyOpen headless />
              <div className="jk-dialog-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setInvoiceModalOpen(false)}
                >
                  Đóng
                </button>
              </div>
            </WorkspaceDialog>
          )}
        </div>
      ) : recovery && "orderId" in recovery ? (
        <div className="gm-panel gm-pos-card">
          <button
            type="button"
            className="gm-primary"
            onClick={() => void loadOrder(recovery.orderId).catch(report)}
          >
            Tải lại đơn POS đã lập
          </button>
        </div>
      ) : (
        <>
          {!quote && (
            <div
              className="jk-desk-tabs"
              role="group"
              aria-label="Lập đơn tại quầy"
            >
              <button
                type="button"
                aria-pressed={deskTab === "buyer"}
                onClick={() => setDeskTab("buyer")}
              >
                Thông tin khách
              </button>
              <button
                type="button"
                aria-pressed={deskTab === "products"}
                onClick={() => setDeskTab("products")}
              >
                Sản phẩm
              </button>
              <button
                type="button"
                aria-pressed={deskTab === "cart"}
                onClick={() => setDeskTab("cart")}
              >
                Giỏ hàng ({itemCount})
              </button>
            </div>
          )}

          <div
            className={
              !quote && deskTab === "cart"
                ? "gm-pos-columns is-cart-only"
                : "gm-pos-columns"
            }
          >
            {quote ? (
              <section
                className="gm-panel gm-pos-card"
                aria-label="Báo giá POS"
              >
                <div className="gm-pos-card-head">
                  <div>
                    <h3>Kiểm tra báo giá</h3>
                    <small>Xác nhận thông tin trước khi lập đơn.</small>
                  </div>
                </div>
                <dl className="gm-facts">
                  <div>
                    <dt>Người mua</dt>
                    <dd>
                      {quote.buyer.name}
                      {quote.buyer.phone
                        ? ` · ${localPhone(quote.buyer.phone)}`
                        : ""}
                    </dd>
                  </div>
                  <div>
                    <dt>Phương thức thu</dt>
                    <dd>{methodLabels[method]}</dd>
                  </div>
                  <div>
                    <dt>Điểm bàn giao</dt>
                    <dd>{quote.pickupLocation}</dd>
                  </div>
                  <div>
                    <dt>Báo giá hết hạn lúc</dt>
                    <dd>{orderDate(quote.quoteExpiresAt)}</dd>
                  </div>
                  <div className="gm-facts-wide">
                    <dt>Tổng tiền</dt>
                    <dd style={{ fontSize: 16, color: "#1b4cb8" }}>
                      {orderMoney(quote.total)}
                    </dd>
                  </div>
                </dl>
                <p
                  className="gm-form-note"
                  style={{ marginTop: 14, marginBottom: 0 }}
                >
                  Tồn kho được giữ 24 giờ sau khi lập đơn.
                </p>
                <div className="jk-dialog-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={locked}
                    onClick={() => setQuote(null)}
                  >
                    Sửa giỏ hàng
                  </button>
                  <button
                    type="button"
                    className="gm-primary"
                    disabled={locked || denied}
                    onClick={() => {
                      if (!busy.current) {
                        command.current = {
                          ...input,
                          quoteToken: quote.quoteToken,
                        };
                        void send(crypto.randomUUID());
                      }
                    }}
                  >
                    Xác nhận lập đơn
                  </button>
                </div>
              </section>
            ) : (
              deskTab !== "cart" && (
                <div className="gm-pos-catalog">
                  <section
                    className="gm-panel gm-pos-card"
                    hidden={deskTab !== "buyer"}
                  >
                    <div className="gm-pos-card-head">
                      <h3>Thông tin khách</h3>
                    </div>
                    <fieldset
                      className="gm-pos-customer"
                      disabled={locked || denied}
                    >
                      <legend className="sr-only">Thông tin khách</legend>
                      <label>
                        Loại khách
                        <select
                          value={buyerType}
                          onChange={(event) => {
                            setBuyerType(event.target.value);
                            setQuote(null);
                            setMember(null);
                          }}
                        >
                          <option value="ANONYMOUS">Khách lẻ</option>
                          <option value="MEMBER">Hội viên</option>
                        </select>
                      </label>
                      <label>
                        Phương thức thu
                        <select
                          value={method}
                          onChange={(event) => {
                            setMethod(
                              event.target.value as "CASH" | "TRANSFER",
                            );
                            setQuote(null);
                          }}
                        >
                          <option value="CASH">Tiền mặt</option>
                          <option value="TRANSFER">Chuyển khoản</option>
                        </select>
                      </label>
                      {buyerType === "ANONYMOUS" ? (
                        <>
                          <label>
                            Tên khách
                            <input
                              placeholder="Khách lẻ"
                              value={buyerName}
                              maxLength={120}
                              onChange={(event) => {
                                setBuyerName(event.target.value);
                                setQuote(null);
                              }}
                            />
                          </label>
                          <label>
                            Điện thoại
                            <input
                              placeholder="Không bắt buộc"
                              value={phone}
                              onChange={(event) => {
                                setPhone(event.target.value);
                                setQuote(null);
                              }}
                            />
                          </label>
                        </>
                      ) : (
                        <>
                          <div className="gm-pos-member-search-row">
                            <SearchField
                              label="Tra hội viên"
                              placeholder="Mã hội viên, tên hoặc số điện thoại"
                              value={memberQuery}
                              onChange={(event) =>
                                setMemberQuery(event.target.value)
                              }
                            />
                            <button
                              type="button"
                              className="secondary"
                              disabled={memberLoading}
                              onClick={() =>
                                setMemberSearch({
                                  q: memberQuery.trim(),
                                  page: 1,
                                })
                              }
                            >
                              Tìm
                            </button>
                          </div>
                          <div
                            className="gm-viewport-list gm-pos-member-list"
                            ref={memberViewport.listRef}
                          >
                            {memberLoading && (
                              <p role="status">Đang tìm hội viên…</p>
                            )}
                            {members?.items.length === 0 && (
                              <p>Không có hội viên phù hợp.</p>
                            )}
                            {members?.items.map((item) => (
                              <div
                                className="gm-pos-product"
                                data-list-row
                                key={item.id}
                              >
                                <div className="gm-pos-row-label">
                                  <strong>{item.fullName}</strong>
                                  <small>
                                    {item.memberCode} · {localPhone(item.phone)}
                                  </small>
                                </div>
                                <button
                                  type="button"
                                  className="gm-row-link"
                                  onClick={() => {
                                    setMember(item);
                                    setQuote(null);
                                  }}
                                >
                                  Chọn <Icon name="next" />
                                </button>
                              </div>
                            ))}
                            {members && members.totalPages > 1 && (
                              <div
                                className="gm-form-inline-pager"
                                style={{ marginTop: 8 }}
                              >
                                <span>
                                  Trang {members.page}/{members.totalPages}
                                </span>
                                <div className="gm-row-actions">
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={members.page <= 1}
                                    onClick={() =>
                                      setMemberSearch(
                                        (current) =>
                                          current && {
                                            ...current,
                                            page: current.page - 1,
                                          },
                                      )
                                    }
                                  >
                                    Trước
                                  </button>
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={
                                      members.page >= members.totalPages
                                    }
                                    onClick={() =>
                                      setMemberSearch(
                                        (current) =>
                                          current && {
                                            ...current,
                                            page: current.page + 1,
                                          },
                                      )
                                    }
                                  >
                                    Sau
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                          {member && (
                            <p
                              className="gm-form-note"
                              style={{ margin: 0, gridColumn: "1 / -1" }}
                            >
                              Đã chọn:{" "}
                              <strong>
                                {member.memberCode} · {member.fullName}
                              </strong>{" "}
                              ({localPhone(member.phone)})
                            </p>
                          )}
                        </>
                      )}
                      <div
                        className="jk-dialog-actions"
                        style={{
                          gridColumn: "1 / -1",
                          borderTop: 0,
                          paddingTop: 4,
                          marginTop: 4,
                        }}
                      >
                        <button
                          type="button"
                          className="gm-primary"
                          onClick={() => setDeskTab("products")}
                        >
                          Chọn sản phẩm <Icon name="next" />
                        </button>
                      </div>
                    </fieldset>
                  </section>

                  <section
                    className="gm-panel gm-pos-card"
                    hidden={deskTab !== "products"}
                  >
                    <div className="gm-pos-card-head">
                      <h3>Chọn sản phẩm</h3>
                    </div>
                    <fieldset
                      disabled={locked || denied}
                      style={{ margin: 0, padding: 0, border: 0 }}
                    >
                      <legend className="sr-only">Sản phẩm</legend>
                      <form
                        className="gm-pos-search-bar"
                        onSubmit={(event) => {
                          event.preventDefault();
                          setSearch(q.trim());
                          setPage(1);
                          setReload((value) => value + 1);
                        }}
                      >
                        <SearchField
                          label="Tìm sản phẩm"
                          placeholder="Tên hoặc mã SKU"
                          value={q}
                          onChange={(event) => setQ(event.target.value)}
                        />
                        <button
                          type="submit"
                          className="secondary"
                          aria-label="Tìm sản phẩm"
                        >
                          <Icon name="search" label="Tìm" />
                        </button>
                      </form>
                      <div className="gm-viewport-list" ref={listRef}>
                        {loading ? (
                          <p role="status" className="gm-movement-empty">
                            Đang tải sản phẩm…
                          </p>
                        ) : !products?.items.length ? (
                          <p className="gm-movement-empty">
                            Không có sản phẩm đang bán phù hợp.
                          </p>
                        ) : (
                          products.items.map((product) => {
                            const inCart =
                              lines.find(
                                (line) => line.product.id === product.id,
                              )?.quantity ?? 0;
                            const maxReached =
                              product.available <= inCart ||
                              inCart >= 999 ||
                              (lines.length >= 100 && inCart === 0);
                            return (
                              <div
                                className="gm-pos-product"
                                data-list-row
                                key={product.id}
                              >
                                <span className="gm-icon-tile">
                                  <Icon name="bag" />
                                </span>
                                <div className="gm-pos-row-label">
                                  <strong>{product.name}</strong>
                                  <small>
                                    {product.sku} · Khả dụng {product.available}
                                  </small>
                                </div>
                                <span className="gm-pos-money">
                                  {orderMoney(product.price)}
                                </span>
                                <button
                                  type="button"
                                  className="secondary gm-pos-icon-btn"
                                  aria-label={`Thêm ${product.name}`}
                                  disabled={maxReached}
                                  onClick={() => addProduct(product)}
                                >
                                  <Icon
                                    name="plus"
                                    label={`Thêm ${product.name}`}
                                  />
                                </button>
                              </div>
                            );
                          })
                        )}
                        {products && products.totalPages > 1 && (
                          <div
                            className="gm-form-inline-pager"
                            style={{ marginTop: 12 }}
                          >
                            <span>
                              Trang {page} / {products.totalPages}
                            </span>
                            <div className="gm-row-actions">
                              <button
                                type="button"
                                className="secondary"
                                disabled={loading || page <= 1}
                                onClick={() => setPage((value) => value - 1)}
                              >
                                Trước
                              </button>
                              <button
                                type="button"
                                className="secondary"
                                disabled={
                                  loading || page >= products.totalPages
                                }
                                onClick={() => setPage((value) => value + 1)}
                              >
                                Sau
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </fieldset>
                  </section>
                </div>
              )
            )}

            <section
              className="gm-panel gm-pos-card gm-pos-summary"
              aria-label="Giỏ hàng tại quầy"
            >
              <div className="gm-pos-card-head">
                <h3>Giỏ hàng</h3>
                <small>{itemCount} sản phẩm</small>
              </div>
              <fieldset
                disabled={locked || denied}
                style={{ margin: 0, padding: 0, border: 0 }}
              >
                {!lines.length && (
                  <div className="jk-pos-empty">
                    <Icon name="bag" />
                    <strong>Giỏ hàng đang trống</strong>
                    <span>Chọn sản phẩm để lập đơn.</span>
                  </div>
                )}
                {lines.map((line) => (
                  <div className="gm-pos-cart-row" key={line.product.id}>
                    <div className="gm-pos-row-label">
                      <strong>{line.product.name}</strong>
                      <small>{orderMoney(line.product.price)} / sản phẩm</small>
                    </div>
                    {!quote ? (
                      <span className="gm-pos-qty">
                        <button
                          type="button"
                          className="secondary gm-pos-qty-btn"
                          aria-label={`Giảm ${line.product.name}`}
                          onClick={() =>
                            updateQty(line.product.id, line.quantity - 1)
                          }
                        >
                          −
                        </button>
                        <QuantityInput
                          name={line.product.name}
                          value={line.quantity}
                          max={Math.min(999, line.product.available)}
                          onChange={(quantity) =>
                            updateQty(line.product.id, quantity)
                          }
                        />
                        <button
                          type="button"
                          className="secondary gm-pos-qty-btn"
                          aria-label={`Tăng ${line.product.name}`}
                          disabled={
                            line.quantity >=
                            Math.min(999, line.product.available)
                          }
                          onClick={() =>
                            updateQty(line.product.id, line.quantity + 1)
                          }
                        >
                          +
                        </button>
                      </span>
                    ) : (
                      <span className="gm-pos-qty">
                        <strong>×{line.quantity}</strong>
                      </span>
                    )}
                    <span className="gm-pos-money">
                      {orderMoney(
                        (
                          BigInt(line.product.price) * BigInt(line.quantity)
                        ).toString(),
                      )}
                    </span>
                  </div>
                ))}
                <div className="jk-pos-subtotal">
                  <span>Tổng tiền</span>
                  <strong>
                    {estimatedTotal === null ? "—" : orderMoney(estimatedTotal)}
                  </strong>
                </div>
                {!quote && (
                  <button
                    type="button"
                    className="gm-primary jk-pos-preview"
                    disabled={
                      !lines.length ||
                      !quantitiesValid ||
                      (buyerType === "MEMBER" && !member)
                    }
                    onClick={() => void preview()}
                  >
                    Xem báo giá <Icon name="next" />
                  </button>
                )}
              </fieldset>
            </section>
          </div>
        </>
      )}
    </section>
  );
}
