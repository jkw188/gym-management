// Tầng giao diện – hỏi trước: tài khoản đang mở có phải Admin hoạt động cuối cùng không (US-06, US-07),
// để khóa nút ngay từ đầu. Chỉ là gợi ý sớm; backend vẫn kiểm lại và trả LAST_ACTIVE_ADMIN khi gửi.
import { useEffect, useState } from 'react';
import { usersApi, type UserAccount } from './users.api';

export const LAST_ADMIN_MESSAGE =
  "Đây là Admin đang hoạt động cuối cùng nên không thể khóa hoặc đổi vai trò. Hãy tạo hoặc mở khóa một Admin khác trước.";

// Cho biết tài khoản này có phải Admin đang hoạt động cuối cùng không, để khóa thao tác khóa/đổi vai trò.
export function useIsLastAdmin(account: UserAccount | undefined): boolean {
  const [isLast, setIsLast] = useState(false);
  const isActiveAdmin =
    account?.roleCode === "ADMIN" && account.status === "ACTIVE";
  useEffect(() => {
    setIsLast(false);
    if (!isActiveAdmin) return;
    const controller = new AbortController();
    usersApi
      .countActiveAdmins(controller.signal)
      .then((total) => {
        if (!controller.signal.aborted) setIsLast(total <= 1);
      })
      .catch(() => {
        /* Không đếm được thì không khóa nút; backend vẫn chặn khi gửi. */
      });
    return () => controller.abort();
  }, [isActiveAdmin, account?.id, account?.version]);
  return isLast;
}
