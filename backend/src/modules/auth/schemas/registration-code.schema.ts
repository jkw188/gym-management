// Tầng dữ liệu: cấu trúc collection registration_codes, mỗi record là một mã OTP đăng ký gửi về email (US-01-F03, F05).
// Không lưu OTP hay challenge thô: chỉ lưu token_hash (HMAC) và challenge_hash (SHA-256), đều là hex64 chữ thường.
import { Schema, Types } from "mongoose";

export interface RegistrationCode {
  _id: Types.ObjectId;
  id: Types.ObjectId;
  email: string;
  phone: string;
  challenge_hash: string;
  token_hash: string;
  attempts: number;
  expires_at: Date;
  used_at?: Date;
  invalidated_at?: Date;
  created_at: Date;
}

// US-01-TC14 (spec 1.1a): hash là hex 64 ký tự chữ thường, đúng dạng đầu ra SHA-256/HMAC-SHA256 của common/security/otp.ts.
const HEX64 = /^[a-f0-9]{64}$/;

export const RegistrationCodeSchema = new Schema<RegistrationCode>(
  {
    // Giống password_resets: id bắt buộc, không đổi và luôn bằng _id.
    id: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
      default: function () {
        return this._id;
      },
      validate: function (value: Types.ObjectId) {
        return value.equals(this._id);
      },
    },
    // Email và phone lúc gửi mã; bước xác nhận phải gửi đúng hai giá trị này (US-01-F04).
    email: { type: String, required: true, maxlength: 190 },
    phone: { type: String, required: true, maxlength: 20 },
    challenge_hash: { type: String, required: true, match: HEX64 },
    token_hash: { type: String, required: true, match: HEX64 },
    // Int32 không nhận số lẻ như 1.5 (US-01-TC14). Mongoose không áp `min` cho kiểu Int32,
    // nên chặn số âm bằng validate.
    attempts: {
      type: Schema.Types.Int32,
      required: true,
      default: 0,
      validate: {
        validator: (value: number) => value >= 0,
        message: "attempts không được âm",
      },
    },
    expires_at: { type: Date, required: true },
    used_at: { type: Date },
    invalidated_at: { type: Date },
    created_at: { type: Date, required: true },
    // strict 'throw': field lạ (ví dụ otp thô) làm lệnh ghi bị từ chối, không lặng lẽ lưu vào DB (US-01-TC14).
  },
  {
    collection: "registration_codes",
    id: false,
    versionKey: false,
    strict: "throw",
  },
);

RegistrationCodeSchema.index(
  { id: 1 },
  { unique: true, name: "registration_codes_id_unique" },
);
RegistrationCodeSchema.index(
  { challenge_hash: 1 },
  { unique: true, name: "registration_codes_challenge_hash_unique" },
);
RegistrationCodeSchema.index(
  { token_hash: 1 },
  { unique: true, name: "registration_codes_token_hash_unique" },
);
// Tìm các mã của một email theo thời gian: dùng cho cooldown, giới hạn gửi và vô hiệu mã cũ khi gửi lại (US-01-F03).
RegistrationCodeSchema.index(
  { email: 1, created_at: 1 },
  { name: "registration_codes_email_created" },
);
// TTL chỉ dọn rác trễ 1 ngày sau khi hết hạn; hạn mã do service kiểm theo expires_at, không dựa vào TTL.
RegistrationCodeSchema.index(
  { expires_at: 1 },
  { expireAfterSeconds: 24 * 60 * 60, name: "registration_codes_expiry_ttl" },
);
