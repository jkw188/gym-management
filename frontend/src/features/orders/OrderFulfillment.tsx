// Tầng giao diện: xác nhận bàn giao hàng cho khách.
import { useEffect, useRef, useState } from 'react';
import { apiClient, ApiError } from '../../api/client';
import { ordersApi, orderDate, orderStatus, type FulfilledOrder, type OrderDetail } from './orders.api';

interface Command {
  key: string;
  version: number;
}
// Đọc lại lệnh bàn giao chưa rõ kết quả đã lưu trong trình duyệt, để không gửi trùng.
function recover(storageKey: string): Command | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null",
    ) as Command | null;
    return value &&
      typeof value.key === "string" &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
        value.key,
      ) &&
      Number.isInteger(value.version) &&
      value.version >= 0 &&
      value.version <= 2147483647
      ? { key: value.key, version: value.version }
      : null;
  } catch {
    return null;
  }
}
const messageOf = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Không thực hiện được bàn giao";

// Nút bàn giao hàng và phần xử lý khi gửi xong, bị từ chối hoặc mất mạng.
export function OrderFulfillment({
  order,
  expired,
  onLockedChange,
  onCompleted,
  onConflict,
}: {
  order: OrderDetail;
  expired: boolean;
  onLockedChange: (locked: boolean) => void;
  onCompleted: (result: FulfilledOrder) => Promise<void>;
  onConflict: (message: string) => Promise<void>;
}) {
  const storageKey = `order-fulfill:${apiClient.getSnapshot().user?.id ?? "session"}:${order.id}`;
  const [command, setCommand] = useState<Command | null>(() =>
    recover(storageKey),
  );
  const [checked, setChecked] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const [denied, setDenied] = useState(false),
    [observed, setObserved] = useState<OrderDetail | null>(null),
    [notice, setNotice] = useState("");
  const busy = useRef(false);
  useEffect(() => {
    onLockedChange(Boolean(command) || pending);
  }, [command, pending, onLockedChange]);
  useEffect(() => {
    setChecked(false);
  }, [order.version, order.status]);
  function keep(next: Command | null) {
    setCommand(next);
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch {
      if (next)
        setNotice(
          "Trình duyệt không lưu được yêu cầu. Giữ trang này mở và giữ nguyên khóa để đối chiếu.",
        );
    }
  }
  async function complete(result: FulfilledOrder) {
    if (
      result.id !== order.id ||
      result.status !== "COMPLETED" ||
      result.reservationState !== "CONSUMED"
    )
      throw new ApiError(
        "Kết quả chưa khớp đơn. Giữ nguyên khóa để đối chiếu.",
      );
    keep(null);
    onLockedChange(false);
    await onCompleted(result);
  }
  async function send(next: Command) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    keep(next);
    try {
      await complete(
        await (order.channel === "POS"
          ? ordersApi.fulfill(order.id, next.version, next.key, "POS")
          : ordersApi.fulfill(order.id, next.version, next.key)),
      );
    } catch (cause) {
      setError(messageOf(cause));
      // Auth changes or fingerprint conflicts cannot establish the outcome of an earlier request.
      const unresolved =
        !(cause instanceof ApiError) ||
        !cause.status ||
        cause.status >= 500 ||
        [401, 403].includes(cause.status) ||
        cause.code === "IDEMPOTENCY_CONFLICT";
      if (!unresolved) {
        keep(null);
        setChecked(false);
        if (cause.status === 409) {
          setError("");
          onLockedChange(false);
          await onConflict(messageOf(cause));
        }
      }
      if (cause instanceof ApiError && [401, 403].includes(cause.status ?? 0))
        setDenied(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function lookup() {
    if (busy.current || !command) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await complete(
        (
          await (order.channel === "POS"
            ? ordersApi.lookupFulfillment(command.key, "POS")
            : ordersApi.lookupFulfillment(command.key))
        ).responseBody,
      );
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function inspect() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      setObserved(await ordersApi.detail(order.id));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const hasActiveBlock = Boolean(
    command ||
    (order.permittedActions.fulfill && !expired && !denied) ||
    error ||
    notice ||
    (!command &&
      ["ORDER_INTEGRITY_ERROR", "INVENTORY_INTEGRITY_ERROR"].includes(
        order.permittedActions.fulfillBlockedReason ?? "",
      )),
  );
  if (!hasActiveBlock) return null;

  return (
    <section
      aria-label={
        order.channel === "POS"
          ? "Bàn giao đơn tại quầy"
          : "Bàn giao đơn website"
      }
      aria-busy={pending}
    >
      {error && (
        <p role="alert" className="gm-form-alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="gm-form-note">
          {notice}
        </p>
      )}
      {command ? (
        <div className="gm-form-alert">
          <p>
            Chưa xác định kết quả bàn giao. Không giao lại sản phẩm vì mất phản
            hồi; cần tra cứu và xác minh thực tế tại quầy.
          </p>
          <p>
            Khóa tra cứu: <strong>{command.key}</strong> · Phiên bản:{" "}
            {command.version}
          </p>
          <div className="jk-dialog-actions">
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => void inspect()}
            >
              Kiểm tra đơn
            </button>
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => void lookup()}
            >
              Tra cứu kết quả
            </button>
            <button
              type="button"
              className="gm-primary"
              disabled={pending || denied}
              onClick={() => void send(command)}
            >
              Gửi lại
            </button>
          </div>
          {observed && (
            <p style={{ marginTop: 8 }}>
              Trạng thái hiện tại:{" "}
              <strong>{orderStatus[observed.status]}</strong>
              {observed.fulfilledAt &&
                ` · Bàn giao lúc ${orderDate(observed.fulfilledAt)} · ${observed.fulfilledBy}`}
              .
            </p>
          )}
        </div>
      ) : (
        order.permittedActions.fulfill &&
        !expired &&
        !denied && (
          <div className="gm-form-meta" style={{ marginBottom: 0 }}>
            <p className="gm-form-note" style={{ marginBottom: 10 }}>
              Đối chiếu mã đơn, người nhận, chứng từ và đủ sản phẩm thực tế
              trước khi bàn giao.
            </p>
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                fontSize: 12,
                fontWeight: 600,
                color: "#274467",
              }}
            >
              <input
                type="checkbox"
                style={{ width: 16, height: 16, marginTop: 2, flex: "none" }}
                checked={checked}
                disabled={pending}
                onChange={(event) => setChecked(event.target.checked)}
              />
              Tôi đã đối chiếu người nhận, chứng từ thu hợp lệ và bàn giao đủ
              sản phẩm thực tế
            </label>
            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                className="gm-primary"
                disabled={!checked || pending}
                onClick={() => {
                  if (checked && !busy.current)
                    void send({
                      key: crypto.randomUUID(),
                      version: order.version,
                    });
                }}
              >
                Xác nhận đã bàn giao
              </button>
            </div>
          </div>
        )
      )}
      {!command &&
        ["ORDER_INTEGRITY_ERROR", "INVENTORY_INTEGRITY_ERROR"].includes(
          order.permittedActions.fulfillBlockedReason ?? "",
        ) && (
          <p role="alert" className="gm-form-alert">
            Cần đối chiếu dữ liệu đơn, chứng từ hoặc tồn kho trước khi bàn giao.
          </p>
        )}
      {pending && (
        <p role="status" className="sr-only">
          Đang xử lý bàn giao…
        </p>
      )}
    </section>
  );
}
