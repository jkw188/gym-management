// Hàm dùng chung: tạo lỗi trùng số điện thoại/email và lỗi dữ liệu đã bị người khác sửa.
import { ApplicationError } from '../../common/errors/application-error';
import { isDuplicateKey } from '../../common/http/http-error.filter';

// Tạo lỗi trùng số điện thoại hoặc email, chỉ rõ ô bị trùng.
export function duplicateIdentifier(field: "phone" | "email") {
  const message = field === "phone" ? "Số điện thoại đã tồn tại" : "Email đã tồn tại";
  return new ApplicationError(409, field === "phone" ? "PHONE_ALREADY_EXISTS" : "EMAIL_ALREADY_EXISTS", message, [{ field, message }]);
}

// Lỗi trùng khóa của MongoDB thì đổi thành lỗi dễ hiểu, lỗi khác thì ném lại như cũ.
export function rethrowDuplicate(error: unknown): never {
  if (isDuplicateKey(error) && typeof error === "object" && error !== null && "keyPattern" in error) {
    // keyPattern cho biết index nào bị trùng, từ đó biết là trùng số điện thoại hay email.
    const pattern = error.keyPattern;
    if (pattern && typeof pattern === "object") {
      if ("phone" in pattern) throw duplicateIdentifier("phone");
      if ("email" in pattern) throw duplicateIdentifier("email");
    }
  }
  throw error;
}

// Lỗi 409: tài khoản đã bị người khác sửa sau khi mở form.
export function versionConflict() {
  return new ApplicationError(409, "VERSION_CONFLICT", "Tài khoản đã thay đổi. Hãy tải lại trước khi sửa tiếp.");
}
