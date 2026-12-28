import type { ComponentPropsWithoutRef } from "react";
import { IconSvg } from "./Icon";

export function SearchField({
  label,
  hideLabel,
  placeholder,
  ...input
}: Omit<ComponentPropsWithoutRef<"input">, "type"> & {
  label: string;
  hideLabel?: boolean;
}) {
  return (
    <label className="jk-content-search">
      <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
      <span className="jk-content-search-input">
        <IconSvg name="search" size={16} />
        <input {...input} type="search" placeholder={placeholder ?? label} />
      </span>
    </label>
  );
}
