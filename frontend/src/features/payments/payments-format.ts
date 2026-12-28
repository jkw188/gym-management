// Tầng giao diện – hàm hỗ trợ: định dạng tiền, thời gian, tên người mua và câu báo lỗi thanh toán.
import { ApiError } from '../../api/client';
import { formatVnd } from '../../utils/money';
import { formatAsOf } from '../pt-bookings/pt-booking-format';
import { localPhone } from '../../utils/phone';

export const money = formatVnd;
export const timestamp = formatAsOf;
export const paymentError = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : "Không tải được dữ liệu. Vui lòng thử lại.";

// Chứng từ lưu người mua dạng chuỗi JSON {"fullName","memberCode","phone"} → hiện "Lê Minh An · HV-… · 0…".
// Chứng từ cũ có thể là chữ thường (không phải JSON) thì hiện nguyên văn.
export function buyerLabel(snapshot: string) {
  try {
    const buyer: unknown = JSON.parse(snapshot);
    if (buyer && typeof buyer === "object") {
      const values = buyer as Record<string, unknown>;
      const phone =
        typeof values.phone === "string" ? localPhone(values.phone) : undefined;
      const fields = [values.fullName, values.memberCode, phone].filter(
        (value): value is string => typeof value === "string",
      );
      if (fields.length) return fields.join(" · ");
    }
  } catch {
    /* Chứng từ cũ có thể là chữ thường. */
  }
  return snapshot;
}
