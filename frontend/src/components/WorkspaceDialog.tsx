// Tầng giao diện – thành phần dùng chung: khung hộp thoại của các trang làm việc.
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { IconSvg } from './Icon';

// Khung hộp thoại dùng chung: tiêu đề, nút đóng và phím Esc; đang gửi dữ liệu (busy) thì không cho đóng.
export function WorkspaceDialog({
  title,
  onClose,
  children,
  busy = false,
  filter = false,
  wide = false,
  ignoreEscape = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  busy?: boolean;
  filter?: boolean;
  wide?: boolean;
  // Form nhiều ô: phím Esc không đóng hộp, để không mất dữ liệu đang nhập; vẫn đóng được bằng nút X.
  ignoreEscape?: boolean;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    if (typeof dialog?.showModal === "function") dialog.showModal();
    else dialog?.setAttribute("open", "");
    if (filter) {
      dialog
        ?.querySelector<HTMLElement>(
          "input:not([type=hidden], [readonly], :disabled), select:not(:disabled), button[type=submit]:not(:disabled)",
        )
        ?.focus();
    }
    return () => {
      dialog?.close?.();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [filter]);

  const cls = filter
    ? "jk-workspace-dialog jk-filter-dialog"
    : wide
      ? "jk-workspace-dialog jk-workspace-dialog-wide"
      : "jk-workspace-dialog";
  return (
    <dialog
      ref={ref}
      className={cls}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (ignoreEscape && event.key === "Escape") event.preventDefault();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy && !ignoreEscape) onClose();
      }}
    >
      <header className="jk-filter-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="secondary jk-filter-close"
          aria-label="Đóng hộp thoại"
          disabled={busy}
          onClick={onClose}
        >
          <IconSvg name="close" size={16} />
        </button>
      </header>
      {filter ? children : <div className="jk-dialog-body">{children}</div>}
    </dialog>
  );
}
