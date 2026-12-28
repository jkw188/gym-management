// Kiểm thử giao diện: isValidPhone nhận/loại số điện thoại giống backend.
import { expect, it } from "vitest";
import { isValidPhone, localPhone } from "./phone";

it.each([
  "0912345678",
  "+84912345678",
  "84912345678",
  "(091) 234 5678",
  "091.234.5678",
])("nhận %s", (phone) => {
  expect(isValidPhone(phone)).toBe(true);
});
it.each([
  "",
  "abc",
  "123",
  "091234567",
  "(0912345678",
  "()0912345678",
  "0912345678x",
])('loại "%s"', (phone) => {
  expect(isValidPhone(phone)).toBe(false);
});
it("đổi +84… về 0…, số nước khác giữ nguyên", () => {
  expect(localPhone("+84912345678")).toBe("0912345678");
  expect(localPhone("0912345678")).toBe("0912345678");
  expect(localPhone("+12025550123")).toBe("+12025550123");
});
