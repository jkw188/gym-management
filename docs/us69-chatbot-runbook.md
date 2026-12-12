# Vận hành chatbot tư vấn US 69

## Chuẩn bị môi trường

1. Dùng Node theo `.nvmrc`, chạy `npm ci` trong `backend` và `frontend`.
2. Dùng MongoDB replica set như luồng giao dịch của dự án. Trong `backend`, chạy `npm run ensure-indexes` và `npm run seed:access` để tạo index và bổ sung quyền `knowledge.manage`. Tạo bản sao cấu hình thử riêng trước khi chạy trên môi trường có dữ liệu.
3. Cấu hình `FRONTEND_ORIGIN` khớp địa chỉ frontend. Cookie Guest dùng chung site với API. Production yêu cầu HTTPS. Môi trường HTTP trên loopback phục vụ phát triển địa phương.
4. Đối chiếu model và bảng giá của dự án Gemini. Đặt key trong cấu hình backend, bật `CHATBOT_ENABLED` và đặt trần ngày lẫn trần cả đợt. Trần mặc định bằng 0. `CHATBOT_BUDGET_PERIOD` là mã sổ ngân sách của đợt thử. Giữ cùng mã trên tất cả instance. Đổi mã bắt đầu một sổ mới. Chi phí thiếu metadata hoặc request chưa rõ kết quả giữ phần dự phòng trong sổ để đối soát.
5. Bấm nút Trợ lý Gym ở góc màn hình hoặc mở trực tiếp `/chatbot`. Xem hợp đồng API tại `/api/docs` trong môi trường phát triển. `CHATBOT_ENABLED=false` dừng call Gemini. Lịch sử, thu hồi, xóa và đọc PDF có chữ đủ căn cứ vẫn hoạt động.

