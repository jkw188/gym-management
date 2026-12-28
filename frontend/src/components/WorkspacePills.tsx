// Tầng giao diện – thành phần dùng chung: hàng nút chọn một, có nền trượt tới nút đang chọn.
import { useLayoutEffect, useRef } from 'react';

// Hàng nút để chọn một trong nhiều lựa chọn, ví dụ các tab của trang.
export function WorkspacePills<Value extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const track = group.current;
    const indicator = marker.current;
    const active = track?.querySelector<HTMLButtonElement>(
      '[aria-pressed="true"]',
    );
    if (!track || !indicator || !active) return;
    const place = () => {
      const button = active.getBoundingClientRect();
      const bounds = track.getBoundingClientRect();
      indicator.style.width = button.width + "px";
      indicator.style.transform =
        "translateX(" + (button.left - bounds.left + track.scrollLeft) + "px)";
    };
    place();
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(place)
        : undefined;
    observer?.observe(track);
    observer?.observe(active);
    return () => observer?.disconnect();
  }, [value]);
  return (
    <div ref={group} className="jk-pill-tabs" role="group" aria-label={label}>
      <span
        ref={marker}
        className="jk-workspace-highlight"
        aria-hidden="true"
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
