// Tầng nghiệp vụ: luật khóa/mở tài khoản và đổi vai trò.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { ApplicationError, invalidField } from '../../common/errors/application-error';
import { TransactionRunner } from '../../infrastructure/transaction/transaction-runner';
import { ACCESS_CONTEXT, AuthPrincipal } from '../auth/auth.types';
import { AuthSession } from '../auth/schemas/auth-session.schema';
import { mapUserResponse } from './account.mapper';
import { versionConflict } from './account-errors';
import { ChangeRoleDto, ChangeSecurityResponseDto, ChangeStatusDto } from './account-security.dto';
import { Account } from './schemas/account.schema';
import { Role, RoleCode, ROLE_CODES } from './schemas/role.schema';
import { ACCOUNT_ADMINISTRATION, SecurityState } from './schemas/security-state.schema';
import { SecurityEvent } from './schemas/security-event.schema';

type Change = { status: ChangeStatusDto["status"] } | { roleCode: RoleCode };

@Injectable()
export class AccountSecurityService implements OnModuleInit {
  constructor(
    @InjectModel("Account") private readonly accounts: Model<Account>,
    @InjectModel("Role") private readonly roles: Model<Role>,
    @InjectModel("AuthSession") private readonly sessions: Model<AuthSession>,
    @InjectModel("SecurityState") private readonly state: Model<SecurityState>,
    @InjectModel("SecurityEvent") private readonly events: Model<SecurityEvent>,
    private readonly transactions: TransactionRunner,
    private readonly config: ConfigService,
  ) {}

  // Chạy khi backend khởi động: tạo index (trừ production) rồi kiểm tra index đã đủ.
  async onModuleInit(): Promise<void> {
    if (this.config.get("nodeEnv") !== "production") await this.events.createIndexes();
    const indexes = await this.events.collection.listIndexes().toArray();
    for (const [key] of this.events.schema.indexes()) {
      if (!indexes.some((index) => JSON.stringify(index.key) === JSON.stringify(key))) {
        throw new Error("DATABASE_INDEXES_REQUIRED: run npm run ensure-indexes");
      }
    }
  }

  // Khóa hoặc mở tài khoản; phần kiểm tra và ghi nằm ở change.
  changeStatus(actor: AuthPrincipal, id: string, input: ChangeStatusDto, requestId: string) {
    return this.change(actor, id, input.version, input.reason, { status: input.status }, requestId);
  }

  // Đổi vai trò. Chức năng nào sau này đổi vai trò, trạng thái hay liên kết hồ sơ cũng phải dùng chung khóa này.
  changeRole(actor: AuthPrincipal, id: string, input: ChangeRoleDto, requestId: string) {
    return this.change(actor, id, input.version, input.reason, { roleCode: input.roleCode }, requestId);
  }

