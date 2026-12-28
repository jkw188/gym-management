import { useState } from "react";
import { useSearchParams } from "react-router-dom";

export function useReportQuery<T extends { page: number }>(
  read: (search: URLSearchParams) => T,
  preservedKey?: string,
) {
  const [search, setSearch] = useSearchParams();
  const [filter, setFilter] = useState(() => read(search));

  function apply(next: T) {
    const query = new URLSearchParams();
    if (preservedKey && search.has(preservedKey))
      query.set(preservedKey, search.get(preservedKey) ?? "");
    for (const [key, value] of Object.entries(next)) {
      const text = String(value);
      if (text) query.set(key, text);
    }
    setFilter(next);
    setSearch(query, { replace: true });
  }

  return [filter, apply] as const;
}

export function reportPage(search: URLSearchParams) {
  const page = Number(search.get("page"));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function reportChoice<T extends string>(
  search: URLSearchParams,
  key: string,
  choices: readonly T[],
  fallback: T,
) {
  return choices.find((choice) => choice === search.get(key)) ?? fallback;
}
