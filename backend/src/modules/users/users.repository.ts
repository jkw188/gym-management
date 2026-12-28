// Tầng dữ liệu: đọc/ghi tài khoản và đọc vai trò.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, QueryFilter, Types, UpdateQuery } from 'mongoose';
import { ApplicationError } from '../../common/errors/application-error';
import { isDuplicateKey } from '../../common/http/http-error.filter';
import { normalizeEmail, normalizeFullName, normalizePhone, validateObjectId } from '../../common/utils/normalization';
import { Account } from './schemas/account.schema';
import { Role, ROLE_CODES, RoleCode } from './schemas/role.schema';
import { ListUsersDto } from './users.dto';
import { AuthSession } from '../auth/schemas/auth-session.schema';

export interface CreateAccountInput {
  roleId: string;
  fullName: string;
  phone: string;
  email?: string;
  passwordHash: string;
}
export interface AccountChanges {
  fullName?: string;
  phone?: string;
  email?: string | null;
  birthDate?: string | null;
  address?: string | null;
}

@Injectable()
export class UsersRepository implements OnModuleInit {
  private indexesReady = false;
  constructor(
    @InjectModel("Account")
    private readonly accounts: Model<Account>,
    @InjectModel("Role")
    private readonly roles: Model<Role>,
    private readonly config: ConfigService,
  ) {}

  // Chạy khi backend khởi động: tạo index (trừ production) rồi kiểm tra index đã đủ.
  async onModuleInit(): Promise<void> {
    if (this.config.get("nodeEnv") !== "production") {
      await Promise.all([this.accounts.createIndexes(), this.roles.createIndexes()]);
    }
    // Ở production chỉ kiểm tra index đã có đúng chưa, không tự tạo hay xóa.
    for (const model of [this.accounts, this.roles]) {
      const actual = await model.collection.listIndexes().toArray();
      for (const [key, options] of model.schema.indexes()) {
        if (
          !actual.some(
            (index) =>
              JSON.stringify(index.key) === JSON.stringify(key) &&
              index.unique === true &&
              JSON.stringify(index.partialFilterExpression) === JSON.stringify(options.partialFilterExpression),
          )
        ) {
          throw new Error("DATABASE_INDEXES_REQUIRED: run npm run ensure-indexes");
        }
      }
    }
    this.indexesReady = true;
  }

  // Đọc tài khoản theo mã; không có thì trả null.
  findAccountById(id: string) {
    return this.accounts
      .findOne({ id: new Types.ObjectId(validateObjectId(id)) })
      .maxTimeMS(5000)
      .exec();
  }
  // Đọc tài khoản theo số điện thoại đã chuẩn hóa.
  findAccountByPhone(phone: string) {
    return this.accounts.findOne({ phone: normalizePhone(phone) }).exec();
  }
  // Như trên nhưng lấy thêm bản băm mật khẩu; bình thường field này bị ẩn khỏi kết quả đọc.
  findCredentialsByPhone(phone: string) {
    return this.accounts
      .findOne({ phone: normalizePhone(phone) })
      .select("+password_hash")
      .exec();
  }
  // Đọc tài khoản theo mã, kèm bản băm mật khẩu.
  findCredentialsById(id: string) {
    return this.accounts
      .findOne({ id: new Types.ObjectId(validateObjectId(id)) })
      .select("+password_hash")
      .maxTimeMS(5000)
      .exec();
  }
  findRoleByCode(code: RoleCode) {
    return this.roles.findOne({ code }).exec();
  }
  findRoleById(id: string) {
    return this.roles.findOne({ id: new Types.ObjectId(validateObjectId(id)) }).exec();
  }

  // US-09 internal reads use the transaction snapshot and the existing account schema.
  findLinkAccount(filter: { _id: Types.ObjectId } | { phone: string }, session?: ClientSession) {
    return this.accounts
      .findOne(filter)
      .session(session ?? null)
      .exec();
  }
  findLinkRole(id: Types.ObjectId, session?: ClientSession) {
    return this.roles
      .findById(id)
      .session(session ?? null)
      .exec();
  }
  findLinkSession(id: Types.ObjectId, session: ClientSession) {
    return this.accounts.db.db!.collection<AuthSession>("auth_sessions").findOne({ _id: id }, { session });
  }
  // Tài khoản này đã gắn với hồ sơ PT nào chưa.
  async hasTrainerProfile(accountId: Types.ObjectId, session?: ClientSession): Promise<boolean> {
    return !!(await this.accounts.db.collection("trainers").findOne({ account_id: accountId }, { session, projection: { _id: 1 } }));
  }

