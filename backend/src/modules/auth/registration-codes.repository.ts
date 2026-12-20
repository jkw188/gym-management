// Tầng dữ liệu: nơi duy nhất đọc/ghi collection registration_codes (mã OTP đăng ký của US-01).
// Bước 1 chỉ có tạo bản ghi và kiểm index; các thao tác tìm/đánh dấu mã được thêm ở bước 2–3.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { RegistrationCode } from './schemas/registration-code.schema';

export interface NewRegistrationCode {
  email: string;
  phone: string;
  challengeHash: string;
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
}

@Injectable()
export class RegistrationCodesRepository implements OnModuleInit {
  constructor(
    @InjectModel('RegistrationCode') private readonly codes: Model<RegistrationCode>,
    private readonly config: ConfigService,
  ) {}

  // Giống password_resets: ngoài production thì tự tạo index; production chỉ kiểm tra index đã có,
  // thiếu thì dừng app và yêu cầu chạy npm run ensure-indexes.
  async onModuleInit(): Promise<void> {
    if (this.config.get('nodeEnv') !== 'production') await this.codes.createIndexes();
    const actual = await this.codes.collection.listIndexes().toArray();
    for (const [key, options] of this.codes.schema.indexes()) {
      const found = actual.some(index =>
        JSON.stringify(index.key) === JSON.stringify(key) &&
        Boolean(index.unique) === Boolean(options.unique) &&
        index.expireAfterSeconds === options.expireAfterSeconds);
      if (!found) throw new Error('DATABASE_INDEXES_REQUIRED: run npm run ensure-indexes');
    }
  }

  // US-01-F03: lưu mã mới, chỉ có hash; attempts bắt đầu từ 0.
  async create(input: NewRegistrationCode, session: ClientSession): Promise<Types.ObjectId> {
    const [code] = await this.codes.create([{
      email: input.email,
      phone: input.phone,
      challenge_hash: input.challengeHash,
      token_hash: input.tokenHash,
      attempts: 0,
      created_at: input.createdAt,
      expires_at: input.expiresAt,
    }], { session });
    return code._id;
  }
}
