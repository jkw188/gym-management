# Deploy bản demo trên Render

## Web Service

Kết nối repo GitHub với một Render Web Service. Chọn nhánh đã chứa [Dockerfile cho Render](render.Dockerfile) và dùng các giá trị sau. [Tài liệu Docker trên Render](https://render.com/docs/docker)

| Mục                            | Giá trị                                       |
| ------------------------------ | --------------------------------------------- |
| Name                           | `gym-management` hoặc tên còn trống           |
| Language                       | `Docker`                                      |
| Branch                         | Nhánh đã push cấu hình Render                 |
| Region                         | `Singapore` nếu người dùng chủ yếu ở Việt Nam |
| Root Directory                 | Để trống                                      |
| Dockerfile Path                | `./deploy/render.Dockerfile`                  |
| Docker Build Context Directory | `.` nếu form hiển thị mục này                 |
| Docker Command                 | Để trống                                      |
| Health Check Path              | `/api/health/ready`                           |
| Instance Type                  | `Free` cho demo thao tác trực tiếp            |

Render cấp URL HTTPS `*.onrender.com`. Giao diện gọi `/api` và WebSocket trên cùng domain. Khi gói Free ngủ, worker nhắc hạn và các tác vụ nền cũng tạm dừng. [Dịch vụ web](https://render.com/docs/web-services) · [Giới hạn gói Free](https://render.com/docs/free#spinning-down-on-idle)

## MongoDB và biến môi trường

Tạo cluster MongoDB Atlas dành cho demo. Dùng một database user có quyền `readWrite` trên DB mới `gym_uat_demo`. Thêm các dải IP trong tab **Connect → Outbound** của Render Web Service vào **Network Access** của Atlas. Có thể bổ sung các dải IP ngay khi Render tạo service. Nếu lần khởi động đầu đã báo lỗi kết nối, chỉnh allowlist rồi chạy **Manual Deploy**. [Dải IP của Render](https://render.com/docs/outbound-ip-addresses) · [Atlas IP Access List](https://www.mongodb.com/docs/atlas/security/ip-access-list/)

Điền các biến sau trong **Environment Variables** của Render. Dùng URI và mật khẩu mới dành riêng cho demo, lưu trực tiếp trong Render.

| Biến                   | Giá trị                                               |
| ---------------------- | ----------------------------------------------------- |
| `MONGODB_URI`          | Chuỗi kết nối `mongodb+srv://` của database user demo |
| `MONGODB_DB`           | `gym_uat_demo`                                        |
| `JWT_ACCESS_SECRET`    | Chuỗi ngẫu nhiên ít nhất 32 byte                      |
| `RETAIL_QUOTE_SECRET`  | Chuỗi ngẫu nhiên độc lập, ít nhất 32 byte             |
| `RENDER_UAT_BOOTSTRAP` | `1` trong lần khởi tạo DB demo mới                    |
| `SEED_ADMIN_PHONE`     | Số điện thoại hợp lệ của tài khoản Admin demo         |
| `SEED_ADMIN_NAME`      | Ví dụ `Admin Demo`                                    |
| `SEED_ADMIN_PASSWORD`  | Mật khẩu mới từ 12 đến 128 ký tự                      |

Chạy lệnh dưới đây hai lần để tạo hai secret độc lập. `FRONTEND_ORIGIN` mặc định dùng URL public do Render cấp. [Biến mặc định của Render](https://render.com/docs/environment-variables)

```sh
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex') + '\n')"
```

## Xác minh lần đầu

1. Mở **Logs** và xác nhận khởi tạo index, kiểm tra transaction, seed Admin và seed quyền đều thành công trước `APPLICATION_STARTED`.
2. Mở `/api/health/ready` trên URL Render và kiểm tra HTTP 200. Đăng nhập Admin, tải lại trực tiếp `/admin` và kiểm tra kết nối thông báo trên trình duyệt.
3. Xóa `RENDER_UAT_BOOTSTRAP` và ba biến `SEED_ADMIN_*` khỏi runtime, redeploy rồi kiểm tra lại trạng thái và đăng nhập. Các lần khởi động sau dùng Admin và index đã lưu trong DB.

Chỉ bật `RENDER_UAT_BOOTSTRAP` để dựng DB demo mới. Khi cập nhật DB đang dùng, thực hiện backup, thử restore và chạy migration trong cửa sổ bảo trì theo [runbook EN-07](../docs/en07-runbook.md#6-cập-nhật-và-rollback).
