// Tầng giao diện – hàm dùng chung: kiểm tra và hiển thị số điện thoại.
// Cùng luật với normalizePhone của backend; server vẫn là nơi quyết định cuối cùng.
export function isValidPhone(value: string): boolean {
  if (!/^[+\d\s.()-]+$/.test(value)) return false;
  // Dấu ngoặc phải đủ cặp, không lồng nhau và không rỗng.
  let depth = 0;
  for (const char of value) {
    if (char === '(' && ++depth > 1) return false;
    if (char === ')' && --depth < 0) return false;
  }
  if (depth !== 0 || /\(\s*\)/.test(value)) return false;
  // Đổi 09… hoặc 849… về dạng +849… rồi kiểm tra độ dài.
  let phone = value.replace(/[\s.()-]/g, '');
  if (/^0\d{9,10}$/.test(phone)) phone = `+84${phone.slice(1)}`;
  else if (/^84\d{9,10}$/.test(phone)) phone = `+${phone}`;
  return /^\+[1-9]\d{7,14}$/.test(phone);
}

// Từ khóa tìm hội viên: server lưu số dạng +84987… nên gõ dở "0987" sẽ không khớp. Bỏ số 0 đầu để tìm "987".
// Số đủ 10–11 chữ số thì giữ nguyên, server tự đổi sang +84. Chữ (tên, mã hội viên) cũng giữ nguyên.
export function memberSearchTerm(value: string): string {
  const digits = value.trim().replace(/[\s.-]/g, '');
  return /^0\d{1,8}$/.test(digits) ? digits.slice(1) : value;
}

// Server lưu dạng +84…; người Việt quen đọc dạng 0…
export function localPhone(value: string): string {
  return value.startsWith('+84') ? `0${value.slice(3)}` : value;
}
