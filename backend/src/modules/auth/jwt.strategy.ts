// Xác thực: lấy access token từ request, kiểm chữ ký JWT rồi nhờ AuthService kiểm tra phiên.
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { AuthService } from "./auth.service";

// Dùng chung để Guard và đổi mật khẩu (US-67) đọc header Authorization theo cùng một cách.
export const extractAccessToken = ExtractJwt.fromAuthHeaderAsBearerToken();

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly auth: AuthService,
  ) {
    // Cài đặt để Passport tự kiểm tra token: lấy từ header Authorization, đúng chữ ký, đúng thuật toán HS256,
    // đúng nơi phát hành (issuer), đúng nơi sử dụng (audience) và còn hạn.
    super({
      jwtFromRequest: extractAccessToken,
      secretOrKey: config.getOrThrow<string>("jwtAccessSecret"),
      algorithms: ["HS256"],
      issuer: config.getOrThrow<string>("jwtIssuer"),
      audience: config.getOrThrow<string>("jwtAudience"),
      ignoreExpiration: false,
      jsonWebTokenOptions: { clockTolerance: 0 },
    });
  }
  // Token đã đúng chữ ký thì kiểm tra tiếp phiên và tài khoản trong database. Kết quả trở thành req.user.
  validate(payload: unknown) {
    return this.auth.validateAccess(payload);
  }
}
