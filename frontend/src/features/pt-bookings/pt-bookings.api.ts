// Tầng giao diện – gọi API (US-27 bước 3, US-28 bước 4, US-29 bước 3): Member đọc lịch PT riêng, danh mục PT, slot trống, gói PT,
// đặt và hủy slot PT; Staff/Admin tra cứu, xem chi tiết và hủy hỗ trợ (US-29). Tất cả qua ApiClient.
// US-64 bước 4: PT xem buổi dạy của mình và xác nhận buổi đã dạy.
// US-65 bước 3: Member gửi và xem lại đánh giá buổi PT đã hoàn tất.
// Không gửi memberId/accountId vì server lấy chủ thể từ phiên đăng nhập; lệnh đặt gửi header Idempotency-Key (EN-02).
import { apiClient } from "../../api/client";
import type { MyListPage, MyMembership } from "../memberships/memberships.api";

export type PtBookingStatus = "BOOKED" | "COMPLETED" | "CANCELLED";
export type SlotReason =
  "MEMBERSHIP_REQUIRED" | "MEMBERSHIP_NOT_ELIGIBLE" | "QUOTA_EXHAUSTED";
// US-65 bước 3: server gợi ý buổi có đánh giá được không (POST vẫn kiểm lại).
export type ReviewState = "NOT_ELIGIBLE" | "ELIGIBLE" | "SUBMITTED";

// Một buổi trong lịch riêng; tên PT và địa điểm là snapshot lúc đặt (US-27-F05).
export interface MyPtBooking {
  id: string;
  membershipId: string;
  trainerId: string;
  trainerName: string;
  shiftId: string;
  startAt: string; // ISO UTC
  endAt: string;
  location: string;
  status: PtBookingStatus;
  version: number;
  cancelAllowed: boolean;
  // US-65: ELIGIBLE → nút "Đánh giá"; SUBMITTED → nút "Xem đánh giá" (reviewId là id review đã gửi).
  reviewState: ReviewState;
  reviewId?: string;
}

export interface PtTrainer {
  id: string;
  displayName: string;
  specialty: string;
}

export interface PtSlot {
  shiftId: string;
  startAt: string;
  endAt: string;
  location: string;
  bookable: boolean;
  reason?: SlotReason;
}

export interface PtAvailability {
  trainerId: string;
  memberLinked: boolean;
  asOf: string;
  slots: PtSlot[];
}

