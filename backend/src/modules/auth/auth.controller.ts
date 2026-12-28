// Tầng API: đăng ký, đăng nhập, làm mới token, đăng xuất, đổi mật khẩu và lấy thông tin người đang đăng nhập.
import { Body, Controller, Get, HttpCode, Post, Query, Req, Res, UseFilters, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiAcceptedResponse, ApiBearerAuth, ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CookieOptions, Request, Response } from 'express';
import { ApplicationError } from '../../common/errors/application-error';
import { ErrorResponseDto } from '../../common/http/error.dto';
import { normalizePhone } from '../../common/utils/normalization';
import { CurrentUser, Public, Roles } from './auth.decorators';
import { AuthOriginGuard } from './auth.guards';
import { AuthService } from './auth.service';
import { extractAccessToken } from './jwt.strategy';
import { AuthPrincipal } from './auth.types';
import { ChangePasswordDto, ChangePasswordQueryDto, ChangePasswordResponseDto } from './change-password.dto';
import { PasswordErrorFilter } from './password-error.filter';
import { LoginLimiter } from './login-limiter.service';
import { AuthResponseDto, LoginDto, PrincipalDto } from './login.dto';
import { LOGOUT_BODY_SCHEMA } from './logout.dto';
import { RegisterDto, RegisterResponseDto, RequestRegistrationCodeDto, RequestRegistrationCodeResponseDto } from './register.dto';
import { RegistrationCodeService } from './registration-code.service';
import { RegistrationGuard } from './registration.guard';
import { UsersService } from '../users/users.service';
import { FixedPermission } from '../users/access.policy';

// Cài đặt cho cookie giữ refresh token (hạn dùng, phạm vi, bảo mật). Tạo và xóa cookie phải dùng chung cài đặt này.
export function refreshCookieOptions(nodeEnv: string, frontendOrigin: string, expiresAt?: Date): CookieOptions {
  // Xem frontend có đang chạy trên máy cá nhân không.
  const hostname = new URL(frontendOrigin).hostname;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  // httpOnly: JavaScript trên trang không đọc được cookie. sameSite lax: hạn chế trang khác gửi kèm cookie.
  // path: cookie chỉ gửi tới các API /api/auth. secure: chỉ gửi qua HTTPS, trừ khi chạy thử trên máy cá nhân.
  const options: CookieOptions = { httpOnly: true, sameSite: "lax", path: "/api/auth", secure: nodeEnv === "production" || !local };
  // Lúc tạo cookie thì có ngày hết hạn; lúc xóa cookie thì không cần.
  if (expiresAt) {
    options.expires = expiresAt;
  }
  return options;
}

// Lấy refresh token từ cookie của request.
function refreshCookie(req: Request): unknown {
  const cookies: unknown = req.cookies;
  // Có cookie tên gym_refresh thì trả giá trị của nó, không có thì trả undefined.
  if (cookies && typeof cookies === "object" && "gym_refresh" in cookies) {
    return cookies.gym_refresh;
  }
  return undefined;
}

// Bắt lỗi khi client gửi dữ liệu vào API không nhận body.
function requireEmptyBody(body: Record<string, unknown>, endpoint: string) {
  const fieldCount = Object.keys(body).length;
  if (fieldCount > 0) {
    throw new ApplicationError(400, "VALIDATION_ERROR", `${endpoint} body phải là object rỗng`);
  }
}

