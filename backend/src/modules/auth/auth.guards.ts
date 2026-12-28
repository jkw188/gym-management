// Xác thực: chặn request chưa đăng nhập, sai vai trò hoặc gửi từ trang web lạ (sai Origin).
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { ApplicationError } from '../../common/errors/application-error';
import { RoleCode } from '../users/schemas/role.schema';
import { PUBLIC_ROUTE, REQUIRED_ROLES } from './auth.decorators';
import { AuthPrincipal } from './auth.types';

@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {
  constructor(private readonly reflector: Reflector) {
    super();
  }
  // Chạy trước mọi API: kiểm tra người gọi đã đăng nhập chưa.
  // Trả true thì cho đi tiếp; token thiếu hoặc sai thì bị chặn với lỗi 401.
  canActivate(context: ExecutionContext) {
    // Đọc nhãn @Public trên hàm hoặc trên class. Có nhãn thì cho qua mà không cần token.
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [context.getHandler(), context.getClass()])) return true;
    // Không có nhãn thì để Passport kiểm tra access token (xem jwt.strategy.ts).
    return super.canActivate(context);
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  // Chạy sau JwtAuthGuard: kiểm tra vai trò của người đã đăng nhập.
  canActivate(context: ExecutionContext): boolean {
    // Đọc danh sách vai trò được phép từ nhãn @Roles.
    const roles = this.reflector.getAllAndOverride<RoleCode[]>(REQUIRED_ROLES, [context.getHandler(), context.getClass()]);
    // API không ghi vai trò nào thì ai qua được bước đăng nhập đều gọi được.
    if (!roles?.length) return true;
    const user = context.switchToHttp().getRequest<{ user?: AuthPrincipal }>().user;
    // Chưa xác định được người gọi thì 401 (chưa đăng nhập).
    if (!user) throw new ApplicationError(401, "UNAUTHORIZED", "Cần xác thực");
    // Đã đăng nhập nhưng sai vai trò thì 403 (không có quyền).
    if (!roles.includes(user.roleCode)) throw new ApplicationError(403, "FORBIDDEN", "Không có quyền truy cập");
    return true;
  }
}

@Injectable()
export class AuthOriginGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}
  // Chỉ nhận request JSON gửi từ trang web của mình, chặn trang lạ gọi API đăng nhập bằng cookie của người dùng.
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    // Header Origin do trình duyệt tự gửi, cho biết request đến từ trang nào. Khác địa chỉ frontend thì chặn.
    if (req.headers.origin !== this.config.getOrThrow<string>("frontendOrigin")) {
      throw new ApplicationError(403, "INVALID_ORIGIN", "Nguồn yêu cầu không hợp lệ");
    }
    // Body phải là JSON và là một object: không rỗng, không phải mảng.
    if (!req.is("application/json") || !req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      throw new ApplicationError(400, "VALIDATION_ERROR", "Yêu cầu phải có body JSON object");
    }
    return true;
  }
}
