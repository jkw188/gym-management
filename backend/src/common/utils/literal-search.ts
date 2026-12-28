// Hàm dùng chung: đổi từ khóa thành biểu thức tìm kiếm; ký tự đặc biệt như * hay . được coi là chữ thường.
export function literalSearch(query: string | undefined) {
  const text = query?.trim();
  return text
    ? new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
    : undefined;
}
