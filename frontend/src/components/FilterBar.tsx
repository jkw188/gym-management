// Tầng giao diện – thành phần dùng chung: thanh tìm kiếm kèm hộp thoại bộ lọc.
import { useState, type FormEvent, type ReactNode } from 'react';
import { IconSvg } from './Icon';
import { WorkspaceDialog } from './WorkspaceDialog';

// Thanh lọc dùng chung cho các trang danh sách: ô tìm kiếm, nút mở hộp bộ lọc, nút áp dụng và hủy.
export function FilterBar({
  search,
  liveSearch,
  actions,
  children,
  onSubmit,
  onCancel,
  onOpen,
  disabled,
  title = "Bộ lọc",
}: {
  search?: ReactNode;
  liveSearch?: boolean;
  actions?: ReactNode;
  children: ReactNode;
  // Trả về false nghĩa là dữ liệu lọc chưa hợp lệ: giữ hộp lọc mở để người dùng sửa.
  onSubmit: (
    event: FormEvent<HTMLFormElement>,
    fromDialog: boolean,
  ) => void | false;
  onCancel?: () => void;
  onOpen?: () => void;
  disabled?: boolean;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  function cancel() {
    onCancel?.();
    setOpen(false);
  }
  return (
    <>
      {open && (
        <WorkspaceDialog title={title} onClose={cancel} filter>
          <form
            className="jk-filter-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (disabled) return;
              if (onSubmit(event, true) !== false) setOpen(false);
            }}
          >
            <div className="jk-filter-fields">{children}</div>
            <div className="jk-filter-footer">
              <button type="button" className="secondary" onClick={cancel}>
                Quay lại
              </button>
              <button
                type="submit"
                className="jk-filter-apply"
                disabled={disabled}
              >
                Áp dụng
              </button>
            </div>
          </form>
        </WorkspaceDialog>
      )}
      <form
        className="jk-filter-bar"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && !open) onSubmit(event, false);
        }}
      >
        {search && (
          <div className="jk-filter-search">
            {search}
            {!liveSearch && (
              <button
                type="submit"
                className="secondary"
                aria-label="Tìm"
                disabled={disabled}
              >
                <IconSvg name="search" size={16} />
              </button>
            )}
          </div>
        )}
        <div className="jk-filter-actions">
          <button
            type="button"
            className="secondary jk-filter-trigger"
            aria-haspopup="dialog"
            aria-expanded={open}
            disabled={disabled}
            onClick={() => {
              onOpen?.();
              setOpen(true);
            }}
          >
            <IconSvg name="search" size={16} /> Bộ lọc
          </button>
          {actions}
        </div>
      </form>
    </>
  );
}
