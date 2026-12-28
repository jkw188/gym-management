// Tầng nghiệp vụ (US-29 bước 3): Staff/Admin tra cứu danh sách và chi tiết lịch PT để hỗ trợ (chỉ đọc).
// Quyền ptBookings.readSupport do controller kiểm; service đổi ngày VN → khoảng UTC và chọn bộ lọc. Hủy hỗ trợ ở CancelBookingService.
// US-64 bước 3: thêm chi tiết Admin (quyền ptBookings.correct) kèm nguồn quota và lịch sử hoàn tất.
import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { ServerClock } from '../../common/utils/business-date';
import { TransactionRunner } from '../../infrastructure/transaction/transaction-runner';
import { ShiftIntervalService } from '../shifts/shift-interval.service';
import { toAdminPtBookingDetail, toSupportPtBookingItem } from './support-pt-bookings.mapper';
import { SupportPtBookingsQueryDto } from './support-pt-bookings.dto';
import { SupportPtBookingsRepository } from './support-pt-bookings.repository';
import { AdminPtBookingDetail, SupportBookingFilter, SupportPtBookingItem, SupportPtBookingPage } from './support-pt-bookings.types';

const OBJECT_ID = /^[0-9a-f]{24}$/i;

@Injectable()
export class SupportPtBookingsService {
  constructor(
    private readonly repository: SupportPtBookingsRepository,
    // Dùng lại luật đổi ngày Việt Nam → khoảng UTC (ngày có thật, tối đa 31 ngày, mặc định tuần này) như US-27.
    private readonly interval: ShiftIntervalService,
    private readonly clock: ServerClock,
    private readonly transactions: TransactionRunner,
  ) {}

  // GET /api/pt-bookings: US-29-TC05 – lọc ngày + memberId/trainerId/status tùy chọn; ngày sai, ngược hoặc > 31 ngày → 400.
  async list(query: SupportPtBookingsQueryDto): Promise<SupportPtBookingPage> {
    // Đổi ngày Việt Nam thành khoảng giờ và kiểm tra khoảng ngày hợp lệ.
    const range = this.interval.vietnamDateRange(query.fromDate, query.toDate, this.clock.now());
    // Chỉ thêm điều kiện nào có gửi lên.
    const filter: SupportBookingFilter = {
      from: range.from,
      to: range.to,
      memberId: query.memberId ? new Types.ObjectId(query.memberId) : undefined,
      trainerId: query.trainerId ? new Types.ObjectId(query.trainerId) : undefined,
      status: query.status,
      q: query.q?.trim() || undefined,
    };
    const rows = await this.repository.findPage(filter, (query.page - 1) * query.limit, query.limit);
    const total = await this.repository.count(filter);
    return { items: rows.map(toSupportPtBookingItem), page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) };
  }

  // GET /api/pt-bookings/:id: US-29-TC05 – chi tiết có version hiện tại và memberId để hủy hỗ trợ.
  async detail(bookingId: string): Promise<SupportPtBookingItem> {
    // ID sai định dạng là dữ liệu sai → 400 (như US-27); đúng định dạng mà không có → 404.
    if (!OBJECT_ID.test(bookingId)) throw new ApplicationError(400, "INVALID_ID", "Mã buổi PT không hợp lệ");
    const row = await this.repository.findById(new Types.ObjectId(bookingId));
    if (!row) throw new ApplicationError(404, "NOT_FOUND", "Không tìm thấy buổi PT");
    return toSupportPtBookingItem(row);
  }

  // GET /api/admin/pt-bookings/:id: US-64-C04 – chi tiết có lịch sử COMPLETE/REOPEN/CANCELLED và nguồn quota.
  // id đã được PtBookingIdParamDto kiểm định dạng ở controller (sai → 400).
  async adminDetail(bookingId: string): Promise<AdminPtBookingDetail> {
    // Đọc trong một transaction để buổi tập, số buổi và lịch sử khớp cùng một thời điểm.
    return this.transactions.run(async (session) => {
      const id = new Types.ObjectId(bookingId);
      const row = await this.repository.findById(id, session);
      if (!row) throw new ApplicationError(404, "NOT_FOUND", "Không tìm thấy buổi PT");
      const source = await this.repository.findQuotaSource(row.membership_id, session);
      const events = await this.repository.findEvents(id, session);
      const quotaSource = { membershipId: row.membership_id.toHexString(), sessionsUsed: source.used, sessionsQuota: source.quota };
      return toAdminPtBookingDetail(row, quotaSource, events);
    });
  }
}
