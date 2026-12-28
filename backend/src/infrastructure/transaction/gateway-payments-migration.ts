// Tầng dữ liệu (migration) – US-68 bước 2: chuyển payments cũ sang mô hình APPLIED/UNAPPLIED trước khi bật thanh toán VNPAY.
// Chạy trong `npm run ensure-indexes` (scripts/admin.cjs), TRƯỚC ensureFinancialIntegrity. Chạy lại nhiều lần không đổi dữ liệu.
//
// Thứ tự: (0) backup  (1) kiểm trùng  (2) backfill  (3) tạo index mới  (4) bỏ index cũ.
// (0) Backup trước khi chạy: `npm run uat -- backup` (UAT) hoặc mongodump (máy dev).
// Rollback (quay lại code trước US-68):
//   - Nếu đã có payment SUCCEEDED + UNAPPLIED thì DỪNG, đối soát tay trước (index cũ sẽ không tạo được).
//   - Tạo lại index cũ { transaction_id: 1 } unique, partial { status: 'SUCCEEDED' }, tên payments_succeeded_transaction_unique.
//   - Triển khai lại code cũ. Field mới (allocation_status, verified_actor_type…) để nguyên, code cũ bỏ qua.
import { Connection } from 'mongoose';
import { FINANCIAL_INDEXES, hasFinancialIndex } from './financial-integrity';

const OLD_INDEX_NAME = "payments_succeeded_transaction_unique";
const NEW_INDEX_NAME = "payments_applied_transaction_unique";

// Nâng cấp dữ liệu khoản thu cũ cho thanh toán qua cổng. Gặp dữ liệu trùng thì dừng, không tự xóa.
export async function migrateGatewayPayments(
  connection: Connection,
): Promise<void> {
  const payments = connection.collection("payments");

  // (1) US-68-TC14: kiểm trùng. Payment SUCCEEDED cũ (chưa có allocation_status) sẽ thành APPLIED,
  // nên một transaction có từ 2 payment như vậy thì index mới không tạo được. Dừng lại, KHÔNG tự xóa trùng.
  const duplicates = await payments
    .aggregate([
      // null trong $in khớp cả dòng chưa có field allocation_status (payment cũ).
      {
        $match: {
          status: "SUCCEEDED",
          allocation_status: { $in: ["APPLIED", null] },
        },
      },
      { $group: { _id: "$transaction_id", count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 1 },
    ])
    .toArray();
  // Dùng chung mẫu lỗi EN-02 "EN02_DUPLICATE_DATA: <collection>/<index>" để scripts/admin.cjs in đúng mã và lý do.
  if (duplicates.length > 0)
    throw new Error(`EN02_DUPLICATE_DATA: payments/${NEW_INDEX_NAME}`);

  // (2) US-68-TC19: backfill. Payment SUCCEEDED cũ đều do nhân viên xác nhận và đã dùng để trả giao dịch.
  // Chỉ gán field còn thiếu; payment PENDING/FAILED giữ nguyên.
  await payments.updateMany(
    { status: "SUCCEEDED", allocation_status: { $exists: false } },
    { $set: { allocation_status: "APPLIED" } },
  );
  await payments.updateMany(
    { status: "SUCCEEDED", verified_actor_type: { $exists: false } },
    { $set: { verified_actor_type: "USER" } },
  );

  // (3) Tạo index mới (định nghĩa lấy từ FINANCIAL_INDEXES để chỉ có một nơi khai báo).
  const newIndex = FINANCIAL_INDEXES.find(
    (item) =>
      item.collection === "payments" && item.index.name === NEW_INDEX_NAME,
  )!.index;
  if (!(await hasFinancialIndex(connection, "payments", newIndex))) {
    await payments.createIndexes([
      { ...newIndex, collation: { locale: "simple" } },
    ]);
  }

  // (4) US-68-TC14: chỉ bỏ index cũ SAU KHI index mới đã có, để không lúc nào thiếu ràng buộc.
  const indexNames = (await payments.indexes()).map((index) => index.name);
  if (indexNames.includes(OLD_INDEX_NAME))
    await payments.dropIndex(OLD_INDEX_NAME);
}
