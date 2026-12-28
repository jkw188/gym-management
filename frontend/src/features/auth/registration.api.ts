// Tầng giao diện – gọi API: hai endpoint đăng ký có OTP email của US-01 (bước 1 gửi mã, bước 2 xác nhận).
import { apiClient } from "../../api/client";

// US-01-TC21: bước 1 chỉ gửi họ tên, số điện thoại, email – không có password.
export interface RequestCodeInput {
  fullName: string;
  phone: string;
  email: string;
}
export interface RequestCodeResult {
  challenge: string;
  expiresInSeconds: number;
}

// US-01-TC21: bước 2 gửi lại thông tin bước 1 + password + challenge (từ bước 1) + otp (trong thư).
export interface RegisterInput extends RequestCodeInput {
  password: string;
  challenge: string;
  otp: string;
}
export interface RegisterResult {
  id: string;
  nextAction: "LOGIN";
}

export const registrationApi = {
  // publicPost gửi đúng một lần; không gắn access token, không khôi phục phiên rồi gửi lại POST (US-01-TC13).
  requestCode(input: RequestCodeInput) {
    return apiClient.publicPost<RequestCodeResult>(
      "/auth/register/request-code",
      input,
    );
  },
  register(input: RegisterInput) {
    return apiClient.publicPost<RegisterResult>("/auth/register", input);
  },
};
