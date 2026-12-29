# Deploy bản demo trên Railway

## Tạo dịch vụ web

1. Đăng nhập Railway bằng GitHub. Railway Free có hạn mức sử dụng hằng tháng và không yêu cầu thẻ. Nếu workspace đang ở **Limited Trial**, Railway có thể giới hạn kết nối ra MongoDB Atlas. [Railway Free và Trial](https://docs.railway.com/pricing/free-plan)
2. Tạo **New Project → Empty Project**, thêm một service và kết nối repo `gym-management`. Trong **Settings → Source**, chọn nhánh đã push [railway.toml](../railway.toml). Để **Root Directory** ở gốc repo. Railway tự đọc Dockerfile và health check từ file cấu hình. [Railway Config as Code](https://docs.railway.com/config-as-code/reference)
3. Trong **Settings → Networking → Public Networking**, bấm **Generate Domain**. Dùng cổng `10000` nếu Railway hỏi target port. Thêm `PORT=10000` ở mục **Variables** để cổng ứng dụng và health check khớp. App dùng tên miền Railway để đặt origin cho giao diện, API và WebSocket. [Railway Public Domains](https://docs.railway.com/networking/domains/working-with-domains) · [Railway Healthchecks](https://docs.railway.com/deployments/healthchecks)

## Database và biến môi trường

Với Atlas, dùng database user có quyền `readWrite` trên `gym_uat_demo`. Atlas phải cho phép IP mà service Railway dùng để kết nối ra ngoài. Railway Free không cấp IP outbound cố định, nên IP cho phép có thể cần cập nhật sau deploy hoặc restart. Nếu Trial chặn kết nối ngoài hoặc bạn cần một kết nối private, tạo MongoDB replica set trong cùng project Railway và dùng URI private của nó cho `MONGODB_URI`. Template MongoDB thường chạy standalone. App cần replica set để chạy transaction. [IP outbound Railway](https://docs.railway.com/networking/static-outbound-ips) · [Atlas IP Access List](https://www.mongodb.com/docs/atlas/security/ip-access-list/) · [Template MongoDB Single Replica](https://railway.com/deploy/dxhww9)

Với service có tên mặc định **Mongo Single Replica**, đặt `MONGODB_URI` trên service app thành `${{"Mongo Single Replica".REPLICA_SET_PRIVATE_URI}}`. Nếu tên service khác, chọn biến `REPLICA_SET_PRIVATE_URI` từ danh sách tham chiếu trong Railway. Bấm **Deploy** trên thanh thay đổi đang chờ để Railway áp dụng giá trị mới. [Tham chiếu service có dấu cách](https://station.railway.com/questions/title-iac-typed-references-x-env-v-8fc040ce) · [Áp dụng thay đổi trên Railway](https://docs.railway.com/deployments/staged-changes)

Nếu log báo `Invalid environment variables: MONGODB_URI`, kiểm tra giá trị mà app nhận được. URI private hoàn chỉnh bắt đầu bằng `mongodb://`, trỏ đến hostname `.railway.internal` và chứa đầy đủ thông tin xác thực. Trong trường hợp tham chiếu không được phân giải, có thể chép giá trị đã phân giải của `REPLICA_SET_PRIVATE_URI` trực tiếp vào `MONGODB_URI` trên Railway. Sau khi đổi mật khẩu MongoDB, cập nhật URI đã dán và deploy lại. [Biến tham chiếu Railway](https://docs.railway.com/variables#reference-variables)

Với tài khoản admin do template MongoDB Railway tạo, đặt rõ `authSource=admin`, nhất là khi URI có tên database sau hostname. Nếu URI để trống phần tên database, MongoDB mặc định xác thực trong `admin`. Với tài khoản được tạo trong `gym_uat_demo`, dùng `authSource=gym_uat_demo`. App chọn database nghiệp vụ bằng `MONGODB_DB=gym_uat_demo`. Nếu `ensure-indexes` báo `DATABASE_UNAVAILABLE`, `stage` trong Deploy Logs cho biết lỗi khi kết nối (`connect`) hay khi cài index (`apply-indexes`). `mongoCode=18` là lỗi xác thực và `mongoCode=13` là lỗi quyền. [Tùy chọn xác thực MongoDB](https://www.mongodb.com/docs/manual/reference/connection-string-options/#authentication-options)

Nếu `mongoError=MongoRuntimeError` ở `stage=connect` với template **Mongo Single Replica**, kiểm tra đoạn giữa `@` và `/` trong URI. Dùng giá trị đã phân giải của `MONGO_PRIVATE_URL` nếu nó trỏ đến đúng một `hostname.railway.internal:27017`. Với một node, URI một host đủ để driver khám phá replica set và tránh mục host rỗng như `,:27017` trong danh sách seed. Giữ `authSource=admin` khi dùng tài khoản admin của template. [Định dạng URI MongoDB](https://www.mongodb.com/docs/manual/reference/connection-string-formats/)

Dùng các giá trị demo đã chuẩn bị trong phần [MongoDB và biến môi trường](render.md#mongodb-và-biến-môi-trường) và khai báo trực tiếp ở **Variables** của Railway.

| Biến                   | Giá trị                                                                       |
| ---------------------- | ----------------------------------------------------------------------------- |
| `PORT`                 | `10000`                                                                       |
| `MONGODB_URI`          | URI MongoDB Atlas hoặc URI private của replica set trong cùng project Railway |
| `MONGODB_DB`           | `gym_uat_demo`                                                                |
| `JWT_ACCESS_SECRET`    | Chuỗi ngẫu nhiên ít nhất 32 byte                                              |
| `RETAIL_QUOTE_SECRET`  | Chuỗi ngẫu nhiên độc lập ít nhất 32 byte                                      |
| `RENDER_UAT_BOOTSTRAP` | `1` trong lần khởi tạo database demo mới                                      |
| `SEED_ADMIN_PHONE`     | Số điện thoại hợp lệ của tài khoản Admin demo                                 |
| `SEED_ADMIN_NAME`      | Ví dụ `Admin Demo`                                                            |
| `SEED_ADMIN_PASSWORD`  | Mật khẩu từ 12 đến 128 ký tự                                                  |

Nếu dùng tên miền riêng, điền thêm `FRONTEND_ORIGIN` bằng URL HTTPS đầy đủ của tên miền đó và bỏ dấu `/` cuối. [Biến mặc định của Railway](https://docs.railway.com/variables/reference)

## Gửi mã OTP từ Gmail trên Railway

App có thể dùng Gmail API qua HTTPS để gửi mã đăng ký và đặt lại mật khẩu trên Railway Hobby. Gmail API cần tài khoản gửi cấp quyền OAuth. [Railway về gửi email](https://docs.railway.com/networking/outbound-networking#email-delivery) · [Gmail API](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send)

1. Bật Gmail API trong Google Cloud và tạo OAuth client loại **Web application**. Nếu dùng OAuth Playground để lấy refresh token, thêm `https://developers.google.com/oauthplayground` vào **Authorized redirect URIs**, rồi bật **Use your own OAuth credentials** trong Playground. Đăng nhập bằng tài khoản Gmail gửi OTP, cấp scope `https://www.googleapis.com/auth/gmail.send` và đổi authorization code lấy refresh token. [OAuth Playground](https://developers.google.com/oauthplayground/)
2. Với OAuth app loại **External**, tạo token sau khi app chuyển sang **In production** nếu cần dùng lâu dài. Refresh token cho scope Gmail cấp ở chế độ **Testing** hết hạn sau 7 ngày. [Hạn refresh token của Google](https://developers.google.com/identity/protocols/oauth2#expiration)
3. Khi deploy phiên bản backend hỗ trợ Gmail API, đặt các biến sau trong **Variables** của service app. Nhập secret trực tiếp trên Railway. [Biến Railway](https://docs.railway.com/variables)

| Biến | Giá trị |
| --- | --- |
| `OTP_EMAIL_TRANSPORT` | `gmail-api` |
| `RESET_OTP_PEPPER` | Chuỗi ngẫu nhiên ít nhất 32 byte, khác `JWT_ACCESS_SECRET`. Giữ giá trị hiện có nếu OTP đã hoạt động |
| `GMAIL_FROM` | Địa chỉ Gmail đã cấp quyền ở bước 1 |
| `GMAIL_CLIENT_ID` | Client ID của OAuth app |
| `GMAIL_CLIENT_SECRET` | Client secret của OAuth app |
| `GMAIL_REFRESH_TOKEN` | Refresh token của tài khoản gửi |

Sau khi deploy, kiểm tra `/api/health/ready` trả `200`, yêu cầu mã đăng ký trả `202` và thư đến hộp thư người nhận. Nhập mã để xác nhận đăng ký. Nếu API trả `202` mà thư chưa đến, tìm `REGISTRATION_EMAIL_FAILED` trong Deploy Logs. `gmailStage` cho biết lỗi xảy ra ở bước lấy token (`token`) hay gửi thư (`send`).

## Xác minh lần đầu

1. Bấm **Deploy** và mở **Logs**. Sau khi log có `APPLICATION_STARTED`, mở `https://<tên-miền-railway>/api/health/ready` và kiểm tra HTTP 200.
2. Đăng nhập Admin, tải lại trực tiếp `/admin` và kiểm tra thông báo realtime.
3. Gỡ `RENDER_UAT_BOOTSTRAP` và ba biến `SEED_ADMIN_*` sau khi xác nhận Admin đã tạo, rồi redeploy và kiểm tra lại.

Nếu deployment **Active** mà domain trả HTTP 502, đối chiếu `host` và `port` trong log `APPLICATION_STARTED` với **Target Port** của domain. Trên Railway, app lắng nghe tại `0.0.0.0`. Mở dòng 502 trong **Network Logs → HTTP** để xem `response_details`, `upstream_address` và `upstream_errors`. [Railway HTTP 502](https://docs.railway.com/networking/troubleshooting/application-failed-to-respond) · [Các trường trong Network Logs](https://docs.railway.com/observability/railql/data-sources)

Nếu chuyển sang MongoDB private với database trống, khởi tạo demo mới. Nếu cần mang dữ liệu từ Atlas sang, sao lưu và thử restore trước khi đổi `MONGODB_URI`. [Runbook backup và restore](../docs/en07-runbook.md#5-backup-restore-và-migration-rehearsal)

## Nạp dữ liệu để test trên Railway

Sau khi nhánh nguồn của Railway có phiên bản chứa lệnh seed, mở **disciplined-wonder → Variables**. Giữ nguyên `MONGODB_DB` và `MONGODB_URI` của app. Lệnh pre-deploy chạy trong mạng private của Railway. [Railway Pre-Deploy Command](https://docs.railway.com/deployments/pre-deploy-command)

**Bổ sung dữ liệu trên database UAT đang dùng**

1. Đặt `UAT_FILL_SEED=ALLOW_DEMO_ONLY` và `UAT_FILL_PASSWORD` là mật khẩu riêng cho các tài khoản test (12–128 ký tự, khác mật khẩu Admin). Dùng `SEED_ADMIN_PHONE` và `SEED_ADMIN_PASSWORD` của Admin hiện có. Nếu cần giữ bộ biến khởi tạo riêng, đặt `SAMPLE_ADMIN_PHONE` và `SAMPLE_ADMIN_PASSWORD` để lệnh fill dùng khi đăng nhập.
2. Bấm **Deploy**. Log `UAT_FILL_SEEDED` ghi số bản ghi đã tạo. Bộ dữ liệu gồm 160 hội viên, 6 PT, 12 gói tập, lịch trong 3 tuần, giao dịch gói tập, các loại phiếu kho, đơn tại quầy và website, trả hàng, hoàn tiền và thông báo. Dữ liệu có nhãn `[UAT]` và giao dịch tiền mặt mô phỏng.
3. Đăng nhập bằng `UAT_FILL_PASSWORD` với một trong các số test `0912007001` (Hội viên), `0912007900` (Nhân viên), `0912007910` (PT). Thử đơn đang giữ hàng trong 24 giờ kể từ lúc nạp.
4. Khi thành công, gỡ `UAT_FILL_SEED`, `UAT_FILL_PASSWORD` và bộ biến Admin chỉ đặt cho seed. Nếu thấy `UAT_FILL_STOPPED`, xem `stage` và `apiCode` trong log. Xử lý lỗi rồi chạy lại với cùng Admin và mật khẩu test để tiếp tục. Nếu bộ dữ liệu đã hoàn tất, log trả `UAT_FILL_UNCHANGED`.

### Khởi tạo bản demo nhỏ và tri thức RAG

**Dữ liệu nghiệp vụ**

- Đặt `UAT_DEMO_SEED=ALLOW_DEMO_ONLY`. Dùng `SEED_ADMIN_PHONE`, `SEED_ADMIN_NAME` và `SEED_ADMIN_PASSWORD` của Admin demo hiện có. Nếu đã đổi mật khẩu Admin trong app, cập nhật giá trị tương ứng trên Railway.
- Tạo `DEMO_STAFF_PHONE`, `DEMO_TRAINER_PHONE` và `DEMO_MEMBER_PHONE` với ba số demo hợp lệ, khác nhau và khác số Admin. Tạo `DEMO_STAFF_PASSWORD`, `DEMO_TRAINER_PASSWORD`, `DEMO_MEMBER_PASSWORD` với mật khẩu riêng từ 12 đến 128 ký tự. Lưu mật khẩu để đăng nhập kiểm thử.
- Bấm **Deploy**. Log `UAT_DEMO_SEEDED` xác nhận đã tạo hội viên, gói Gym/PT, lịch và giao dịch mẫu. `UAT_DEMO_UNCHANGED` nghĩa là bộ demo đã có. Nếu thấy `UAT_DEMO_FRESH_DATABASE_REQUIRED` hoặc `UAT_DEMO_PARTIAL_REQUIRES_REVIEW`, kiểm tra dữ liệu hiện tại trước khi xử lý tiếp.

**Tri thức RAG**

- Đặt `UAT_CHATBOT_SEED=ALLOW_DEMO_ONLY`, `CHATBOT_ENABLED=true` và `GEMINI_API_KEY` bằng key của dự án Gemini. Chọn `CHATBOT_DAILY_BUDGET_USD` và `CHATBOT_TOTAL_BUDGET_USD` lớn hơn 0, ví dụ `0.25` và `1` cho bản demo. Đây là giới hạn tính trong app. Giữ `CHATBOT_VECTOR_INDEX` trống nếu dùng Mongo Single Replica. Giữ thông tin Admin hiện có cho thao tác publish. [Cài đặt Gemini API key](https://ai.google.dev/gemini-api/docs/api-key)
- Bấm **Deploy** và tìm `CHATBOT_KNOWLEDGE_PUBLISHED` trong log pre-deploy. Mở `/chatbot`, chọn luồng tư vấn và thử hỏi “Gợi ý lịch tập 3 buổi/tuần cho người mới”. Kiểm tra câu trả lời có nguồn tham chiếu. Lệnh publish giữ lại các bản đã công bố cùng model và kích thước embedding khi chạy lại. [Runbook chatbot](../docs/us69-chatbot-runbook.md)

Sau khi kiểm thử, bỏ `UAT_DEMO_SEED`, `UAT_CHATBOT_SEED` và các biến mật khẩu dùng riêng cho seed. Giữ cấu hình Gemini để chatbot tiếp tục trả lời.
