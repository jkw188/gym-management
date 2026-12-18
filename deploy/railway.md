# Deploy bản demo trên Railway

## Tạo dịch vụ web

1. Đăng nhập Railway bằng GitHub. Railway Free có hạn mức sử dụng hằng tháng và không yêu cầu thẻ. Nếu workspace đang ở **Limited Trial**, Railway có thể giới hạn kết nối ra MongoDB Atlas. [Railway Free và Trial](https://docs.railway.com/pricing/free-plan)
2. Tạo **New Project → Empty Project**, thêm một service và kết nối repo `gym-management`. Trong **Settings → Source**, chọn nhánh đã push [railway.toml](../railway.toml). Để **Root Directory** ở gốc repo. Railway tự đọc Dockerfile và health check từ file cấu hình. [Railway Config as Code](https://docs.railway.com/config-as-code/reference)
3. Trong **Settings → Networking → Public Networking**, bấm **Generate Domain**. Dùng cổng `10000` nếu Railway hỏi target port. Thêm `PORT=10000` ở mục **Variables** để cổng ứng dụng và health check khớp. App dùng tên miền Railway để đặt origin cho giao diện, API và WebSocket. [Railway Public Domains](https://docs.railway.com/networking/domains/working-with-domains) · [Railway Healthchecks](https://docs.railway.com/deployments/healthchecks)

## Database và biến môi trường

Với Atlas, dùng database user có quyền `readWrite` trên `gym_uat_demo`. Atlas phải cho phép IP mà service Railway dùng để kết nối ra ngoài. Railway Free không cấp IP outbound cố định, nên IP cho phép có thể cần cập nhật sau deploy hoặc restart. Nếu Trial chặn kết nối ngoài hoặc bạn cần một kết nối private, tạo MongoDB replica set trong cùng project Railway và dùng URI private của nó cho `MONGODB_URI`. Template MongoDB thường chạy standalone. App cần replica set để chạy transaction. [IP outbound Railway](https://docs.railway.com/networking/static-outbound-ips) · [Atlas IP Access List](https://www.mongodb.com/docs/atlas/security/ip-access-list/) · [Template MongoDB Single Replica](https://railway.com/deploy/dxhww9)

Dùng các giá trị demo đã chuẩn bị trong phần [MongoDB và biến môi trường](render.md#mongodb-và-biến-môi-trường) và khai báo trực tiếp ở **Variables** của Railway.

| Biến | Giá trị |
| --- | --- |
| `PORT` | `10000` |
| `MONGODB_URI` | URI MongoDB Atlas hoặc URI private của replica set trong cùng project Railway |
| `MONGODB_DB` | `gym_uat_demo` |
| `JWT_ACCESS_SECRET` | Chuỗi ngẫu nhiên ít nhất 32 byte |
| `RETAIL_QUOTE_SECRET` | Chuỗi ngẫu nhiên độc lập ít nhất 32 byte |
| `RENDER_UAT_BOOTSTRAP` | `1` trong lần khởi tạo database demo mới |
| `SEED_ADMIN_PHONE` | Số điện thoại hợp lệ của tài khoản Admin demo |
| `SEED_ADMIN_NAME` | Ví dụ `Admin Demo` |
| `SEED_ADMIN_PASSWORD` | Mật khẩu từ 12 đến 128 ký tự |

Nếu dùng tên miền riêng, điền thêm `FRONTEND_ORIGIN` bằng URL HTTPS đầy đủ của tên miền đó và bỏ dấu `/` cuối. [Biến mặc định của Railway](https://docs.railway.com/variables/reference)

## Xác minh lần đầu

1. Bấm **Deploy** và mở **Logs**. Sau khi log có `APPLICATION_STARTED`, mở `https://<tên-miền-railway>/api/health/ready` và kiểm tra HTTP 200.
2. Đăng nhập Admin, tải lại trực tiếp `/admin` và kiểm tra thông báo realtime.
3. Gỡ `RENDER_UAT_BOOTSTRAP` và ba biến `SEED_ADMIN_*` sau khi xác nhận Admin đã tạo, rồi redeploy và kiểm tra lại.

Nếu chuyển sang MongoDB private với database trống, khởi tạo demo mới. Nếu cần mang dữ liệu từ Atlas sang, sao lưu và thử restore trước khi đổi `MONGODB_URI`. [Runbook backup và restore](../docs/en07-runbook.md#5-backup-restore-và-migration-rehearsal)