  // Dùng chung cho mọi lệnh cần khóa quản trị: đổi role/khóa account (US-07, US-08) và liên kết hồ sơ (US-09-F06).
  // Phải gọi ĐẦU TIÊN trong transaction: ghi tăng security_state để mọi lệnh quản trị trên mọi instance chạy lần lượt,
  // rồi kiểm lại người thực hiện (account ACTIVE, phiên chưa thu hồi/hết hạn, auth_version khớp token, role cho phép).
  async lockAndVerifyActor(actor: AuthPrincipal, allowedRoles: RoleCode[], session: ClientSession) {
    // Mọi thao tác quản trị đều ghi vào cùng một document, nên MongoDB buộc chúng chạy lần lượt.
    const lock = await this.state.updateOne({ _id: ACCOUNT_ADMINISTRATION }, { $inc: { revision: 1n } }, { session }).exec();
    // Không có document khóa nghĩa là chưa chạy lệnh khởi tạo dữ liệu.
    if (lock.matchedCount !== 1) throw new ApplicationError(503, "SECURITY_STATE_NOT_READY", "Chưa khởi tạo bảo vệ tài khoản. Cần chạy ensure-indexes");
    // Lấy thông tin phiên; thiếu hoặc token đã hết hạn thì phải đăng nhập lại.
    const context = actor[ACCESS_CONTEXT];
    if (!context || context.expiresAt * 1000 <= Date.now()) throw new ApplicationError(401, "UNAUTHENTICATED", "Cần đăng nhập lại");
    const currentActor = await this.accounts.findById(actor.id).session(session).exec();
    const currentSession = await this.sessions.findById(context.sessionId).session(session).exec();
    // Bắt đăng nhập lại nếu: tài khoản không còn hoặc bị khóa; phiên bản xác thực đã đổi;
    // phiên không còn, thuộc người khác, đã thu hồi, đã hết hạn hoặc khác phiên bản với token.
    if (
      !currentActor ||
      currentActor.status !== "ACTIVE" ||
      Number(currentActor.auth_version) !== context.authVersion ||
      !currentSession ||
      !currentSession.account_id.equals(currentActor._id) ||
      currentSession.revoked_at ||
      currentSession.expires_at.getTime() <= Date.now() ||
      Number(currentSession.auth_version) !== context.authVersion
    ) {
      throw new ApplicationError(401, "UNAUTHENTICATED", "Cần đăng nhập lại");
    }
    // Vai trò hiện tại trong database phải nằm trong danh sách được phép.
    const actorRole = await this.roles.findById(currentActor.role_id).session(session).exec();
    if (!actorRole || !allowedRoles.includes(actorRole.code)) throw new ApplicationError(403, "FORBIDDEN", "Không có quyền truy cập");
    return currentActor;
  }

