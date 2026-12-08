// Tầng cấu hình – lỗi biến môi trường sai; main.ts bắt lỗi này để dừng backend ngay lúc khởi động.
// Để ở file riêng để các file đọc cấu hình (configuration.ts, auth.configuration.ts, vnpay.config.ts) không import vòng lẫn nhau.
export class ConfigurationError extends Error {}
