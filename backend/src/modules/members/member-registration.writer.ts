// Tầng dữ liệu (US-01-F05): thao tác ghi DUY NHẤT mà luồng tự đăng ký được dùng trên members –
// tạo hồ sơ hội viên đã liên kết account vừa đăng ký. Chỉ AuthModule dùng, trong transaction của
// RegistrationCodeService.confirm. Tách khỏi MemberRegistrationReader (chỉ đọc, UsersModule dùng) để luồng đăng ký
// không có quyền sửa/liên kết hồ sơ có sẵn của quầy.
import { Injectable } from "@nestjs/common";
import { ClientSession, Types } from "mongoose";
import { MembersRepository } from "./members.repository";

@Injectable()
export class MemberRegistrationWriter {
  constructor(private readonly members: MembersRepository) {}

  // Chạy trong transaction của nơi gọi. Người tạo (created_by/updated_by) chính là account mới, vì khách tự đăng ký.
  async createForAccount(
    input: { fullName: string; phone: string; accountId: Types.ObjectId },
    session: ClientSession,
  ): Promise<void> {
    await this.members.insert(
      {
        fullName: input.fullName,
        phone: input.phone,
        accountId: input.accountId,
      },
      input.accountId,
      session,
    );
  }
}
