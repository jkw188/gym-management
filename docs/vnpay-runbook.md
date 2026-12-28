# US-68 — Runbook VNPAY Sandbox: nghiệm thu, đối soát, rollback

Tài liệu vận hành cho bước 11 của US-68. Chỉ dùng **VNPAY Sandbox** (`sandbox.vnpayment.vn`); backend từ chối mọi URL khác (TC24).

**Trạng thái: chưa nghiệm thu.**

- Phần tự động đã có test bằng mock: `us68-*.integration-spec.ts`, kể cả hai instance chung replica set (`us68-vnpay-multi-instance`).
- TC20 (callback Sandbox thật) và TC23 (REFUND thật) chỉ được ghi Done khi có bằng chứng theo mục 6.

## 1. Chuẩn bị (làm một lần)

| Việc                | Cách làm                                                                                                                              | Ghi chú                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Merchant test       | Đăng ký tại sandbox.vnpayment.vn, nhận email có `vnp_TmnCode` và `vnp_HashSecret`.                                                    | **Không** commit, không dán vào chat/issue/ảnh chụp.                                                                          |
| `.env` cá nhân      | Chép `backend/.env.example` → `backend/.env`, điền `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`. Các URL cổng giữ nguyên Sandbox.            | `.env` đã bị git ignore.                                                                                                      |
| MongoDB replica set | Backend cần transaction nên Mongo phải chạy replica set (một node cũng được).                                                         | Thiếu replica set thì app dừng khi khởi động.                                                                                 |
| Index + migration   | Sao lưu (`mongodump`) rồi chạy `cd backend; npm run ensure-indexes`.                                                                  | Tạo index `payment_attempts`, `gateway_reconciliation_cases`, `refund_gateway_attempts`, đổi index payments sang bản APPLIED. |
| Tunnel HTTPS        | `cloudflared tunnel --url http://localhost:3000` hoặc `ngrok http 3000`. Ghi lại URL https được cấp.                                  | VNPAY chỉ gọi IPN tới URL công khai HTTPS.                                                                                    |
| Đăng ký IPN URL     | Trên trang quản trị merchant Sandbox, khai báo IPN URL = `https://<tunnel>/api/payments/vnpay/ipn`.                                   | URL tunnel đổi mỗi lần chạy lại → phải khai báo lại.                                                                          |
| Return URL          | `VNPAY_RETURN_URL=https://<tunnel>/api/payments/vnpay/return`; `VNPAY_FRONTEND_RESULT_URL=http://localhost:5173/member/vnpay-result`. | Return chỉ chuyển trang + hỏi QUERYDR, không quyết định đã thu (F04).                                                         |

## 2. Chạy hai instance trên cùng replica set

Mục đích: kiểm DoD "hai app instance không mất receipt hoặc áp dụng hai lần".

```powershell
cd backend; npm run build
# Cửa sổ 1 – instance A (nhận IPN qua tunnel)
$env:PORT = '3000'; npm run start:prod
# Cửa sổ 2 – instance B (cùng .env, cùng MONGODB_URI/MONGODB_DB)
$env:PORT = '3001'; npm run start:prod
# Cửa sổ 3 – frontend
cd ../frontend; npm run dev
```

- Cả hai instance đều chạy worker đối soát 30 giây/lần. `claimForReconcile` bảo đảm một attempt chỉ được một instance hỏi trong mỗi lượt.
- Có thể trỏ tunnel lần lượt sang 3000 rồi 3001 hoặc gửi lại IPN (mục 4.3) để thấy IPN trùng không tạo payment thứ hai.

## 3. Kịch bản nghiệm thu thủ công

### 3.1 TC20 – thanh toán Sandbox thật

1. Đăng nhập Member, mua một gói (`/member/service-registrations`) → "Xem hướng dẫn thanh toán" → **Thanh toán qua VNPAY (Sandbox)**.
2. Trên trang VNPAY chọn ngân hàng NCB, dùng **thẻ test NCB** ghi trên trang hướng dẫn Sandbox của VNPAY (số thẻ, tên chủ thẻ, ngày phát hành, OTP). Không dùng thẻ thật.
3. Sau khi trả, trình duyệt về `/member/vnpay-result?attempt=<id>`. Trang hiện "Đang xác minh" rồi "Thanh toán thành công" khi backend đã nhận IPN hoặc QUERYDR.
4. Kiểm DB (mongosh), mục 5. Kỳ vọng: đúng **một** payment `method: 'VNPAY'`, `allocation_status: 'APPLIED'`, `verified_actor_type: 'SYSTEM'`, `provider_transaction_no` trùng mã giao dịch VNPAY trên trang quản trị Sandbox; transaction `SETTLED`.
5. Lặp lại cho: gia hạn (RENEW), nâng cấp (UPGRADE), đơn WEBSITE (`/member/orders`).

### 3.2 TC23 – hoàn tiền Sandbox thật

1. Tạo nghĩa vụ hoàn của payment VNPAY: hủy yêu cầu sau khi đã mở cổng rồi mới trả (tiền muộn → refund `LATE_GATEWAY_PAYMENT`), hoặc hủy đơn WEBSITE đã trả VNPAY.
2. Staff gọi `POST /api/refunds/:id/vnpay-refund` (header `Idempotency-Key` là UUID v4).
3. Kết quả:
   - `status: SUCCEEDED` → refund `SUCCEEDED`, `method: 'VNPAY'`; báo cáo dòng tiền tính "Hoàn" ở nhóm VNPay.
   - `FAILED` (ví dụ merchant test **chưa được cấp quyền REFUND**) → ghi rõ trong bằng chứng là "phần tích hợp REFUND còn chặn" (F13). Nghĩa vụ được chi tay theo US-46 (D26).
   - `PENDING`/`UNKNOWN` → **không** chi tay, không gửi lệnh mới; xử lý theo mục 4.4.

