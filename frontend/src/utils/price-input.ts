// Tầng giao diện – hàm dùng chung cho ô nhập giá: đổi câu báo sai định dạng chung chung của trình duyệt
// thành câu dễ hiểu. Dùng: <input pattern="…" {...priceInputProps} />.
import type { FormEvent } from 'react';

export const priceInputProps = {
  onInvalid: (event: FormEvent<HTMLInputElement>) =>
    event.currentTarget.setCustomValidity(
      "Giá phải là số ≥ 0, chỉ gồm chữ số (tối đa 12 chữ số).",
    ),
  // Gõ lại thì xóa câu báo cũ để trình duyệt kiểm tra lại từ đầu.
  onInput: (event: FormEvent<HTMLInputElement>) =>
    event.currentTarget.setCustomValidity(""),
};