@ApiTags("auth")
@ApiResponse({ status: 400, type: ErrorResponseDto })
@ApiResponse({ status: 401, type: ErrorResponseDto })
@ApiResponse({ status: 403, type: ErrorResponseDto })
@ApiResponse({ status: 503, type: ErrorResponseDto })
@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limiter: LoginLimiter,
    private readonly config: ConfigService,
    private readonly users: UsersService,
    private readonly registrationCodes: RegistrationCodeService,
  ) {}

  // US-01 bước 2 (F03): gửi mã OTP đăng ký về email. RegistrationGuard giới hạn 5 request/IP/60 giây (US-01-TC12)
  // và chặn body không phải JSON object (US-01-TC03).
  // PasswordErrorFilter: 429 kèm Retry-After (US-01-TC18), lỗi hạ tầng thành 503 SERVICE_UNAVAILABLE (US-01-TC20).
  @Public()
  @UseGuards(RegistrationGuard)
  @UseFilters(PasswordErrorFilter)
  @Post("register/request-code")
  @HttpCode(202)
  @ApiAcceptedResponse({ type: RequestRegistrationCodeResponseDto })
  @ApiResponse({ status: 409, type: ErrorResponseDto, description: "REGISTRATION_CONFLICT / REGISTRATION_NEEDS_HELP / ROLE_NOT_CONFIGURED" })
  @ApiResponse({ status: 429, type: ErrorResponseDto, headers: { "Retry-After": { schema: { type: "integer" } } } })
  async requestRegistrationCode(@Body() dto: RequestRegistrationCodeDto, @Res({ passthrough: true }) res: Response) {
    const { response, deliver } = await this.registrationCodes.requestCode(dto);
    // US-01-TC19: chỉ gửi thư khi phản hồi 202 đã ghi xong (sự kiện finish), giống quên mật khẩu US-05.
    const send = () => {
      if (res.statusCode === 202) void deliver();
    };
    res.once("finish", send);
    // Kết nối bị hủy trước khi phản hồi xong thì bỏ thư, không gửi OTP cho một phản hồi khách không nhận được.
    res.once("close", () => res.removeListener("finish", send));
    return response;
  }

  // US-01 bước 3 (F04–F05): xác nhận OTP, tạo account MEMBER kèm hồ sơ hội viên. Cùng bộ đếm IP với gửi mã (US-01-TC12).
  // PasswordErrorFilter: mọi lỗi hạ tầng thành 503 SERVICE_UNAVAILABLE (US-01-TC11).
  @Public()
  @UseGuards(RegistrationGuard)
  @UseFilters(PasswordErrorFilter)
  @Post("register")
  @ApiCreatedResponse({ type: RegisterResponseDto })
  @ApiResponse({ status: 400, type: ErrorResponseDto, description: "VALIDATION_ERROR / REGISTRATION_CODE_INVALID" })
  @ApiResponse({ status: 409, type: ErrorResponseDto, description: "REGISTRATION_CONFLICT / REGISTRATION_NEEDS_HELP / ROLE_NOT_CONFIGURED" })
  @ApiResponse({ status: 429, type: ErrorResponseDto, headers: { "Retry-After": { schema: { type: "integer" } } } })
  register(@Body() dto: RegisterDto) {
    return this.registrationCodes.confirm(dto);
  }

  // Trả kết quả đăng nhập: refresh token đặt vào cookie, phần còn lại trả trong body.
  private respond(result: Awaited<ReturnType<AuthService["login"]>>, response: Response) {
    response.cookie(
      "gym_refresh",
      result.refreshToken,
      refreshCookieOptions(this.config.getOrThrow<string>("nodeEnv"), this.config.getOrThrow<string>("frontendOrigin"), result.expiresAt),
    );
    return result.body;
  }

  // Đăng nhập bằng số điện thoại và mật khẩu.
  @Public()
  @UseGuards(AuthOriginGuard)
  @Post("login")
  @HttpCode(200)
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiResponse({ status: 429, type: ErrorResponseDto, headers: { "Retry-After": { schema: { type: "integer" } } } })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // Đưa số điện thoại về một dạng chung, để 09… và +849… được tính là cùng một số.
    const phone = normalizePhone(dto.phone);
    // Đếm lần đăng nhập theo IP và số điện thoại. Kết quả khác 0 là số giây phải chờ.
    const retryAfter = this.limiter.consume(req.ip ?? req.socket.remoteAddress ?? "unknown", phone);
    // Vượt giới hạn: báo 429 và cho trình duyệt biết phải chờ bao lâu qua header Retry-After.
    if (retryAfter) {
      res.setHeader("Retry-After", retryAfter);
      throw new ApplicationError(429, "TOO_MANY_REQUESTS", "Quá nhiều lần đăng nhập. Vui lòng thử lại sau");
    }
    return this.respond(await this.auth.login(phone, dto.password), res);
  }

  // Đổi refresh token trong cookie lấy access token mới, để người dùng không phải đăng nhập lại.
  @Public()
  @UseGuards(AuthOriginGuard)
  @Post("refresh")
  @HttpCode(200)
  @ApiBody({ schema: { type: "object", additionalProperties: false, maxProperties: 0 } })
  @ApiOkResponse({ type: AuthResponseDto })
  async refresh(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // Token lấy từ cookie nên body phải rỗng.
    requireEmptyBody(body, "Refresh");
    return this.respond(await this.auth.refresh(refreshCookie(req)), res);
  }

  // Đăng xuất: thu hồi phiên và xóa cookie.
  @Public()
  @FixedPermission("auth.logout")
  @UseGuards(AuthOriginGuard)
  @Post("logout")
  @HttpCode(204)
  @ApiBearerAuth()
  @ApiBody({ schema: LOGOUT_BODY_SCHEMA })
  @ApiNoContentResponse()
  async logout(@Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    requireEmptyBody(body, "Logout");

    // Lấy cả hai loại token; service sẽ ưu tiên access token nếu có.
    const authorization = req.headers.authorization;
    const refreshToken = refreshCookie(req);
    await this.auth.logout(authorization, refreshToken);

    // Xóa cookie với đúng các cài đặt lúc tạo, nếu khác thì trình duyệt không xóa.
    const nodeEnv = this.config.getOrThrow<string>("nodeEnv");
    const frontendOrigin = this.config.getOrThrow<string>("frontendOrigin");
    res.clearCookie("gym_refresh", refreshCookieOptions(nodeEnv, frontendOrigin));
  }

  // Hội viên hoặc PT tự đổi mật khẩu của mình.
  @Post("change-password")
  @HttpCode(200)
  @Roles("MEMBER", "TRAINER")
  @ApiBearerAuth()
  @UseFilters(PasswordErrorFilter)
  @ApiOkResponse({ type: ChangePasswordResponseDto })
  @ApiResponse({ status: 429, type: ErrorResponseDto, headers: { "Retry-After": { schema: { type: "integer" } } } })
  async changePassword(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: ChangePasswordDto,
    @Query() _query: ChangePasswordQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // _query không dùng trong thân hàm, chỉ khai báo để ValidationPipe từ chối mọi query.
    // Địa chỉ IP dùng để giới hạn số lần đổi mật khẩu.
    const ip = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const result = await this.auth.changePassword(user, extractAccessToken(req), ip, dto.currentPassword, dto.newPassword);

    // US-67-TC13: chỉ xóa cookie sau khi đổi thành công, cùng flags và path của US-02.
    const nodeEnv = this.config.getOrThrow<string>("nodeEnv");
    const frontendOrigin = this.config.getOrThrow<string>("frontendOrigin");
    res.clearCookie("gym_refresh", refreshCookieOptions(nodeEnv, frontendOrigin));
    return result;
  }

  // Trả thông tin người đang đăng nhập.
  @Get("me")
  @FixedPermission("auth.me")
  @ApiBearerAuth()
  @ApiOkResponse({ type: PrincipalDto })
  me(@CurrentUser() user: AuthPrincipal) {
    return user;
  }
}