## 4. Đối soát khi có sự cố

| Tình huống                                        | Thấy ở đâu                                                                        | Làm gì                                                                                                                                                                                    |
| ------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1 IPN không đến (tunnel tắt, URL chưa khai báo) | Attempt `UNKNOWN`/`PENDING`, `reconciliation_state: SCHEDULED`                    | Worker tự hỏi QUERYDR sau 1, 5, 15 phút. Staff có thể bấm **Đối soát** ở `/staff/payment-attempts` (hoặc `/admin/payment-attempts`).                                                      |
| 4.2 Hết 3 lần hỏi                                 | `reconciliation_state: MANUAL`, nhãn "Cần xử lý tay"                              | Tra giao dịch theo `merchant_ref` (= `vnp_TxnRef`) trên trang quản trị Sandbox. Bấm Đối soát lại khi cổng đã có kết quả. Không sửa tay payment/transaction trong DB.                      |
| 4.3 IPN gửi lặp                                   | Log `RspCode 02`                                                                  | Bình thường: receipt đã ghi, không tạo payment thứ hai (TC09).                                                                                                                            |
| 4.4 Lệnh REFUND `PENDING`/`UNKNOWN`               | `refund_gateway_attempts.status`                                                  | Không gửi lệnh mới (sẽ 409 `REFUND_IN_PROGRESS`), không chi tay. Tra kết quả hoàn trên trang quản trị Sandbox, ghi kết luận vào bằng chứng; cập nhật trạng thái lệnh chỉ khi đã xác minh. |
| 4.5 Case OPEN                                     | `gateway_reconciliation_cases` (AMOUNT_MISMATCH, LATE_PAYMENT, MISSING_PAY_DATE…) | Hiện trong hàng đợi đối soát. Tiền muộn/thừa đã có refund PENDING → hoàn qua cổng (mục 3.2).                                                                                              |

## 5. Lệnh kiểm DB (mongosh)

```js
// Lần thanh toán và payment của một transaction
db.payment_attempts.find(
  { transaction_id: ObjectId("<transactionId>") },
  { merchant_ref: 1, status: 1, reconciliation_state: 1, reconcile_count: 1 },
);
db.payments.find(
  { transaction_id: ObjectId("<transactionId>") },
  {
    method: 1,
    amount: 1,
    allocation_status: 1,
    verified_actor_type: 1,
    provider_transaction_no: 1,
    reference: 1,
  },
);
// Không được có transaction nào có 2 payment APPLIED
db.payments.aggregate([
  { $match: { status: "SUCCEEDED", allocation_status: "APPLIED" } },
  { $group: { _id: "$transaction_id", n: { $sum: 1 } } },
  { $match: { n: { $gt: 1 } } },
]);
// Lệnh hoàn qua cổng của một refund
db.refund_gateway_attempts.find(
  { refund_id: ObjectId("<refundId>") },
  { status: 1, amount: 1, provider_response_code: 1, created_at: 1 },
);
```

## 6. Ghi bằng chứng

Lưu trong thư mục bằng chứng của nhóm (không commit ảnh có thông tin merchant). Mỗi lần chạy một dòng:

| Ngày giờ | TC   | Instance nhận IPN | attemptId | Mã GD VNPAY | Kết quả UI | Kết quả DB (mục 5) | Ảnh/log | Ghi chú (mock hay cổng thật)     |
| -------- | ---- | ----------------- | --------- | ----------- | ---------- | ------------------ | ------- | -------------------------------- |
|          | TC20 |                   |           |             |            |                    |         | Cổng thật                        |
|          | TC23 |                   |           |             |            |                    |         | Cổng thật / bị chặn quyền REFUND |

Quy tắc: che `vnp_SecureHash`, `HashSecret`, token đăng nhập trong ảnh/log; ghi rõ "mock" hay "cổng thật" (TC23).

## 7. Migration và rollback

- Migration nằm trong `npm run ensure-indexes` (`gateway-payments-migration.ts`). Thứ tự: backup → kiểm trùng → backfill payment cũ `APPLIED`/`USER` → tạo index mới → bỏ index cũ. Chạy lại nhiều lần không đổi dữ liệu; gặp trùng thì **dừng**, không tự xóa.
- Rollback về code trước US-68:
  1. Tắt VNPAY: để trống `VNPAY_TMN_CODE`/`VNPAY_HASH_SECRET` (API trả 503 `VNPAY_NOT_CONFIGURED`, UI ẩn nút).
  2. Nếu đã có payment `UNAPPLIED` hoặc refund `LATE/EXCESS_GATEWAY_PAYMENT` → **dừng**, đối soát và hoàn xong trước (index cũ không tạo được, code cũ không hiểu các refund này).
  3. Tạo lại index cũ `payments_succeeded_transaction_unique` (`{ transaction_id: 1 }`, unique, partial `{ status: 'SUCCEEDED' }`), triển khai lại code cũ. Field mới để nguyên; collection `payment_attempts`, `gateway_reconciliation_cases`, `refund_gateway_attempts` giữ lại làm lịch sử.
