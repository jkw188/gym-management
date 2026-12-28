// Tầng nghiệp vụ: luật tạo, sửa, tìm tài khoản và cung cấp tài khoản cho chức năng liên kết hội viên.
import { Injectable } from '@nestjs/common';
import { ClientSession, Types } from 'mongoose';
import { mapAccount, mapRole, mapUserResponse } from './account.mapper';
import { RoleCode } from './schemas/role.schema';
import { UsersRepository } from './users.repository';
import { ApplicationError, invalidField } from '../../common/errors/application-error';
import { PasswordService } from '../../common/security/password.service';
import { normalizeEmail, normalizeFullName, normalizePhone } from '../../common/utils/normalization';
import { Account, AccountStatus } from './schemas/account.schema';
import { CreateUserDto, ListUsersDto, UpdateUserDto } from './users.dto';
import { duplicateIdentifier, rethrowDuplicate, versionConflict } from './account-errors';
import { isDuplicateKey } from '../../common/http/http-error.filter';
import { MemberRegistrationReader } from '../members/member-registration.reader';
import { ACCESS_CONTEXT, AuthPrincipal } from '../auth/auth.types';

// US-09 bước 2: account có thể liên kết với hồ sơ hội viên (chỉ field cần cho quầy, không có email/role/hash).
export interface MemberLinkCandidate {
  id: string;
  fullName: string;
  phone: string;
  hasTrainerProfile: boolean;
}
// US-09 bước 3: thông tin account đích đọc trong transaction liên kết.
export interface AccountForLink {
  phone: string;
  status: AccountStatus;
  roleCode?: RoleCode;
  hasTrainerProfile: boolean;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly repository: UsersRepository,
    private readonly passwords: PasswordService,
    private readonly members: MemberRegistrationReader,
  ) {}

  // Exact-phone lookup for the counter. Does not grant Staff access to the Admin account list.
  async findMemberLinkAccount(
    filter: { _id: Types.ObjectId } | { phone: string },
    session?: ClientSession,
  ) {
    const account = await this.repository.findLinkAccount(filter, session);
    if (!account) return null;
    const role = await this.repository.findLinkRole(account.role_id, session);
    return {
      id: account._id,
      fullName: account.full_name,
      phone: account.phone,
      eligible: account.status === "ACTIVE" && role?.code === "MEMBER",
      hasTrainer: await this.repository.hasTrainerProfile(account._id, session),
    };
  }

  // Kiểm tra lại ngay trong transaction: người thao tác còn phiên hợp lệ và còn quyền.
  async requireMemberOperator(
    actor: AuthPrincipal,
    session: ClientSession,
  ): Promise<void> {
    const context = actor[ACCESS_CONTEXT];
    const unauthenticated = () =>
      new ApplicationError(401, "UNAUTHENTICATED", "Cần đăng nhập lại");
    if (!context || context.expiresAt * 1000 <= Date.now())
      throw unauthenticated();
    const account = await this.repository.findLinkAccount(
      { _id: new Types.ObjectId(actor.id) },
      session,
    );
    const currentSession = await this.repository.findLinkSession(
      new Types.ObjectId(context.sessionId),
      session,
    );
    if (
      !account ||
      account.status !== "ACTIVE" ||
      Number(account.auth_version) !== context.authVersion ||
      !currentSession ||
      !currentSession.account_id.equals(account._id) ||
      currentSession.revoked_at ||
      currentSession.expires_at.getTime() <= Date.now() ||
      Number(currentSession.auth_version) !== context.authVersion
    )
      throw unauthenticated();
    const role = await this.repository.findLinkRole(account.role_id, session);
    if (role?.code !== "ADMIN" && role?.code !== "STAFF")
      throw new ApplicationError(403, "FORBIDDEN", "Không có quyền truy cập");
  }

  // US-01-F05: chạy TRONG transaction của nơi gọi (RegistrationCodeService.confirm): kiểm lại F02 rồi tạo account MEMBER.
  // Nơi gọi tạo hồ sơ hội viên ngay sau đó trong cùng transaction; lỗi thì rollback cả hai.
  // Dữ liệu đã chuẩn hóa và password đã băm ở nơi gọi (băm ngoài transaction vì argon2 chậm).
  async createRegisteredAccount(
    input: {
      fullName: string;
      phone: string;
      email: string;
      passwordHash: string;
    },
    session: ClientSession,
  ): Promise<Types.ObjectId> {
    // US-01-TC06, TC08, TC09, TC10: thông tin có thể đã đổi kể từ lúc gửi mã nên kiểm lại.
    const role = await this.checkRegistrationAllowed(input.phone, input.email);
    try {
      const account = await this.repository.createAccount(
        {
          roleId: role.id.toHexString(),
          fullName: input.fullName,
          phone: input.phone,
          email: input.email,
          passwordHash: input.passwordHash,
        },
        session,
      );
      return account._id;
    } catch (error) {
      // US-01-TC07: unique index accounts phone/email quyết định khi hai xác nhận cùng vượt qua bước đọc.
      if (isDuplicateKey(error)) throw registrationConflict();
      // Role bị xóa giữa lúc đọc và ghi; không seed lại trong request.
      if (error instanceof ApplicationError && error.code === "NOT_FOUND")
        throw this.roleNotConfigured();
      throw error;
    }
  }

  // US-01-F01/F02: kiểm đã seed role MEMBER, phone/email chưa thuộc account nào và phone chưa có hồ sơ hội viên nào.
  // Dùng chung cho bước gửi mã OTP (US-01 bước 2) và bước tạo tài khoản. Trả role MEMBER để tạo account.
  async checkRegistrationAllowed(phone: string, email?: string) {
    const role = await this.repository.findRoleByCode("MEMBER");
    if (!role) throw this.roleNotConfigured();
    // US-01-TC06: trùng phone hay trùng email đều cùng một thông báo, không nói trùng trường nào.
    if (
      (await this.repository.findIdentifier("phone", phone)) ||
      (email && (await this.repository.findIdentifier("email", email)))
    ) {
      throw registrationConflict();
    }
    // US-01-TC08 (spec 1.1c): phone đã có hồ sơ hội viên (chưa liên kết hay đã liên kết account khác) thì khách ra quầy
    // (US-09), không tự liên kết, không tạo hồ sơ thứ hai vì members.phone unique.
    if (await this.members.hasProfileWithPhone(phone))
      throw registrationNeedsHelp();
    return role;
  }

  // Danh sách tài khoản kèm tên vai trò.
  async list(query: ListUsersDto) {
    if (!Number.isSafeInteger((query.page - 1) * query.limit))
      invalidField("page", "Trang không hợp lệ");
    const roles = await this.repository.listRoles();
    const role = query.roleCode
      ? roles.find((item) => item.code === query.roleCode)
      : undefined;
    const { items, total } = await this.repository.listAccounts(
      query,
      role?.id.toHexString(),
    );
    return {
      items: items.map((account) => {
        const currentRole = roles.find((item) =>
          item.id.equals(account.role_id),
        );
        if (!currentRole) throw this.roleNotConfigured();
        return mapUserResponse(account, currentRole);
      }),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  // US-09 bước 2: tra account theo ĐÚNG số phone đã chuẩn hóa cho nhân viên liên kết hồ sơ hội viên.
  // Chỉ trả account role MEMBER và status ACTIVE, tối đa một (phone unique); không mở danh sách account US-06.
  async findMemberLinkCandidate(
    phone: string,
  ): Promise<MemberLinkCandidate | null> {
    const account = await this.repository.findAccountByPhone(phone);
    // US-09-TC09: account LOCKED hoặc role khác MEMBER coi như không có ứng viên.
    if (!account || account.status !== "ACTIVE") return null;
    const role = await this.repository.findRoleById(
      account.role_id.toHexString(),
    );
    if (role?.code !== "MEMBER") return null;
    return {
      id: account._id.toHexString(),
      fullName: account.full_name,
      phone: account.phone,
      hasTrainerProfile: await this.repository.hasTrainerProfile(account._id),
    };
  }

  // US-09 bước 3: đọc lại account đích trong transaction (sau khi giữ khóa) để MembersService kiểm điều kiện liên kết.
  // Trả null nếu không có account; chỉ trả field cần dùng, không có email/hash.
  async findAccountForLink(
    accountId: string,
    session: ClientSession,
  ): Promise<AccountForLink | null> {
    const account = await this.repository.findAccountInSession(
      new Types.ObjectId(accountId),
      session,
    );
    if (!account) return null;
    const role = await this.repository.findLinkRole(account.role_id, session);
    return {
      phone: account.phone,
      status: account.status,
      roleCode: role?.code,
      hasTrainerProfile: await this.repository.hasTrainerProfile(
        account._id,
        session,
      ),
    };
  }

  // Danh sách vai trò để chọn.
  async listRoles() {
    return {
      items: (await this.repository.listRoles()).map((role) => ({
        code: role.code,
        name: role.name,
      })),
    };
  }

  async detail(id: string) {
    this.validateId(id);
    const account = await this.repository.findAccountById(id);
    if (!account) throw this.notFound();
    return this.response(account);
  }

  // Tạo tài khoản: chuẩn hóa, kiểm tra trùng, băm mật khẩu rồi lưu.
  async create(input: CreateUserDto) {
    const fullName = normalizeFullName(input.fullName);
    const phone = normalizePhone(input.phone);
    const email = normalizeEmail(input.email);
    this.passwords.validate(input.password);
    const role = await this.repository.findRoleByCode(input.roleCode);
    if (!role) throw this.roleNotConfigured();
    await this.checkIdentifiers(phone, email);
    const passwordHash = await this.passwords.hash(input.password);
    try {
      const account = await this.repository.createAccount({
        roleId: role.id.toHexString(),
        fullName,
        phone,
        email,
        passwordHash,
      });
      return mapUserResponse(account, role);
    } catch (error) {
      return rethrowDuplicate(error);
    }
  }

  // Sửa thông tin tài khoản: phải có ít nhất một thay đổi và không trùng người khác.
  async update(id: string, input: UpdateUserDto) {
    this.validateId(id);
    if (
      input.fullName === undefined &&
      input.phone === undefined &&
      input.email === undefined
    ) {
      invalidField(
        "fields",
        "Cần ít nhất một trường fullName, phone hoặc email",
      );
    }
    const fullName =
      input.fullName === undefined
        ? undefined
        : normalizeFullName(input.fullName);
    const phone =
      input.phone === undefined ? undefined : normalizePhone(input.phone);
    const email =
      input.email === undefined
        ? undefined
        : input.email === null
          ? null
          : (normalizeEmail(input.email) ?? null);
    const account = await this.repository.findAccountById(id);
    if (!account) throw this.notFound();
    if (Number(account.version) !== input.version) throw versionConflict();
    const role = await this.repository.findRoleById(
      account.role_id.toHexString(),
    );
    if (!role) throw this.roleNotConfigured();
    const changes: {
      fullName?: string;
      phone?: string;
      email?: string | null;
    } = {};
    if (fullName !== undefined && fullName !== account.full_name)
      changes.fullName = fullName;
    if (phone !== undefined && phone !== account.phone) changes.phone = phone;
    if (email !== undefined && email !== (account.email ?? null))
      changes.email = email;
    if (!Object.keys(changes).length) {
      // Re-read with the expected version: even a no-op must not return a stale form as current.
      const current = await this.repository.findAccountAtVersion(
        id,
        input.version,
      );
      if (!current) return this.failedUpdate(id);
      return mapUserResponse(current, role);
    }
    await this.checkIdentifiers(changes.phone, changes.email ?? undefined, id);
    try {
      const updated = await this.repository.updateAccount(
        id,
        input.version,
        changes,
      );
      if (!updated) return this.failedUpdate(id);
      return mapUserResponse(updated, role);
    } catch (error) {
      return rethrowDuplicate(error);
    }
  }

  private async response(account: Account) {
    const role = await this.repository.findRoleById(
      account.role_id.toHexString(),
    );
    if (!role) throw this.roleNotConfigured();
    return mapUserResponse(account, role);
  }

  // Báo lỗi nếu số điện thoại hoặc email đã có người dùng.
  private async checkIdentifiers(
    phone?: string,
    email?: string,
    excludeId?: string,
  ) {
    if (
      phone &&
      (await this.repository.findIdentifier("phone", phone, excludeId))
    )
      throw duplicateIdentifier("phone");
    if (
      email &&
      (await this.repository.findIdentifier("email", email, excludeId))
    )
      throw duplicateIdentifier("email");
  }

  // Mã tài khoản phải đúng 24 ký tự hex.
  private validateId(id: string) {
    if (!/^[a-f\d]{24}$/i.test(id))
      throw new ApplicationError(
        400,
        "INVALID_ID",
        "ID tài khoản không hợp lệ",
        [{ field: "id", message: "ID tài khoản không hợp lệ" }],
      );
  }
  private notFound() {
    return new ApplicationError(
      404,
      "USER_NOT_FOUND",
      "Không tìm thấy tài khoản",
    );
  }
  private roleNotConfigured() {
    return new ApplicationError(
      409,
      "ROLE_NOT_CONFIGURED",
      "Vai trò chưa được cấu hình, vui lòng kiểm tra seed",
    );
  }
  private async failedUpdate(id: string): Promise<never> {
    if (!(await this.repository.findAccountById(id))) throw this.notFound();
    throw versionConflict();
  }
  async findById(id: string) {
    const account = await this.repository.findAccountById(id);
    return account ? mapAccount(account) : null;
  }
  async findByPhone(phone: string) {
    const account = await this.repository.findAccountByPhone(phone);
    return account ? mapAccount(account) : null;
  }
  async findRoleByCode(code: RoleCode) {
    const role = await this.repository.findRoleByCode(code);
    return role ? mapRole(role) : null;
  }
  async findRoleById(id: string) {
    const role = await this.repository.findRoleById(id);
    return role ? mapRole(role) : null;
  }
  // Internal authentication contract for US-02. Never return credentials from an HTTP controller.
  async findCredentialsByPhone(phone: string) {
    const account = await this.repository.findCredentialsByPhone(phone);
    return account
      ? { account: mapAccount(account), passwordHash: account.password_hash }
      : null;
  }
  // Chỉ đổi mật khẩu khi mật khẩu cũ và phiên bản xác thực chưa bị thay đổi ở nơi khác.
  updatePasswordIfUnchanged(
    id: string,
    oldHash: string,
    authVersion: number,
    newHash: string,
  ) {
    return this.repository.updatePasswordIfUnchanged(
      id,
      oldHash,
      authVersion,
      newHash,
    );
  }
  // Internal contract for US-67. Never return credentials from an HTTP controller.
  async findCredentialsById(id: string) {
    const account = await this.repository.findCredentialsById(id);
    return account
      ? { account: mapAccount(account), passwordHash: account.password_hash }
      : null;
  }
}

// US-01-F02: một thông báo chung cho mọi trường hợp trùng định danh (dùng ở gửi mã OTP và tạo tài khoản).
function registrationConflict(): ApplicationError {
  return new ApplicationError(
    409,
    "REGISTRATION_CONFLICT",
    "Không thể đăng ký với thông tin định danh này. Vui lòng đăng nhập hoặc liên hệ quầy.",
  );
}

// US-01-TC08, TC09: phone đã có hồ sơ hội viên thì khách ra quầy (US-09); không lộ hồ sơ đó.
// export để RegistrationCodeService dùng cùng lỗi khi unique members.phone chặn lúc tạo hồ sơ.
export function registrationNeedsHelp(): ApplicationError {
  return new ApplicationError(
    409,
    "REGISTRATION_NEEDS_HELP",
    "Vui lòng liên hệ quầy để được hỗ trợ đối chiếu thông tin đăng ký.",
  );
}
