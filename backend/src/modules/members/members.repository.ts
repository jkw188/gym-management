// Tầng dữ liệu: đọc/ghi hồ sơ hội viên và lịch sử liên kết tài khoản.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession } from 'mongodb';
import { Model, Types } from 'mongoose';
import { Member } from './schemas/member.schema';
import { MemberLinkEvent } from './schemas/member-link-event.schema';

@Injectable()
export class MembersRepository implements OnModuleInit {
  constructor(
    @InjectModel("Member") private readonly members: Model<Member>,
    @InjectModel("MemberLinkEvent")
    private readonly events: Model<MemberLinkEvent>,
    private readonly config: ConfigService,
  ) {}

  // Chạy khi backend khởi động: tạo index (trừ production) rồi kiểm tra index đã đủ.
  async onModuleInit(): Promise<void> {
    for (const model of [this.members, this.events]) {
      if (this.config.get("nodeEnv") !== "production")
        await model.createIndexes();
      const indexes = await model.collection.listIndexes().toArray();
      for (const [key, options] of model.schema.indexes()) {
        if (
          !indexes.some(
            (index) =>
              JSON.stringify(index.key) === JSON.stringify(key) &&
              !!index.unique === !!options.unique &&
              !index.sparse &&
              index.expireAfterSeconds === undefined &&
              (!index.collation || index.collation.locale === "simple") &&
              JSON.stringify(index.partialFilterExpression) ===
                JSON.stringify(options.partialFilterExpression),
          )
        ) {
          throw new Error(
            "DATABASE_INDEXES_REQUIRED: run npm run ensure-indexes",
          );
        }
      }
    }
  }

  // Đọc một hội viên theo mã.
  findById(id: Types.ObjectId, session?: ClientSession) {
    return this.members
      .findById(id)
      .session(session ?? null)
      .maxTimeMS(5000)
      .lean()
      .exec();
  }
  // US-01-TC08 (spec 1.1c): phone đã có hồ sơ bất kỳ, chưa liên kết hay đã liên kết account khác.
  // Không lọc account_id vì members.phone unique: đã có hồ sơ thì đăng ký không tạo được hồ sơ thứ hai.
  async hasPhone(phone: string): Promise<boolean> {
    return !!(await this.members.exists({ phone }).maxTimeMS(5000).exec());
  }
  // US-17-F01: tìm hồ sơ đã liên kết với account đang đăng nhập; chỉ lấy _id, không tìm theo phone.
  // session (không bắt buộc): truyền vào khi nơi gọi cần đọc cùng snapshot với các truy vấn khác (US-42).
  async findIdByAccountId(
    accountId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<Types.ObjectId | null> {
    const member = await this.members
      .findOne({ account_id: accountId }, { _id: 1 })
      .session(session ?? null)
      .maxTimeMS(5000)
      .lean()
      .exec();
    return member ? member._id : null;
  }
  // Chỉ sửa khi version còn đúng, để không ghi đè thay đổi của người khác.
  updateProfile(
    id: Types.ObjectId,
    version: number,
    set: Partial<
      Pick<Member, "full_name" | "phone" | "birth_date" | "address">
    >,
    unset: Partial<Record<"birth_date" | "address", 1>>,
    actorId: Types.ObjectId,
    session?: ClientSession,
  ) {
    const changed =
      Object.keys(set).length > 0 || Object.keys(unset).length > 0;
    // Even a no-op must atomically match the supplied version. Never save a stale document snapshot.
    return this.members
      .findOneAndUpdate(
        { _id: id, version },
        changed
          ? {
              $set: { ...set, updated_by: actorId, updated_at: new Date() },
              ...(Object.keys(unset).length ? { $unset: unset } : {}),
              $inc: { version: 1 },
            }
          : { $set: { version } },
        {
          session,
          returnDocument: "after",
          timestamps: false,
          runValidators: true,
        },
      )
      .maxTimeMS(5000)
      .lean()
      .exec();
  }
  async isAccountLinked(
    accountId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<boolean> {
    return !!(await this.members
      .exists({ account_id: accountId })
      .session(session ?? null)
      .exec());
  }
  // accountId (không bắt buộc): US-01-F05 tự đăng ký tạo hồ sơ đã liên kết sẵn account mới.
  // Quầy tạo hồ sơ (US-09) không truyền accountId nên hồ sơ không có field account_id.
  async insert(
    input: {
      fullName: string;
      phone: string;
      birthDate?: string;
      address?: string;
      accountId?: Types.ObjectId;
    },
    actorId: Types.ObjectId,
    session: ClientSession,
  ) {
    const id = new Types.ObjectId();
    const [member] = await this.members.create(
      [
        {
          _id: id,
          id,
          member_code: `HV-${id.toHexString()}`,
          full_name: input.fullName,
          phone: input.phone,
          birth_date: input.birthDate,
          address: input.address,
          ...(input.accountId ? { account_id: input.accountId } : {}),
          created_by: actorId,
          updated_by: actorId,
          service_revision: 0n,
          version: 0,
        },
      ],
      { session },
    );
    return member.toObject();
  }
  // Gắn tài khoản vào hồ sơ, chỉ khi hồ sơ chưa có tài khoản và version còn đúng.
  link(
    id: Types.ObjectId,
    version: number,
    accountId: Types.ObjectId,
    actorId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ) {
    return this.members
      .findOneAndUpdate(
        { _id: id, version, account_id: { $exists: false } },
        {
          $set: { account_id: accountId, updated_by: actorId, updated_at: now },
          $inc: { version: 1 },
        },
        {
          session,
          returnDocument: "after",
          timestamps: false,
          runValidators: true,
        },
      )
      .lean()
      .exec();
  }
  async insertLinkEvent(
    input: Omit<MemberLinkEvent, "_id">,
    session: ClientSession,
  ): Promise<void> {
    await this.events.create([input], { session });
  }
}
