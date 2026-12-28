// Tầng giao diện – hàm dùng chung: câu báo "chờ bao nhiêu giây" khi server chặn vì thử quá nhiều lần (429).
// Server đã kết câu bằng "Vui lòng thử lại sau" nên bỏ đoạn đó rồi ghi lại một lần kèm số giây.
export function retryMessage(message: string, seconds: number): string {
  const reason = message
    .replace(/\s*Vui lòng thử lại sau\.?$/i, "")
    .replace(/\.$/, "");
  return `${reason}. Vui lòng thử lại sau ${seconds} giây.`;
}
