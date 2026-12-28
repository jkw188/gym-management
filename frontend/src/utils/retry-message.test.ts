// Kiểm thử giao diện: câu chờ thử lại không bị lặp chữ.
import { expect, it } from "vitest";
import { retryMessage } from "./retry-message";

it.each([
  "Quá nhiều lần đăng nhập. Vui lòng thử lại sau",
  "Quá nhiều lần đăng nhập.",
  "Quá nhiều lần đăng nhập",
])('"%s"', (message) => {
  expect(retryMessage(message, 41)).toBe(
    "Quá nhiều lần đăng nhập. Vui lòng thử lại sau 41 giây.",
  );
});
