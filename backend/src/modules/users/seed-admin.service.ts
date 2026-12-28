// Tầng nghiệp vụ: tạo tài khoản Admin đầu tiên cho hệ thống.
import { Injectable } from '@nestjs/common';
import { ApplicationError } from '../../common/errors/application-error';
import { isDuplicateKey } from '../../common/http/http-error.filter';
import { PasswordService } from '../../common/security/password.service';
import { normalizeEmail, normalizeFullName, normalizePhone } from '../../common/utils/normalization';
import { UsersRepository } from './users.repository';
import { Account } from './schemas/account.schema';
import { ROLE_CODES } from './schemas/role.schema';

export interface SeedAdminInput {
  phone: string;
  fullName: string;
  password: string;
  email?: string;
}

@Injectable()
export class SeedAdminService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwords: PasswordService,
  ) {}

  // Tạo các vai trò và Admin đầu tiên. Đã có rồi thì giữ nguyên, nên chạy lại nhiều lần vẫn an toàn.
  async run(input: SeedAdminInput): Promise<"created" | "unchanged"> {
    // Kiểm tra và chuẩn hóa thông tin Admin trước khi ghi gì vào database.
    const phone = normalizePhone(input.phone);
    const fullName = normalizeFullName(input.fullName);
    const email = normalizeEmail(input.email);
    this.passwords.validate(input.password);
    // Tạo đủ bốn vai trò nếu chưa có.
    const names = { ADMIN: "Quản trị viên", STAFF: "Nhân viên", TRAINER: "PT", MEMBER: "Hội viên" };
    for (const code of ROLE_CODES) await this.users.ensureRole(code, names[code]);
    const role = await this.users.findRoleByCode("ADMIN");
    if (!role) throw new Error("SEED_ROLE_MISSING");
    // Số điện thoại đã có tài khoản: chỉ chấp nhận nếu đó đúng là Admin đang hoạt động, không thì báo lỗi.
    const verifyExisting = (account: Account | null) => {
      if (!account || !account.role_id.equals(role.id) || account.status !== "ACTIVE" || !account.id.equals(account._id)) {
        throw new ApplicationError(409, "SEED_ADMIN_CONFLICT", "Số điện thoại không thuộc Admin đang hoạt động");
      }
      return "unchanged" as const;
    };
    const existing = await this.users.findAccountByPhone(phone);
    if (existing) return verifyExisting(existing);
    // Chưa có thì băm mật khẩu và tạo Admin.
    const passwordHash = await this.passwords.hash(input.password);
    try {
      await this.users.createAccount({ roleId: role.id.toHexString(), phone, fullName, email, passwordHash });
      return "created";
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // Bị trùng: chỉ coi là xong nếu số điện thoại này đã là Admin; trùng mỗi email thì vẫn là lỗi.
      return verifyExisting(await this.users.findAccountByPhone(phone));
    }
  }
}