export interface PtTrainerPage {
  items: PtTrainer[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

// Bộ lọc lịch riêng; ngày để trống thì server mặc định tuần hiện tại.
export interface BookingFilter {
  fromDate: string;
  toDate: string;
  status: PtBookingStatus | "";
  page: number;
  limit?: number;
}

// US-28: dữ liệu Member gửi khi đặt một slot (startAt lấy nguyên từ slot server trả).
export interface CreateBookingInput {
  membershipId: string;
  trainerId: string;
  shiftId: string;
  startAt: string;
}

// 201 của POST /api/me/pt-bookings (US-28 spec mục 3).
export interface CreatedBooking {
  id: string;
  memberId: string;
  membershipId: string;
  trainerId: string;
  shiftId: string;
  startAt: string;
  endAt: string;
  location: string;
  status: "BOOKED";
  version: number;
  notificationState: "STORED" | "NO_LINKED_ACCOUNT";
}

// US-29: body của lệnh hủy, CHỈ hai field (server từ chối field khác như giờ client).
export interface CancelBookingInput {
  version: number;
  reason: string;
}

// 200 của POST /api/me/pt-bookings/:id/cancel và POST /api/pt-bookings/:id/cancel (US-29 spec mục 2).
export interface CancelledBooking {
  id: string;
  status: "CANCELLED";
  version: number;
  cancelledAt: string;
  notificationState: "STORED" | "NO_LINKED_ACCOUNT";
}

// US-29-TC06: lý do hủy sau khi bỏ khoảng trắng hai đầu phải dài 10–500 ký tự (server kiểm lại).
export const CANCEL_REASON_MIN = 10;
export const CANCEL_REASON_MAX = 500;
export function isValidCancelReason(reason: string) {
  const length = reason.trim().length;
  return length >= CANCEL_REASON_MIN && length <= CANCEL_REASON_MAX;
}

// US-29: một buổi PT trong màn tra cứu hỗ trợ của Staff/Admin (có mã/tên Member, không có số điện thoại hay tiền).
export interface SupportPtBooking {
  id: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  trainerId: string;
  trainerName: string;
  startAt: string;
  endAt: string;
  location: string;
  status: PtBookingStatus;
  version: number;
}

export interface SupportPtBookingPage {
  items: SupportPtBooking[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

// Bộ lọc tra cứu hỗ trợ; ngày để trống thì server mặc định tuần hiện tại.
export interface SupportFilter {
  limit?: number;
  q?: string;
  memberId?: string;
  trainerId?: string;
  fromDate: string;
  toDate: string;
  status: PtBookingStatus | "";
  page: number;
}

// Gửi một lệnh hủy (Member hoặc Staff) với header Idempotency-Key.
function postCancel(
  path: string,
  input: CancelBookingInput,
  idempotencyKey: string,
) {
  return apiClient.request<CancelledBooking>(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(input),
  });
}

// US-64 bước 4: một buổi trong danh sách buổi dạy của PT (GET /api/me/trainer-bookings). Không có số điện thoại hay tiền.
export interface TrainerBooking {
  id: string;
  memberName: string;
  startAt: string;
  endAt: string;
  status: PtBookingStatus;
  version: number;
  // Giờ xác nhận, chỉ có khi buổi đã hoàn tất (khác giờ kết thúc buổi).
  completedAt?: string;
  // Server tính sẵn PT được làm gì với buổi; có 'COMPLETE' thì hiện nút "Xác nhận đã dạy".
  permittedActions: "COMPLETE"[];
}

// US-64: 200 của POST /api/me/pt-bookings/:id/complete.
export interface CompletedBooking {
  id: string;
  status: "COMPLETED";
  version: number;
  completedAt: string;
  completionRevision: number;
  membershipId: string;
  sessionsUsed: number;
  notificationState: "STORED" | "NO_LINKED_ACCOUNT";
}

// US-65: một đánh giá đã gửi (201 của POST và field review của GET /api/me/pt-bookings/:id/review).
export interface PtReview {
  id: string;
  bookingId: string;
  trainerId: string;
  rating: number;
  comment: string;
  createdAt: string;
}

// US-65: GET /api/me/pt-bookings/:id/review – review gốc nếu đã gửi; chưa gửi thì review = null và canReview.
export interface OwnPtReview {
  review: PtReview | null;
  canReview: boolean;
  reason?: string;
}

// US-65: body của lệnh gửi đánh giá, CHỈ hai field (server từ chối memberId/status/createdAt).
export interface CreateReviewInput {
  rating: number;
  comment: string;
}

// US-65-F02: nhận xét sau khi bỏ khoảng trắng hai đầu tối đa 1000 ký tự (server kiểm lại).
export const REVIEW_COMMENT_MAX = 1000;

export const BOOKINGS_PAGE_SIZE = 20;

export const ptBookingsApi = {
  // GET /api/me/pt-bookings: chỉ gửi những bộ lọc người dùng đã chọn.
  listBookings(filter: BookingFilter) {
    const params = new URLSearchParams({
      page: String(filter.page),
      limit: String(filter.limit ?? BOOKINGS_PAGE_SIZE),
    });
    if (filter.fromDate) params.set("fromDate", filter.fromDate);
    if (filter.toDate) params.set("toDate", filter.toDate);
    if (filter.status) params.set("status", filter.status);
    return apiClient.request<MyListPage<MyPtBooking>>(
      `/me/pt-bookings?${params.toString()}`,
    );
  },

  // GET /api/me/pt-trainers: tải tối đa 100 PT (limit lớn nhất server cho phép).
  listTrainers() {
    return apiClient.request<PtTrainerPage>("/me/pt-trainers?page=1&limit=100");
  },

  // GET /api/me/pt-trainers/:id/availability từ fromDay đến toDay (một ngày thì hai ngày bằng nhau; server giới hạn 31 ngày).
  // membershipId chỉ gửi khi Member đã chọn gói.
  availability(
    trainerId: string,
    fromDay: string,
    toDay: string,
    membershipId: string,
  ) {
    const params = new URLSearchParams({ fromDate: fromDay, toDate: toDay });
    if (membershipId) params.set("membershipId", membershipId);
    return apiClient.request<PtAvailability>(
      `/me/pt-trainers/${encodeURIComponent(trainerId)}/availability?${params.toString()}`,
    );
  },

  // US-27-TC08: gói PT ACTIVE đang hiệu lực hoặc chờ hiệu lực, server lọc và tính sẵn số buổi.
  // Server chỉ nhận một timeState mỗi lần nên gọi hai lần (CURRENT, SCHEDULED) rồi ghép lại.
  async listUsablePtMemberships() {
    const query = (timeState: string) =>
      `/me/memberships?page=1&limit=100&kind=PT&storedStatus=ACTIVE&timeState=${timeState}`;
    const current = await apiClient.request<MyListPage<MyMembership>>(
      query("CURRENT"),
    );
    const scheduled = await apiClient.request<MyListPage<MyMembership>>(
      query("SCHEDULED"),
    );
    return {
      memberLinked: current.memberLinked,
      asOf: current.asOf,
      items: [...current.items, ...scheduled.items],
    };
  },

  // POST /api/me/pt-bookings (US-28): body CHỈ 4 field; không gửi endAt/memberId/location vì server tự tính và lấy từ ca.
  // idempotencyKey do trang giữ: gửi lại đúng key khi mất phản hồi để server trả kết quả gốc, không đặt hai lần (US-28-TC10).
  createBooking(input: CreateBookingInput, idempotencyKey: string) {
    return apiClient.request<CreatedBooking>("/me/pt-bookings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(input),
    });
  },

  // POST /api/me/pt-bookings/:id/cancel (US-29): Member tự hủy. idempotencyKey do trang giữ, mất phản hồi thì gửi lại ĐÚNG key cũ.
  cancelOwnBooking(
    bookingId: string,
    input: CancelBookingInput,
    idempotencyKey: string,
  ) {
    return postCancel(
      `/me/pt-bookings/${encodeURIComponent(bookingId)}/cancel`,
      input,
      idempotencyKey,
    );
  },

  // GET /api/pt-bookings (US-29, Staff/Admin): chỉ gửi bộ lọc đã chọn.
  listSupportBookings(filter: SupportFilter) {
    const params = new URLSearchParams({
      page: String(filter.page),
      limit: String(filter.limit ?? BOOKINGS_PAGE_SIZE),
    });
    if (filter.q) params.set("q", filter.q);
    if (filter.fromDate) params.set("fromDate", filter.fromDate);
    if (filter.toDate) params.set("toDate", filter.toDate);
    if (filter.status) params.set("status", filter.status);
    if (filter.memberId) params.set("memberId", filter.memberId);
    if (filter.trainerId) params.set("trainerId", filter.trainerId);
    return apiClient.request<SupportPtBookingPage>(
      `/pt-bookings?${params.toString()}`,
    );
  },

  // GET /api/pt-bookings/:id (US-29, Staff/Admin): chi tiết có version hiện tại để hủy hỗ trợ.
  supportBooking(bookingId: string) {
    return apiClient.request<SupportPtBooking>(
      `/pt-bookings/${encodeURIComponent(bookingId)}`,
    );
  },

  // POST /api/pt-bookings/:id/cancel (US-29, Staff/Admin): hủy hỗ trợ, cùng body và cùng cách giữ key như Member.
  cancelSupportBooking(
    bookingId: string,
    input: CancelBookingInput,
    idempotencyKey: string,
  ) {
    return postCancel(
      `/pt-bookings/${encodeURIComponent(bookingId)}/cancel`,
      input,
      idempotencyKey,
    );
  },

  // GET /api/me/trainer-bookings (US-64 bước 4): buổi dạy của PT đang đăng nhập trong các ngày VN đã chọn.
  listTrainerBookings(fromDate: string, toDate: string) {
    const params = new URLSearchParams({ fromDate, toDate });
    return apiClient.request<{ items: TrainerBooking[] }>(
      `/me/trainer-bookings?${params.toString()}`,
    );
  },

  // POST /api/me/pt-bookings/:id/complete (US-64): body CHỈ {version}. idempotencyKey do trang giữ, mất phản hồi thì gửi lại ĐÚNG key cũ.
  completeBooking(bookingId: string, version: number, idempotencyKey: string) {
    return apiClient.request<CompletedBooking>(
      `/me/pt-bookings/${encodeURIComponent(bookingId)}/complete`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ version }),
      },
    );
  },

  // POST /api/me/pt-bookings/:id/review (US-65): body CHỈ {rating, comment}. idempotencyKey do trang giữ,
  // mất phản hồi thì gửi lại ĐÚNG key cũ để server trả kết quả gốc, không tạo review thứ hai (US-65-TC11).
  createReview(
    bookingId: string,
    input: CreateReviewInput,
    idempotencyKey: string,
  ) {
    return apiClient.request<PtReview>(
      `/me/pt-bookings/${encodeURIComponent(bookingId)}/review`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(input),
      },
    );
  },

  // GET /api/me/pt-bookings/:id/review (US-65): xem lại đánh giá đã gửi; chỉ đọc.
  getOwnReview(bookingId: string) {
    return apiClient.request<OwnPtReview>(
      `/me/pt-bookings/${encodeURIComponent(bookingId)}/review`,
    );
  },
};
