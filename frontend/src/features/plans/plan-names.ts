// Tầng giao diện – đổi mã gói thành tên gói ở phần Chính sách chuyển đổi (US-12): chính sách chỉ lưu ID gói.
// Trong lúc tải hoặc khi tải lỗi thì hiện mã rút gọn.
import { useEffect, useState } from 'react';
import { shortId } from '../../utils/labels';
import { plansApi } from './plans.api';

export const ruleLabel = (code: string) =>
  code === "PRORATED_REMAINING_DAYS_V1"
    ? "Trừ tiền theo số ngày còn lại"
    : code;

// Tải tên các gói và trả về hàm đổi mã gói thành tên cho dễ đọc.
export function usePlanNames(enabled: boolean): (id: string) => string {
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function load() {
      const found: Record<string, string> = {};
      let page = 1;
      let totalPages = 1;
      while (page <= totalPages) {
        const result = await plansApi.list(
          { page, limit: 100 },
          controller.signal,
        );
        for (const plan of result.items) found[plan.id] = plan.name;
        totalPages = result.totalPages;
        page++;
      }
      if (!controller.signal.aborted) setNames(found);
    }
    load().catch(() => {
      /* Không tải được tên thì vẫn hiện mã rút gọn. */
    });
    return () => controller.abort();
  }, [enabled]);
  return (id) => names[id] ?? shortId(id);
}
