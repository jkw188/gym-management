// Tầng nghiệp vụ: luật xem và sửa hồ sơ cá nhân.
import { Injectable } from '@nestjs/common';
import { ApplicationError, invalidField } from '../../common/errors/application-error';
import { normalizeAddress, normalizeBirthDate, normalizeEmail, normalizeFullName, normalizePhone, todayInVietnam } from '../../common/utils/normalization';
import { AuthPrincipal } from '../auth/auth.types';
import { duplicateIdentifier, rethrowDuplicate, versionConflict } from '../users/account-errors';
import { AccountChanges, UsersRepository } from '../users/users.repository';
import { UpdateProfileDto } from './profile.dto';
import { mapProfileResponse } from './profile.mapper';

const EDITABLE_FIELDS = ["fullName", "phone", "email", "birthDate", "address"] as const;

// todayInVietnam xuất lại từ đây vì test US-04 (profile.integration-spec.ts) đang import từ file này.
export { todayInVietnam };

@Injectable()
export class ProfileService {
  constructor(private readonly repository: UsersRepository) {}

  // Đọc hồ sơ của chính người đang đăng nhập. Tài khoản không còn thì yêu cầu đăng nhập lại.
  async get(user: AuthPrincipal) {
    const account = await this.repository.findAccountById(user.id);
    if (!account) throw this.unauthenticated();
    return mapProfileResponse(account, user.roleCode);
  }

  // Sửa hồ sơ của mình: phải có ít nhất một thay đổi, chuẩn hóa từng ô rồi lưu.
  async update(user: AuthPrincipal, input: UpdateProfileDto) {
    // Không gửi trường nào để sửa thì báo lỗi.
    if (EDITABLE_FIELDS.every((field) => input[field] === undefined)) {
      invalidField("fields", "Cần ít nhất một trường fullName, phone, email, birthDate hoặc address");
    }

    // Chuẩn hóa dữ liệu gửi lên. undefined = không gửi nên giữ nguyên; null = muốn xóa trống ô đó.
    const requested: AccountChanges = {
      fullName: input.fullName === undefined ? undefined : normalizeFullName(input.fullName),
      phone: input.phone === undefined ? undefined : normalizePhone(input.phone),
      email: input.email === undefined ? undefined : input.email === null ? null : (normalizeEmail(input.email) ?? null),
      birthDate: input.birthDate === undefined ? undefined : normalizeBirthDate(input.birthDate),
      address: input.address === undefined ? undefined : normalizeAddress(input.address),
    };

    // Đọc hồ sơ hiện tại. version khác nghĩa là hồ sơ đã bị sửa ở nơi khác sau khi mở form.
    const account = await this.repository.findAccountById(user.id);
    if (!account) throw this.unauthenticated();
    if (Number(account.version) !== input.version) throw versionConflict();

    // Đưa hồ sơ đang lưu về cùng khuôn để so từng ô.
    const current: AccountChanges = {
      fullName: account.full_name,
      phone: account.phone,
      email: account.email ?? null,
      birthDate: account.birth_date ?? null,
      address: account.address ?? null,
    };
    // Chỉ giữ lại những ô thật sự khác giá trị đang lưu.
    const changes: AccountChanges = {};
    for (const field of EDITABLE_FIELDS) {
      const value = requested[field];
      if (value !== undefined && value !== current[field]) Object.assign(changes, { [field]: value });
    }

    // Không có gì khác: không ghi, nhưng vẫn kiểm tra version để không trả về dữ liệu cũ.
    if (!Object.keys(changes).length) {
      const unchanged = await this.repository.findAccountAtVersion(account._id.toHexString(), input.version);
      if (!unchanged) throw versionConflict();
      return { profile: mapProfileResponse(unchanged, user.roleCode), reauthenticationRequired: false };
    }

    // Đổi số điện thoại hoặc email thì không được trùng với tài khoản khác.
    if (changes.phone && (await this.repository.findIdentifier("phone", changes.phone, account._id.toHexString()))) {
      throw duplicateIdentifier("phone");
    }
    if (changes.email && (await this.repository.findIdentifier("email", changes.email, account._id.toHexString()))) {
      throw duplicateIdentifier("email");
    }

    try {
      // Lưu kèm điều kiện version; trả null nghĩa là vừa có người khác sửa trước.
      const updated = await this.repository.updateAccount(account._id.toHexString(), input.version, changes);
      if (!updated) throw versionConflict();
      // Số điện thoại và email dùng để nhận diện tài khoản, nên đổi thì phải đăng nhập lại.
      const reauthenticationRequired = changes.phone !== undefined || changes.email !== undefined;
      return { profile: mapProfileResponse(updated, user.roleCode), reauthenticationRequired };
    } catch (error) {
      // Hai người lưu cùng số điện thoại một lúc thì index unique của database chặn, đổi thành lỗi dễ hiểu.
      return rethrowDuplicate(error);
    }
  }

  // Lỗi 401 khi tài khoản không còn tồn tại.
  private unauthenticated() {
    return new ApplicationError(401, "UNAUTHENTICATED", "Cần đăng nhập lại");
  }
}
