// Tầng kiểm tra dữ liệu: mô tả API đăng xuất không nhận dữ liệu nào trong body.
export const LOGOUT_BODY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  maxProperties: 0,
} as const;
