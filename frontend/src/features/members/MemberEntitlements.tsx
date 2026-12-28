// Tầng giao diện: nhãn trạng thái và thông tin gói đang có của hội viên.
import { formatDay } from '../../utils/day';
import { Icon } from '../../components/Icon';
import { StatusChip } from '../../components/StatusChip';
import { formatAsOf } from '../pt-bookings/pt-booking-format';
import type { EntitlementSummary, MembershipState, ReadTime, ServiceKind } from './members.api';

export const membershipStateNames: Record<MembershipState, string> = {
  CURRENT: "Đang hiệu lực",
  SCHEDULED: "Chờ hiệu lực",
  EXPIRED: "Đã hết hạn",
  NONE: "Chưa có gói",
};
export const membershipStateTone: Record<
  MembershipState,
  "good" | "info" | "warn" | "bad" | "neutral"
> = {
  CURRENT: "good",
  SCHEDULED: "info",
  EXPIRED: "neutral",
  NONE: "neutral",
};
// Các nhãn trạng thái của một loại gói (GYM hoặc PT).
export function EntitlementChips({
  kind,
  states,
}: {
  kind: ServiceKind;
  states: MembershipState[];
}) {
  return (
    <span className="gm-entitlement-chips">
      {states.map((state) => (
        <StatusChip key={state} tone={membershipStateTone[state]}>
          {membershipStateNames[state]}
        </StatusChip>
      ))}
    </span>
  );
}
// Danh sách quyền lợi GYM và PT của hội viên.
export function MemberEntitlements({
  summary,
}: {
  summary: EntitlementSummary;
}) {
  return (
    <ul className="gm-entitlement-list" aria-label="Quyền lợi theo loại">
      {(["GYM", "PT"] as const).map((kind) => (
        <li key={kind}>
          <span
            className={
              kind === "PT"
                ? "gm-icon-tile gm-icon-tile-purple"
                : "gm-icon-tile"
            }
          >
            <Icon name={kind === "GYM" ? "weights" : "users"} />
          </span>
          <div>
            <strong>{kind === "GYM" ? "Gym" : "PT"}</strong>
            <p>
              {kind === "GYM"
                ? "Quyền sử dụng phòng tập"
                : "Buổi tập với huấn luyện viên"}
            </p>
          </div>
          <EntitlementChips kind={kind} states={summary[kind]} />
        </li>
      ))}
    </ul>
  );
}
// Ghi rõ dữ liệu được đọc lúc nào và tính theo ngày nào.
export function MemberReadTime({ time }: { time: ReadTime }) {
  return (
    <p className="gm-read-time">
      Đọc lúc {formatAsOf(time.asOf)} · Ngày tính quyền lợi:{" "}
      {formatDay(time.businessDate)}.
    </p>
  );
}