  // Phần chung của khóa tài khoản và đổi vai trò: kiểm tra người làm, không cho mất Admin cuối cùng, ghi kèm lịch sử.
  private async change(
    actor: AuthPrincipal,
    id: string,
    version: number,
    reason: string,
    change: Change,
    requestId: string,
  ): Promise<ChangeSecurityResponseDto> {
    // Kiểm tra dữ liệu gửi lên: mã tài khoản, version, lý do 10–500 ký tự, trạng thái hoặc vai trò hợp lệ.
    if (!/^[a-f\d]{24}$/i.test(id)) throw new ApplicationError(400, "INVALID_ID", "ID tài khoản không hợp lệ");
    if (!Number.isInteger(version) || version < 0 || version > 2147483647) invalidField("version", "Version không hợp lệ");
    if (typeof reason !== "string" || reason.trim().length < 10 || reason.trim().length > 500) invalidField("reason", "Lý do phải có 10–500 ký tự");
    if ("status" in change ? !["ACTIVE", "LOCKED"].includes(change.status) : !ROLE_CODES.includes(change.roleCode))
      invalidField("fields", "Trạng thái hoặc vai trò không hợp lệ");
    try {
      return await this.transactions.run(async (session) => {
        // Bước 1: giữ khóa quản trị và kiểm tra người thao tác đúng là Admin.
        const currentActor = await this.lockAndVerifyActor(actor, ["ADMIN"], session);
        // Bước 2: đọc tài khoản cần đổi; version khác nghĩa là đã bị người khác sửa.
        const target = await this.accounts.findById(id).session(session).exec();
        if (!target) throw new ApplicationError(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản");
        if (Number(target.version) !== version) throw versionConflict();
        // Bước 3: xác định vai trò cũ và mới. Nếu chỉ khóa/mở tài khoản thì vai trò giữ nguyên.
        const oldRole = await this.roles.findById(target.role_id).session(session).exec();
        const nextRole = "roleCode" in change ? await this.roles.findOne({ code: change.roleCode }).session(session).exec() : oldRole;
        if (!oldRole) throw new ApplicationError(503, "SERVICE_UNAVAILABLE", "Vai trò hiện tại chưa được cấu hình");
        if (!nextRole) throw new ApplicationError(409, "ROLE_NOT_CONFIGURED", "Vai trò đích chưa được cấu hình, cần kiểm tra seed");
        // Bước 4: giá trị mới giống giá trị cũ thì trả về luôn, không ghi gì.
        const changed = "status" in change ? target.status !== change.status : oldRole.code !== nextRole.code;
        if (!changed) return { user: mapUserResponse(target, oldRole), changed: false, reauthenticationRequired: false };
        // Bước 5: đổi vai trò thì tài khoản không được đang gắn với hồ sơ hội viên hoặc PT.
        if ("roleCode" in change) {
          // Kiểm tra này nằm trong cùng khóa và transaction với việc liên kết hồ sơ,
          // nên không thể có hồ sơ được liên kết chen vào giữa lúc kiểm tra và lúc ghi.
          for (const collection of ["members", "trainers"]) {
            const profile = await this.accounts.db.collection(collection).findOne({ account_id: target._id }, { session, projection: { _id: 1 } });
            if (profile)
              throw new ApplicationError(
                409,
                "ROLE_IN_USE",
                "Tài khoản có hồ sơ hội viên hoặc PT liên kết. Cần xử lý hồ sơ qua module quản trị trước khi đổi vai trò",
              );
          }
        }
        // Bước 6: thao tác này có làm mất một Admin đang hoạt động không (bị khóa hoặc bị hạ vai trò)?
        const losesActiveAdmin =
          oldRole.code === "ADMIN" && target.status === "ACTIVE" && ("status" in change ? change.status === "LOCKED" : nextRole.code !== "ADMIN");
        // Có, mà chỉ còn đúng một Admin thì chặn, vì sau đó không ai quản trị được hệ thống.
        if (losesActiveAdmin && (await this.accounts.countDocuments({ role_id: oldRole._id, status: "ACTIVE" }).session(session).exec()) <= 1) {
          throw new ApplicationError(409, "LAST_ACTIVE_ADMIN", "Không thể khóa hoặc hạ vai trò Admin hoạt động cuối cùng");
        }
        // Bước 7: ghi thay đổi. auth_version tăng 1 nên mọi phiên đang đăng nhập của tài khoản này hết hiệu lực.
        const updated = await this.accounts
          .findOneAndUpdate(
            { _id: target._id, version },
            { $set: "status" in change ? { status: change.status } : { role_id: nextRole._id }, $inc: { version: 1, auth_version: 1 } },
            { session, returnDocument: "after", runValidators: true },
          )
          .exec();
        if (!updated) throw versionConflict();
        // Bước 8: ghi lịch sử ai đổi, đổi gì, trước và sau thế nào, lý do.
        await this.events.create(
          [
            {
              actor_id: currentActor._id,
              target_id: target._id,
              action: "status" in change ? (change.status === "LOCKED" ? "LOCK" : "UNLOCK") : "CHANGE_ROLE",
              before: "status" in change ? { status: target.status } : { roleCode: oldRole.code },
              after: "status" in change ? { status: change.status } : { roleCode: nextRole.code },
              reason: reason.trim(),
              request_id: requestId,
            },
          ],
          { session },
        );
        // Tự đổi chính tài khoản của mình thì phải đăng nhập lại.
        return { user: mapUserResponse(updated, nextRole), changed: true, reauthenticationRequired: target._id.equals(currentActor._id) };
      });
    } catch (error) {
      // Lỗi nghiệp vụ thì giữ nguyên, trừ lỗi "chưa rõ kết quả".
      if (error instanceof ApplicationError && error.code !== "OPERATION_OUTCOME_UNKNOWN") throw error;
      // Mất kết nối lúc commit thì có thể đã ghi xong, nên giao diện phải tải lại để xem trước khi thử lại.
      throw new ApplicationError(503, "SERVICE_UNAVAILABLE", "Chưa xác định được kết quả thao tác. Hãy tải lại trạng thái trước khi thử lại");
    }
  }
}
