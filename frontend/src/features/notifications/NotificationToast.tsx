// Tầng giao diện (US-48): ô thông báo nổi cho các vai trò không phải hội viên.
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { notificationFeed } from './notification-feed';
import type { NotificationItem } from './notifications.types';
import { NotificationSourceLink } from './NotificationSourceLink';
import { Icon } from '../../components/Icon';

// Giờ tạo của thông báo mới nhất đã hiện, lưu theo từng tài khoản trên máy này (không lưu nội dung thông báo).
// Cần nhớ vì mỗi lần tải lại trang, server gửi lại cả thông báo cũ; không nhớ thì ô nổi hiện lại tin đã xem.
const shownKey = (accountId: string) => `toast-shown:${accountId}`;
function readShownAt(accountId: string): string {
  try {
    return localStorage.getItem(shownKey(accountId)) ?? "";
  } catch {
    return "";
  }
}
function saveShownAt(accountId: string, createdAt: string) {
  try {
    localStorage.setItem(shownKey(accountId), createdAt);
  } catch {
    /* Trình duyệt chặn lưu: tin cũ có thể hiện lại sau khi tải trang. */
  }
}

// US-48: các vai trò ngoài Member dùng toast và sync/ack, không truy cập inbox Member.
export function NotificationToast() {
  const { user } = useAuth();
  return user && user.roleCode !== "MEMBER" ? (
    <AccountToast key={user.id} accountId={user.id} role={user.roleCode} />
  ) : null;
}
// Nghe thông báo mới của một tài khoản và hiện tin mới nhất trong ô nổi.
function AccountToast({
  accountId,
  role,
}: {
  accountId: string;
  role: string;
}) {
  const [item, setItem] = useState<NotificationItem>();
  useEffect(() => {
    const seen = new Set(notificationFeed.getItems().map((row) => row.id));
    return notificationFeed.subscribe(() => {
      const incoming = notificationFeed
        .getItems()
        .filter((row) => !seen.has(row.id));
      for (const row of incoming) seen.add(row.id);
      const latest = incoming[incoming.length - 1];
      // createdAt là chuỗi ISO nên so sánh chuỗi là đúng thứ tự thời gian.
      if (!latest || latest.createdAt <= readShownAt(accountId)) return;
      saveShownAt(accountId, latest.createdAt);
      setItem(latest);
    });
  }, [accountId]);
  // Chuyển sang trang khác thì ẩn thông báo đã hiện, không để nó nằm mãi ở góc màn hình.
  const { pathname } = useLocation();
  useEffect(() => {
    setItem(undefined);
  }, [pathname]);
  // Bố cục thẻ thông báo: hàng đầu là tiêu đề + nút X đóng ở góc phải; giữa là nội dung (dài thì tự xuống dòng,
  // quá cao thì cuộn trong thẻ, không bị che); cuối là link tới trang liên quan (nếu có).
  return item ? (
    <aside role="status" className="auth-card notification-toast">
      <div className="notification-toast-head">
        <strong>{item.title}</strong>
        <button
          type="button"
          className="close-x"
          onClick={() => setItem(undefined)}
        >
          <Icon name="close" label="Đóng thông báo" />
        </button>
      </div>
      <p className="notification-toast-body">{item.body}</p>
      <div className="notification-toast-link">
        <NotificationSourceLink source={item.source} role={role} />
      </div>
    </aside>
  ) : null;
}
