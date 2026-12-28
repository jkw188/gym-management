// Tầng nghiệp vụ – phần tính toán (US-16): giá trị còn lại của gói cũ và số tiền phải trả khi nâng cấp.
import Decimal from 'decimal.js';
import { ApplicationError } from '../../common/errors/application-error';
import { addCalendarDays, assertBusinessDate } from '../../common/utils/business-date';
import { normalizeVnd } from '../../common/utils/vnd-money';

// Dùng Decimal thay cho number để phép chia tiền không bị sai số.
const Money = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
const DAY_MS = 86400000;
// Kết quả tính tiền: baseValue là giá trị gói cũ, rawCredit là phần chưa dùng quy ra tiền,
// appliedCredit là phần được trừ vào gói mới, excessCredit là phần dư, amountDue là tiền phải trả thêm.
export interface UpgradeValuation {
  baseValue: string;
  totalDays: number;
  remainingDays: number;
  rawCredit: string;
  appliedCredit: string;
  excessCredit: string;
  amountDue: string;
  asOfDate: string;
  quoteExpiresAt: string;
}
export interface UpgradeQuote extends UpgradeValuation {
  sourceMembershipId: string;
  sourceVersion: number;
  previousSaleId: string;
  sourceEndDate: string;
  targetPlanId: string;
  targetPlanVersion: number;
  policyId: string;
  policyVersion: number;
  targetListPrice: string;
  targetDurationDays: number;
  targetSessions: number;
  quotaSummary: {
    used: number;
    reserved: number;
    requiredSessions: number;
    targetSessions: number;
  };
}
// Đọc lại báo giá đã lưu trong lần bán; dữ liệu hỏng hoặc sai khuôn thì trả null.
export function readUpgradeQuote(snapshot: string): UpgradeQuote | null {
  try {
    const data = JSON.parse(snapshot) as {
      rule?: unknown;
      quote?: UpgradeQuote;
    };
    const q = data?.quote;
    if (
      data?.rule !== "UPGRADE_V1" ||
      !q ||
      typeof q.asOfDate !== "string" ||
      typeof q.quoteExpiresAt !== "string" ||
      ![
        "baseValue",
        "rawCredit",
        "appliedCredit",
        "excessCredit",
        "amountDue",
        "targetListPrice",
      ].every(
        (field) =>
          typeof q[field as keyof UpgradeQuote] === "string" &&
          /^\d+$/.test(String(q[field as keyof UpgradeQuote])),
      )
    )
      return null;
    return q;
  } catch {
    return null;
  }
}
// Công thức: phần được trừ = giá trị gói cũ × số ngày còn lại / tổng số ngày.
export function valueUpgrade(input: {
  startDate: string;
  endDate: string;
  asOfDate: string;
  sourceAmountDue: string;
  sourceCredit: string;
  targetListPrice: string;
}): UpgradeValuation {
  const start = assertBusinessDate(input.startDate),
    end = assertBusinessDate(input.endDate),
    today = assertBusinessDate(input.asOfDate);
  // Đếm số ngày tính cả ngày đầu và ngày cuối, nên phải + 1.
  const days = (from: string, to: string) =>
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS +
    1;
  const totalDays = days(start, end),
    remainingDays = Math.max(0, days(today, end));
  if (totalDays < 1 || today < start || remainingDays > totalDays)
    throw new ApplicationError(
      409,
      "SOURCE_NOT_CURRENT",
      "Kỳ nguồn không hiện hành",
    );
  // Giá trị gói cũ = tiền đã trả + tiền được trừ từ lần nâng cấp trước (nếu có).
  const baseValue = normalizeVnd(
    new Money(normalizeVnd(input.sourceAmountDue))
      .plus(normalizeVnd(input.sourceCredit))
      .toFixed(0),
  );
  const raw = new Money(baseValue)
    .times(remainingDays)
    .div(totalDays)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  // Tiền được trừ không vượt quá giá gói mới, nên khách không bao giờ trả số âm.
  const list = new Money(normalizeVnd(input.targetListPrice)),
    applied = Money.min(raw, list);
  return {
    baseValue,
    totalDays,
    remainingDays,
    rawCredit: raw.toFixed(0),
    appliedCredit: applied.toFixed(0),
    excessCredit: raw.minus(applied).toFixed(0),
    amountDue: list.minus(applied).toFixed(0),
    asOfDate: today,
    // Báo giá hết hạn lúc 0 giờ ngày hôm sau theo giờ Việt Nam.
    quoteExpiresAt: new Date(
      `${addCalendarDays(today, 1)}T00:00:00+07:00`,
    ).toISOString(),
  };
}
