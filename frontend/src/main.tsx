// Điểm khởi chạy giao diện: nạp font, CSS, mở kênh thông báo rồi vẽ App vào trang.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// Font Be Vietnam Pro tự host (DESIGN.md mục 2): chỉ nạp 4 độ đậm dùng trong thiết kế.
// Mỗi file khai báo nhiều bộ chữ (tiếng Việt, Latin…); trình duyệt chỉ tải bộ nào trang thật sự cần.
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './styles.css';
import { notificationFeed } from './features/notifications/notification-feed';

// EN-03 bước 3: theo dõi đăng nhập để mở socket thông báo cho hội viên (chỉ mở sau khi login).
notificationFeed.start();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
