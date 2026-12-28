// Tầng giao diện: liên kết mở nhanh một bản ghi (hội viên, giao dịch, đơn…) ở trang Admin/Nhân viên và nút quay lại.
import type { ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { resolveReturnTo } from './auth.routes';

const recordRoutes = {
  member: ["members", ""],
  transaction: ["transactions", "transactionId"],
  invoice: ["transactions", "invoiceId"],
  order: ["orders", "orderId"],
  returnOrder: ["returns", "orderId"],
  return: ["returns", "returnId"],
  refund: ["refunds", "refundId"],
  booking: ["pt-bookings", "bookingId"],
  memberBookings: ["pt-bookings", "memberId"],
  bookingCorrection: ["trainers/activity", "bookingId"],
} as const;

export function isRecordId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
}

export function useRecordId(parameter: string) {
  const [search] = useSearchParams();
  const id = search.get(parameter);
  return isRecordId(id) ? id : "";
}

// Liên kết mở một bản ghi khác và nhớ trang hiện tại để quay lại. Sai vai trò hoặc sai mã thì không hiện.
export function OperationsRecordLink({
  record,
  id,
  backParams,
  newTab,
  className,
  ariaLabel,
  children,
}: {
  record: keyof typeof recordRoutes;
  id: string | null | undefined;
  backParams?: Record<string, string>;
  newTab?: boolean;
  className?: string;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const { pathname, search, state } = useLocation();
  const role = /^\/admin(\/|$)/i.test(pathname)
    ? "admin"
    : /^\/staff(\/|$)/i.test(pathname)
      ? "staff"
      : null;
  if (
    !role ||
    !isRecordId(id) ||
    (record === "bookingCorrection" && role !== "admin")
  )
    return null;
  const [page, parameter] = recordRoutes[record];
  const to = parameter
    ? `/${role}/${page}?${parameter}=${id}`
    : `/${role}/${page}/${id}`;
  const backSearch = new URLSearchParams(search);
  for (const [key, value] of Object.entries(backParams ?? {}))
    backSearch.set(key, value);
  const query = backSearch.toString();
  return (
    <Link
      className={className}
      aria-label={ariaLabel}
      to={to}
      target={newTab ? "_blank" : undefined}
      rel={newTab ? "noreferrer" : undefined}
      state={{
        operationsBack: query ? `${pathname}?${query}` : pathname,
        memberListSearch: state?.memberListSearch,
      }}
    >
      {children}
    </Link>
  );
}

// Nút quay về trang đã mở bản ghi này.
export function OperationsBackLink() {
  const { pathname, search, state } = useLocation();
  const role = /^\/admin(\/|$)/i.test(pathname) ? "ADMIN" : "STAFF";
  const back = state?.operationsBack;
  if (
    typeof back !== "string" ||
    back === pathname + search ||
    resolveReturnTo(back, role) !== back
  )
    return null;
  const memberListSearch =
    typeof state?.memberListSearch === "string"
      ? state.memberListSearch
      : undefined;
  return (
    <div className="gm-ops-back-bar">
      <Link className="gm-ops-back-link" to={back} state={{ memberListSearch }}>
        <Icon name="back" />
        Quay về màn hình trước
      </Link>
    </div>
  );
}
