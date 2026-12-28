// Tầng giao diện – hook dùng chung: giữ bộ lọc báo cáo trên thanh địa chỉ để tải lại trang không mất.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

// Giữ bộ lọc đồng bộ với địa chỉ trang. preservedKey là tham số không bị mất khi đổi bộ lọc.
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