  // Đọc các vai trò theo đúng thứ tự khai báo.
  async listRoles() {
    const roles = await this.roles
      .find({ code: { $in: ROLE_CODES } })
      .maxTimeMS(5000)
      .exec();
    return roles.sort((left, right) => ROLE_CODES.indexOf(left.code) - ROLE_CODES.indexOf(right.code));
  }

  // Tìm tài khoản theo vai trò, trạng thái, từ khóa, có chia trang.
  async listAccounts(query: ListUsersDto, roleId?: string) {
    const filter: QueryFilter<Account> = {};
    // Lọc theo vai trò; vai trò không có trong database thì dùng $in rỗng để kết quả là không có ai.
    if (query.roleCode) filter.role_id = roleId ? new Types.ObjectId(roleId) : { $in: [] };
    if (query.status) filter.status = query.status;
    // Có từ khóa thì tìm trong họ tên, email hoặc số điện thoại.
    const term = query.q?.trim().replace(/\s+/g, " ");
    if (term) {
      // Thêm dấu \ trước các ký tự đặc biệt để MongoDB tìm đúng chữ người dùng gõ; "i" là không phân biệt hoa thường.
      const literal = (value: string) => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      // Từ khóa là số điện thoại đủ số thì chuẩn hóa về dạng +84….
      let phoneTerm = term;
      try {
        phoneTerm = normalizePhone(term);
      } catch (error) {
        if (!(error instanceof ApplicationError) || error.status !== 400) throw error;
        // Gõ một phần số điện thoại cũng tìm được: bỏ dấu cách, dấu chấm rồi đổi số 0 đầu thành +84.
        if (/^[+\d\s.()\-]+$/.test(term)) {
          const digits = term.replace(/[\s.()\-]/g, "");
          if (/^\+?\d+$/.test(digits)) phoneTerm = digits.replace(/^0/, "+84").replace(/^84/, "+84");
        }
      }
      filter.$or = [{ full_name: literal(term) }, { email: literal(term.toLowerCase()) }, { phone: literal(phoneTerm) }];
    }
    // Lấy một trang (mới nhất trước) và đếm tổng số, chạy cùng lúc.
    const [items, total] = await Promise.all([
      this.accounts
        .find(filter)
        .sort({ created_at: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .maxTimeMS(5000)
        .exec(),
      this.accounts.countDocuments(filter).maxTimeMS(5000).exec(),
    ]);
    return { items, total };
  }

  // Số điện thoại hoặc email này đã có người dùng chưa; excludeId là chính tài khoản đang sửa.
  findIdentifier(field: "phone" | "email", value: string, excludeId?: string) {
    return this.accounts
      .exists({ [field]: value, ...(excludeId ? { _id: { $ne: new Types.ObjectId(excludeId) } } : {}) })
      .maxTimeMS(5000)
      .exec();
  }

  // Đọc tài khoản chỉ khi version còn đúng; đã bị sửa thì trả null.
  findAccountAtVersion(id: string, version: number) {
    return this.accounts
      .findOne({ _id: new Types.ObjectId(id), version })
      .maxTimeMS(5000)
      .exec();
  }

  // Sửa tài khoản khi version còn đúng. Giá trị null nghĩa là xóa ô đó.
  updateAccount(id: string, version: number, changes: AccountChanges) {
    const fields = { full_name: changes.fullName, phone: changes.phone, email: changes.email, birth_date: changes.birthDate, address: changes.address };
    // Chia thay đổi làm hai nhóm: set = ghi giá trị mới, unset = xóa ô (giá trị null).
    const set: Record<string, string> = {};
    const unset: Record<string, ""> = {};
    for (const [field, value] of Object.entries(fields)) {
      if (value === null) unset[field] = "";
      else if (value !== undefined) set[field] = value;
    }
    const update: UpdateQuery<Account> = { $set: set, $inc: { version: 1 } };
    if (Object.keys(unset).length) update.$unset = unset;
    // Đổi số điện thoại hoặc email thì tăng auth_version để các phiên cũ phải đăng nhập lại.
    if (changes.phone !== undefined || changes.email !== undefined) update.$inc!.auth_version = 1;
    return this.accounts
      .findOneAndUpdate({ _id: new Types.ObjectId(id), version }, update, { returnDocument: "after", runValidators: true, maxTimeMS: 5000 })
      .exec();
  }

  // US-67-F03: chỉ ghi khi hash, auth_version và status vẫn như lúc đọc; trả false nếu đã có thay đổi khác chen vào.
  // Không lọc theo version nên sửa tên đồng thời không làm lệnh này thất bại (US-67-TC09).
  async updatePasswordIfUnchanged(id: string, oldHash: string, authVersion: number, newHash: string): Promise<boolean> {
    const filter: QueryFilter<Account> = { _id: new Types.ObjectId(id), password_hash: oldHash, auth_version: authVersion, status: "ACTIVE" };
    const update = {
      $set: { password_hash: newHash, password_changed_at: new Date() },
      // $inc tự tạo recovery_revision bằng 1 nếu record cũ chưa có field này.
      $inc: { version: 1, auth_version: 1, recovery_revision: 1n },
    };
    const result = await this.accounts.updateOne(filter, update, { runValidators: true }).maxTimeMS(5000).exec();
    return result.modifiedCount === 1;
  }

  // US-05-F01: tìm account theo email đã chuẩn hóa (chữ thường, bỏ khoảng trắng hai đầu).
  findAccountByEmail(email: string) {
    return this.accounts.findOne({ email }).maxTimeMS(5000).exec();
  }

  // US-05-F05: đọc lại account bên trong transaction để kiểm tra trạng thái và cooldown mới nhất.
  findAccountInSession(id: Types.ObjectId, session: ClientSession) {
    return this.accounts.findById(id).session(session).exec();
  }

  // US-05-F05: yêu cầu mã được chấp nhận thì ghi revision mới và thời điểm yêu cầu; không đổi auth_version, version.
  async startRecovery(id: Types.ObjectId, recoveryRevision: bigint, requestedAt: Date, session: ClientSession): Promise<void> {
    await this.accounts
      .updateOne({ _id: id }, { $set: { recovery_revision: recoveryRevision, recovery_requested_at: requestedAt } }, { session, runValidators: true })
      .exec();
  }

  // US-05-F06: đặt lại mật khẩu trong transaction. Tăng auth_version để mọi access/refresh token cũ thành 401 (US-05-TC12),
  // tăng recovery_revision để mọi challenge khác của account mất hiệu lực. updated_at do timestamps của schema tự ghi.
  async resetPassword(id: Types.ObjectId, passwordHash: string, changedAt: Date, session: ClientSession): Promise<void> {
    await this.accounts
      .updateOne(
        { _id: id },
        { $set: { password_hash: passwordHash, password_changed_at: changedAt }, $inc: { version: 1, auth_version: 1, recovery_revision: 1n } },
        { session, runValidators: true },
      )
      .exec();
  }

  // session (không bắt buộc): US-01-F05 truyền vào để tạo account cùng transaction với hồ sơ hội viên.
  // Không truyền thì ghi ngay như trước (Admin tạo account US-06).
  async createAccount(input: CreateAccountInput, session?: ClientSession) {
    if (!this.indexesReady) throw new ApplicationError(503, "DATABASE_UNAVAILABLE", "Cơ sở dữ liệu chưa sẵn sàng");
    // Vai trò phải tồn tại rồi mới tạo tài khoản.
    const roleId = new Types.ObjectId(validateObjectId(input.roleId));
    if (!(await this.roles.exists({ id: roleId }).session(session ?? null))) throw new ApplicationError(404, "NOT_FOUND", "Không tìm thấy vai trò");
    const email = normalizeEmail(input.email);
    const [account] = await this.accounts.create(
      [
        {
          role_id: roleId,
          full_name: normalizeFullName(input.fullName),
          phone: normalizePhone(input.phone),
          ...(email ? { email } : {}),
          password_hash: input.passwordHash,
        },
      ],
      { session },
    );
    return account;
  }

  // Lấy vai trò, chưa có thì tạo; chạy cùng lúc nhiều nơi vẫn chỉ có một.
  async ensureRole(code: RoleCode, name: string) {
    const id = new Types.ObjectId();
    const now = new Date();
    try {
      // upsert: có rồi thì trả về bản đang có, chưa có thì tạo mới với các giá trị trong $setOnInsert.
      return await this.roles
        .findOneAndUpdate(
          { code },
          { $setOnInsert: { _id: id, id, code, name, created_at: now, updated_at: now } },
          { upsert: true, returnDocument: "after", runValidators: true, timestamps: false },
        )
        .orFail()
        .exec();
    } catch (error) {
      // Lỗi trùng nghĩa là nơi khác vừa tạo xong, đọc lại bản đó mà dùng.
      if (!isDuplicateKey(error)) throw error;
      const winner = await this.findRoleByCode(code);
      if (!winner || !winner.id.equals(winner._id)) throw error;
      return winner;
    }
  }
}