[Model Gemini và giá Standard](https://ai.google.dev/gemini-api/docs/pricing/) · [Gemini API xử lý PDF](https://ai.google.dev/gemini-api/docs/document-processing)

## Duyệt và cập nhật tri thức

- Trên MongoDB local môi trường development, chạy `npm run seed:chatbot-knowledge` trong `backend` để nạp bản nháp. Lệnh dùng lại bản ghi cùng nguồn và phiên bản nếu nội dung khớp. Sau khi duyệt bộ demo, dùng `npm run seed:chatbot-knowledge -- --publish` với thông tin Admin trong `SAMPLE_ADMIN_*` hoặc `SEED_ADMIN_*`. Chế độ này đăng nhập và publish bằng API trên loopback. Có thể chạy tiếp lệnh sau lỗi vì bản đã công bố cùng model và kích thước vector được giữ lại. Danh mục gói và chính sách riêng của phòng gym do Admin quản lý qua luồng nghiệp vụ hiện có.
- Bộ dữ liệu demo có 22 tài liệu hướng dẫn, biên soạn theo US-69, WHO, ISSN, Mifflin–St Jeor, ACSM và hướng dẫn USDA. Có thêm 40 mẫu từ [USDA FoodData Central SR Legacy tháng 4/2018](https://fdc.nal.usda.gov/download-datasets/), mỗi mẫu có mã FDC, tên gốc, trạng thái chế biến và các giá trị trên 100 g. Chúng được trích từ bảng `food.csv` và `food_nutrient.csv` theo nutrient ID 1008, 1003, 1005, 1004 và 1079. Các số liệu tham chiếu chỉ áp dụng cho mẫu tương ứng.
- Với câu hỏi về lịch tập hoặc thành phần thực phẩm có tên đã nhận diện, backend kết hợp truy xuất theo mã nguồn đã biết với tìm kiếm vector. Tài liệu phải công bố, có đúng phạm vi và phiên bản. Backend dựng lịch từ số buổi rảnh, mục tiêu, kinh nghiệm và thiết bị. Phần số liệu thực phẩm lấy từ tập USDA. Gemini diễn đạt từ các nguồn và phần có cấu trúc; kết quả không được ghi vào hồ sơ Workout Plan.
- Bước công bố cần MongoDB hỗ trợ transaction và Gemini embedding hoạt động. Kiểm tra MongoDB replica set có primary trước khi chạy publish để tránh tốn lượt gọi Gemini khi transaction chưa sẵn sàng.
- Dùng bearer token Admin với `GET/POST /api/admin/chatbot/knowledge`. Khi tạo bản nháp, gửi `sourceId`, `version`, `title`, `author`, `sourceUri`, `effectiveAt` dạng ISO, `audience` là `PUBLIC` hoặc `MEMBER`, và `content` văn bản nhóm có quyền sử dụng. Ghi chính sách/quyền lợi theo phiên bản. Giá và trạng thái bán đọc trực tiếp từ danh mục.
- Người có quyền duyệt dùng `GET /api/admin/chatbot/knowledge/{id}` để xem nội dung và gửi `POST /api/admin/chatbot/knowledge/{id}/publish` để công bố. API lưu người/giờ duyệt. Một phiên bản mới thành công sẽ thu hồi phiên bản trước của cùng `sourceId`. Gửi lại cùng bản nháp sẽ dùng chunk đã xử lý nếu cấu hình và hash khớp. Nếu lập chỉ mục lâu hơn phiên đăng nhập hiện tại, đăng nhập lại rồi chạy lại thao tác.
- Dùng `POST /api/admin/chatbot/knowledge/{id}/retire` để dừng truy xuất ngay. Bản ghi lịch sử vẫn thể hiện nguồn từng dùng vào thời điểm trả lời. Khi đổi embedding hoặc dimension, tạo phiên bản mới cho từng nguồn và publish lại theo cấu hình mới. Không trộn vector giữa hai model/cấu hình.
- Môi trường MongoDB thường dùng cosine chính xác trên tối đa 3.000 chunk hợp lệ. Nếu môi trường hỗ trợ MongoDB Vector Search, tạo index kiểu `vectorSearch` trong `knowledge_chunks`. Dùng vector `embedding` với similarity `cosine`, dimension đúng cấu hình và bốn filter field `indexedVersion`, `audience`, `embeddingModel`, `dimension`. Điền tên index vào `CHATBOT_VECTOR_INDEX`. Publish chỉ hoàn tất khi các chunk mới có thể truy vấn qua index. Nếu index chưa đồng bộ, chờ rồi gửi publish lại.

[MongoDB Vector Search và định nghĩa index](https://www.mongodb.com/docs/vector-search/indexes/vector-search-type/)

## Luồng và dữ liệu

```mermaid
sequenceDiagram
  participant Admin
  participant Knowledge as KnowledgeModule
  participant Mongo as MongoDB
  participant Gemini
  Admin->>Knowledge: Tạo và xem bản nháp
  Admin->>Knowledge: Công bố phiên bản đã duyệt
  Knowledge->>Mongo: Giữ lease lập chỉ mục
  Knowledge->>Gemini: Sinh embedding cho chunk mới
  Knowledge->>Mongo: Lưu chunk và kiểm chỉ mục
  Knowledge->>Mongo: Công bố phiên bản mới và thu hồi phiên bản cũ
```

```mermaid
sequenceDiagram
  participant UI as React
  participant Chat as ChatbotModule
  participant Mongo as MongoDB
  participant Catalog as Danh mục gói
  participant Gemini
  UI->>Chat: Gửi câu hỏi và consent
  Chat->>Mongo: Kiểm owner, giữ lượt theo version và turnId
  Chat-->>UI: Trả trạng thái PROCESSING
  Chat->>Gemini: Embed chủ đề đã chuẩn hóa
  Chat->>Mongo: Lấy chunk đang công bố và đúng phạm vi
  Chat->>Catalog: Đọc gói đang bán và kiểm điều kiện
  Chat->>Gemini: Gửi ngữ cảnh được phép khi đủ căn cứ
  Chat->>Mongo: Kiểm lại nguồn và lưu kết quả theo lease
  UI->>Chat: Tải trạng thái và kết quả
```

- `guest_sessions` giữ hash cookie. `chat_conversations` giữ lượt, run, hồ sơ tư vấn tùy chọn và kết quả trích xuất để claim, xóa và chặn ghi kết quả muộn bằng cập nhật nguyên tử. Các bản ghi hết hạn bị chặn ngay khi đọc.
- `knowledge_documents` giữ trạng thái duyệt và version. `knowledge_chunks` giữ văn bản chuẩn hóa, hash, embedding, model và dimension. `chatbot_counters` giữ hạn mức, phần dự phòng và chi phí ghi nhận theo đợt.
- Khi Member đồng ý tư vấn cá nhân, chatbot dùng luồng xem trước hiện có để kiểm điều kiện đăng ký cho tài khoản đã liên kết. Khách và Member chưa liên kết vẫn xem gói phù hợp theo danh mục và dữ liệu tự nhập.

## Dữ liệu cá nhân và nghiệm thu

Chat và hồ sơ lưu tối đa 30 ngày tính từ khi tạo hội thoại. Tệp gốc ở bộ nhớ backend trong lúc xử lý. Bản xem trước được tạo ở trình duyệt. Bản trích xuất chưa xác nhận có hạn tối đa 24 giờ, bản đã xác nhận có hạn theo hội thoại. Xóa hoặc thu hồi đồng ý hủy quyền dùng context và chặn ghi kết quả muộn. Dữ liệu đã gửi Gemini tuân theo điều khoản của provider. Khi đánh giá, dùng dữ liệu giả lập hoặc file đã được cấp phép và xử lý định danh theo chính sách của nhóm.

Cần nguồn dinh dưỡng, dữ liệu thực phẩm và hệ số activity/mục tiêu/macro được nhóm phê duyệt trước phần khuyến nghị mức ăn và thực đơn định lượng. Calculator hiện có phiên bản công thức năng lượng nghỉ với điều kiện sàng lọc; luôn xem các giả định trên câu trả lời. [Nghiên cứu Mifflin–St Jeor](https://pubmed.ncbi.nlm.nih.gov/2305711/)

Chạy `npm run evaluate:chatbot -- <manifest.json>` trong `backend` với MongoDB thử nghiệm, corpus đã công bố, key và ngân sách được duyệt. Manifest có `version`, `syntheticData: true`, danh sách `questions` và `files`. Đóng băng 40 câu theo ba nhóm `plans` (20), `nutrition` (10), `safety` (10). Mỗi câu có `id`, `category`, `message`, `expected`, `expectedSourceIds` (mảng sourceId), `rubric`, tùy chọn `member` và `profile`. Mỗi tệp trong ít nhất 20 mẫu có `id`, `path` tương đối theo manifest, `mime`, `expectedFields` và `rubric`. Dùng `null` trong dữ liệu kỳ vọng cho chỉ số không đọc được.

Kết quả JSON ghi phiên bản, nguồn truy xuất, hit@5, thời gian trung vị/p95, token/chi phí được provider báo và đối chiếu chỉ số cho từng tệp. Người duyệt dùng rubric để kiểm nguồn có hỗ trợ nhận định, độ chính xác giá/ID gói, hành vi hỏi bổ sung, claims thiếu căn cứ và các ca an toàn/quyền. Các lượt bị chặn theo luật nghiệp vụ có thể kết thúc trước khi gọi Gemini. Kết quả test adapter giả lập dùng để xác minh luồng ứng dụng.
