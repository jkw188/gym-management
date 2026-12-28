// Tầng giao diện – thành phần dùng chung: nhãn trạng thái có màu theo mức tốt, cảnh báo, trung tính…
import type { ReactNode } from 'react';

export type StatusTone = "good" | "info" | "warn" | "bad" | "neutral";

export function StatusChip({
  tone = "neutral",
  children,
}: {
  tone?: StatusTone;
  children: ReactNode;
}) {
  return (
    <span className="gm-chip" data-tone={tone}>
      {children}
    </span>
  );
}
