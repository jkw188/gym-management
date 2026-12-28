// Cấu hình NestJS (US-09 bước 2–3): module dữ liệu hồ sơ hội viên, gồm model members, member_link_events, MembersRepository và
// MemberRegistrationReader/Writer. Tách riêng để UsersModule, AuthModule (US-01) và MembersModule cùng dùng mà không import vòng.
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MemberOwnerReader } from './member-owner.reader';
import { MemberRegistrationReader } from './member-registration.reader';
import { MemberRegistrationWriter } from './member-registration.writer';
import { MembersRepository } from './members.repository';
import { MemberLinkEventSchema } from './schemas/member-link-event.schema';
import { MemberSchema } from './schemas/member.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: "Member", schema: MemberSchema },
      // US-09 bước 3: audit liên kết hồ sơ – account.
      { name: "MemberLinkEvent", schema: MemberLinkEventSchema },
    ]),
  ],
  providers: [
    MembersRepository,
    MemberRegistrationReader,
    MemberRegistrationWriter,
    MemberOwnerReader,
  ],
  // MembersRepository chỉ dành cho MembersModule; module khác chỉ dùng reader/writer: UsersModule dùng MemberRegistrationReader (US-01),
  // AuthModule dùng MemberRegistrationWriter trong RegistrationCodeService.confirm (US-01-F05), MembershipsModule (US-17) dùng MemberOwnerReader.
  exports: [
    MembersRepository,
    MemberRegistrationReader,
    MemberRegistrationWriter,
    MemberOwnerReader,
  ],
})
export class MembersDataModule {}
