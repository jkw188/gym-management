// Tầng giao diện – hàm dùng chung: đổi ngày server trả "2026-12-23" thành "23/12/2026" cho người dùng đọc.
// Chỉ đổi thứ tự chữ số, không tính toán; giá trị trống hoặc không đúng dạng ngày thì giữ nguyên.
export const formatDay = (day: string | null | undefined) =>
  (day ?? "").replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
