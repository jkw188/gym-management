// Tầng dữ liệu (US-29 bước 3): nơi duy nhất đọc pt_bookings cho màn tra cứu hỗ trợ của Staff/Admin.
// Nối members để lấy mã và tên Member; chỉ lấy các field cần hiển thị, không đọc số điện thoại hay tiền.
// US-64 bước 3: thêm đọc lịch sử booking_events và nguồn quota (memberships, service_sales) cho chi tiết Admin.
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, PipelineStage, Types } from 'mongoose';
import { ClientSession } from 'mongodb';
import { literalSearch } from '../../common/utils/literal-search';
import { BookingEvent } from './schemas/booking-event.schema';
import { PtBooking } from './schemas/pt-booking.schema';
import { SupportBookingFilter, SupportPtBookingRow } from './support-pt-bookings.types';

// Buổi có giờ bắt đầu trong [from, to) và khớp các điều kiện tùy chọn đã gửi.
function supportCondition(filter: SupportBookingFilter): Record<string, unknown> {
  const condition: Record<string, unknown> = { start_at: { $gte: filter.from, $lt: filter.to } };
  if (filter.memberId) condition.member_id = filter.memberId;
  if (filter.trainerId) condition.trainer_id = filter.trainerId;
  if (filter.status) condition.status = filter.status;
  return condition;
}

// Nối hồ sơ member để có member_code và full_name; bỏ mảng tạm "member" sau khi lấy xong.
const WITH_MEMBER: PipelineStage[] = [
  { $lookup: { from: "members", localField: "member_id", foreignField: "_id", as: "member" } },
  { $set: { member_code: { $first: "$member.member_code" }, member_name: { $first: "$member.full_name" } } },
  { $unset: "member" },
];

// Tạo điều kiện tìm theo mã hội viên, tên hội viên, tên PT hoặc mã buổi.
function searchBooking(filter: SupportBookingFilter): PipelineStage[] {
  const text = literalSearch(filter.q);
  // Không gõ từ khóa thì không thêm điều kiện nào.
  if (!text) return [];
  const id = filter.q!.trim();
  return [
    ...WITH_MEMBER,
    {
      $match: {
        $or: [
          { member_code: text },
          { member_name: text },
          { trainer_name_snapshot: text },
          // Từ khóa có dạng mã 24 ký tự thì tìm thêm theo mã buổi.
          ...(/^[a-f\d]{24}$/i.test(id) ? [{ _id: new Types.ObjectId(id) }] : []),
        ],
      },
    },
  ];
}

@Injectable()
export class SupportPtBookingsRepository {
  constructor(
    @InjectModel("PtBooking") private readonly bookings: Model<PtBooking>,
    @InjectModel("BookingEvent") private readonly events: Model<BookingEvent>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  // Một trang, sắp startAt ASC rồi _id ASC để phân trang không rơi hay trùng buổi cùng giờ (spec mục 2).
  findPage(filter: SupportBookingFilter, skip: number, limit: number): Promise<SupportPtBookingRow[]> {
    const search = searchBooking(filter);
    return this.bookings
      .aggregate<SupportPtBookingRow>([
        { $match: supportCondition(filter) },
        ...search,
        { $sort: { start_at: 1, _id: 1 } },
        { $skip: skip },
        { $limit: limit },
        // Tìm theo tên thì đã nối bảng hội viên ở trên rồi; không tìm thì chỉ nối cho các buổi của trang này để chạy nhanh.
        ...(search.length ? [] : WITH_MEMBER),
      ])
      .option({ maxTimeMS: 5000 })
      .exec();
  }

  // Đếm tổng số buổi khớp bộ lọc, để tính số trang.
  async count(filter: SupportBookingFilter): Promise<number> {
    const search = searchBooking(filter);
    // Có từ khóa thì phải nối bảng hội viên rồi mới đếm; không có thì đếm thẳng cho nhanh.
    if (search.length) {
      const [result] = await this.bookings
        .aggregate<{ total: number }>([{ $match: supportCondition(filter) }, ...search, { $count: "total" }])
        .option({ maxTimeMS: 5000 })
        .exec();
      return result?.total ?? 0;
    }
    return this.bookings.countDocuments(supportCondition(filter)).maxTimeMS(5000).exec();
  }

  // US-29-TC05: chi tiết một buổi kèm mã/tên Member; null nếu không tồn tại.
  async findById(id: Types.ObjectId, session?: ClientSession): Promise<SupportPtBookingRow | null> {
    const [row] = await this.bookings
      .aggregate<SupportPtBookingRow>([{ $match: { _id: id } }, ...WITH_MEMBER])
      .option({ maxTimeMS: 5000, session })
      .exec();
    return row ?? null;
  }

  // US-64-C04: mọi dòng audit của một buổi theo thứ tự xảy ra (dùng index booking_id + occurred_at).
  findEvents(bookingId: Types.ObjectId, session?: ClientSession): Promise<BookingEvent[]> {
    return this.events
      .find({ booking_id: bookingId })
      .session(session ?? null)
      .sort({ occurred_at: 1, _id: 1 })
      .maxTimeMS(5000)
      .lean<BookingEvent[]>()
      .exec();
  }

  // Spec mục 3: sessions_used của gói và sessions_snapshot của sale; field nào không có thì null.
  async findQuotaSource(membershipId: Types.ObjectId, session?: ClientSession): Promise<{ used: number | null; quota: number | null }> {
    const membership = await this.connection
      .db!.collection("memberships")
      .findOne({ _id: membershipId }, { session, projection: { sessions_used: 1, service_sale_id: 1 } });
    // Gói chỉ lưu số buổi đã dùng, còn tổng số buổi nằm ở lần mua.
    const sale = membership
      ? await this.connection.db!.collection("service_sales").findOne({ _id: membership.service_sale_id }, { session, projection: { sessions_snapshot: 1 } })
      : null;
    return {
      used: membership?.sessions_used === undefined ? null : Number(membership.sessions_used),
      quota: sale?.sessions_snapshot === undefined ? null : Number(sale.sessions_snapshot),
    };
  }
}
