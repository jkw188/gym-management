import type { ReactNode } from "react";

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
