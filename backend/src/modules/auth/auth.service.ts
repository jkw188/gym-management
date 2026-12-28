// Tầng nghiệp vụ: đăng nhập, cấp và làm mới token, đăng xuất, đổi mật khẩu, kiểm tra phiên còn hiệu lực.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { ApplicationError, invalidField } from '../../common/errors/application-error';
import { PasswordService } from '../../common/security/password.service';
import { ROLE_CODES } from '../users/schemas/role.schema';
import { UsersService } from '../users/users.service';
import { AuthSessionsRepository } from './auth-sessions.repository';
import { ACCESS_CONTEXT, AccessClaims, AuthPrincipal, AuthResponse } from './auth.types';
import { ChangePasswordLimiter } from './change-password-limiter.service';
import { AuthSession } from './schemas/auth-session.schema';

// Lỗi 401 dùng chung khi phiên hoặc token không dùng được. Không nói rõ sai chỗ nào, để kẻ xấu không dò được.
const unauthorized = () =>
  new ApplicationError(
    401,
    "UNAUTHORIZED",
    "Phiên đăng nhập không hợp lệ hoặc đã hết hạn",
  );
// Lỗi 401 khi mật khẩu hoặc thông tin đăng nhập vừa bị đổi ở nơi khác, buộc đăng nhập lại.
const credentialsChanged = () =>
  new ApplicationError(
    401,
    "CREDENTIALS_CHANGED",
    "Thông tin đăng nhập đã thay đổi, vui lòng đăng nhập lại",
  );
type CurrentAccount = NonNullable<
  Awaited<ReturnType<UsersService["findById"]>>
>;
// OBJECT_ID: mã của MongoDB, đúng 24 ký tự 0-9 và a-f.
const OBJECT_ID = /^[a-f0-9]{24}$/i;
// REFRESH_TOKEN: đúng 43 ký tự, là độ dài khi đổi 32 byte ngẫu nhiên sang base64url.
const REFRESH_TOKEN = /^[A-Za-z0-9_-]{43}$/;
// BEARER: header dạng "Bearer aaa.bbb.ccc"; phần trong ngoặc là token cần lấy ra.
const BEARER = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

// Kiểm tra dữ liệu bên trong access token (JWT) trước khi tin dùng.
// Trong token có: sub = mã tài khoản, sid = mã phiên, av = phiên bản xác thực, iat = lúc tạo, exp = lúc hết hạn (giây).
// Sai bất kỳ điều kiện nào thì báo 401, đúng hết thì trả về 5 giá trị trên.
function parseAccessClaims(claims: unknown): AccessClaims {
  // Token phải chứa một object, không phải rỗng hay chuỗi.
  if (!claims || typeof claims !== "object") throw unauthorized();
  const { sub, sid, av, iat, exp } = claims as Partial<AccessClaims>;

  // Hai mã phải là chuỗi và đúng dạng ObjectId.
  const validIds =
    typeof sub === "string" &&
    OBJECT_ID.test(sub) &&
    typeof sid === "string" &&
    OBJECT_ID.test(sid);
  // av, iat, exp phải là số nguyên; av không được âm.
  const validNumbers =
    Number.isInteger(av) &&
    Number(av) >= 0 &&
    Number.isInteger(iat) &&
    Number.isInteger(exp);
  // Lúc hết hạn phải sau lúc tạo, và token chỉ được sống tối đa 900 giây (15 phút).
  const validLifetime =
    Number(exp) > Number(iat) && Number(exp) - Number(iat) <= 900;
  // Token không được tạo ở tương lai; cho lệch 30 giây vì đồng hồ các máy có thể không khớp.
  const nowInSeconds = Math.floor(Date.now() / 1000);
  const notFromFuture = Number(iat) <= nowInSeconds + 30;

  // Chỉ cần một điều kiện sai là từ chối.
  if (!validIds || !validNumbers || !validLifetime || !notFromFuture)
    throw unauthorized();
  return {
    sub: sub as string,
    sid: sid as string,
    av: Number(av),
    iat: Number(iat),
    exp: Number(exp),
  };
}

@Injectable()
export class AuthService implements OnModuleInit {
  // Bản băm của một mật khẩu ngẫu nhiên, dùng khi số điện thoại đăng nhập không tồn tại (xem hàm login).
  private dummyHash!: string;
  constructor(
    private readonly users: UsersService,
    private readonly sessions: AuthSessionsRepository,
    private readonly passwords: PasswordService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly changePasswordLimiter: ChangePasswordLimiter,
  ) {}

  // NestJS tự gọi hàm này một lần lúc backend khởi động, để tạo sẵn dummyHash.
  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.passwords.hash(
      randomBytes(32).toString("base64url"),
    );
  }
  // Băm refresh token bằng SHA-256. Database chỉ lưu bản băm, nên lộ database cũng không lấy được token thật.
  private hash(token: string) {
    return createHash("sha256").update(token).digest("hex");
  }

  // Đổi tài khoản trong database thành thông tin người dùng (mã, tên, số điện thoại, vai trò).
  // Trả null nếu tài khoản không được phép sử dụng hệ thống.
  private async principal(
    account: CurrentAccount | null,
  ): Promise<AuthPrincipal | null> {
    // Không có tài khoản, hoặc tài khoản không ở trạng thái ACTIVE (ví dụ đã bị khóa).
    if (!account || account.status !== "ACTIVE") return null;
    // Tìm vai trò của tài khoản; không có hoặc không nằm trong danh sách vai trò của hệ thống thì từ chối.
    const role = await this.users.findRoleById(account.roleId);
    if (!role || !ROLE_CODES.includes(role.code)) return null;
    return {
      id: account.id,
      fullName: account.fullName,
      phone: account.phone,
      // Có email thì mới thêm field email, không có thì bỏ hẳn field này.
      ...(account.email ? { email: account.email } : {}),
      roleCode: role.code,
    };
  }

  // Đăng nhập: kiểm tra số điện thoại và mật khẩu, đúng thì tạo phiên mới và trả về token.
  async login(phone: string, password: string) {
    // Bước 1: tìm tài khoản theo số điện thoại (có thể không thấy).
    const credentials = await this.users.findCredentialsByPhone(phone);
    // Bước 2: so mật khẩu. Không có tài khoản thì vẫn so với dummyHash để thời gian trả lời gần như nhau,
    // nhờ vậy người ngoài không đoán được số điện thoại nào đã đăng ký.
    const valid = await this.passwords.verify(
      credentials?.passwordHash ?? this.dummyHash,
      password,
    );
    // Bước 3: kiểm tra tài khoản còn hoạt động và có vai trò hợp lệ; không thì user là null.
    const user = await this.principal(credentials?.account ?? null);
    // Sai mật khẩu, tài khoản bị khóa hay không tồn tại đều báo cùng một câu, để không lộ là sai chỗ nào.
    if (!valid || !user || !credentials) {
      throw new ApplicationError(
        401,
        "INVALID_CREDENTIALS",
        "Thông tin đăng nhập không chính xác hoặc tài khoản không được phép đăng nhập",
      );
    }
    // Bước 4: tạo refresh token ngẫu nhiên và tính ngày hết hạn của phiên (cấu hình tính bằng giây, nhân 1000 ra mili giây).
    const refreshToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(
      Date.now() + this.config.getOrThrow<number>("refreshTtlSeconds") * 1000,
    );
    // Bước 5: lưu phiên vào database, chỉ lưu bản băm của refresh token.
    const session = await this.sessions.create(
      user.id,
      credentials.account.authVersion,
      this.hash(refreshToken),
      expiresAt,
    );
    // Bước 6: tạo access token rồi trả cả hai token về cho controller.
    return this.issue(session, user, refreshToken);
  }

  // Kiểm tra phiên đăng nhập còn dùng được không. Đúng hết thì trả thông tin người dùng, sai thì báo 401.
  // accountId và authVersion là tùy chọn: nơi gọi có truyền thì mới so thêm.
  private async current(
    session: AuthSession | null,
    accountId?: string,
    authVersion?: number,
  ): Promise<AuthPrincipal> {
    // Từ chối nếu gặp một trong các trường hợp:
    // - không tìm thấy phiên;
    // - phiên đã bị thu hồi (người dùng đã đăng xuất);
    // - phiên đã hết hạn;
    // - phiên thuộc về tài khoản khác với tài khoản ghi trong token;
    // - token mang phiên bản xác thực khác với phiên.
    if (
      !session ||
      session.revoked_at ||
      session.expires_at.getTime() <= Date.now() ||
      (accountId !== undefined &&
        session.account_id.toHexString() !== accountId) ||
      (authVersion !== undefined &&
        Number(session.auth_version) !== authVersion)
    )
      throw unauthorized();
    // Đọc lại tài khoản mới nhất. auth_version trong tài khoản tăng khi đổi mật khẩu, số điện thoại, email, vai trò hoặc khóa/mở tài khoản,
    // nên khác với số lưu trong phiên nghĩa là phiên này đã cũ, phải đăng nhập lại.
    const account = await this.users.findById(session.account_id.toHexString());
    if (!account || account.authVersion !== Number(session.auth_version))
      throw unauthorized();
    // Kiểm tra thêm tài khoản còn ACTIVE và vai trò còn hợp lệ.
    const user = await this.principal(account);
    if (!user) throw unauthorized();
    return user;
  }

  // Chạy ở mỗi API cần đăng nhập: từ dữ liệu trong access token tìm ra người đang gọi.
  async validateAccess(claims: unknown): Promise<AuthPrincipal> {
    // Kiểm tra dữ liệu trong token, rồi kiểm tra phiên và tài khoản trong database.
    const { sub, sid, av, exp } = parseAccessClaims(claims);
    const user = await this.current(await this.sessions.findById(sid), sub, av);
    // Gắn kèm mã phiên để service kiểm tra lại khi cần. Gắn kiểu này thì thông tin không bị lọt ra JSON trả về.
    Object.defineProperty(user, ACCESS_CONTEXT, {
      value: { sessionId: sid, authVersion: av, expiresAt: exp },
    });
    return user;
  }

  // EN-03 bước 3: socket không đi qua Passport, nên kiểm access token ở đây theo đúng điều kiện của JwtStrategy
  // (HS256, issuer, audience, hết hạn) rồi kiểm phiên/account như HTTP (AUTH-F06). Token sai hoặc hết hạn thì 401.
  async validateAccessToken(token: unknown): Promise<AuthPrincipal> {
    if (typeof token !== "string") throw unauthorized();
    let claims: unknown;
    try {
      // verifyAsync kiểm tra chữ ký, thuật toán, nơi phát hành, nơi sử dụng và hạn của token. Sai thì ném lỗi, xuống catch.
      claims = await this.jwt.verifyAsync(token, {
        algorithms: ["HS256"],
        clockTolerance: 0,
        issuer: this.config.getOrThrow<string>("jwtIssuer"),
        audience: this.config.getOrThrow<string>("jwtAudience"),
      });
    } catch {
      throw unauthorized();
    }
    // Lỗi DB khi đọc phiên không bị đổi thành 401: để nơi gọi tự chặn (không fail-open).
    return this.validateAccess(claims);
  }

  // Khi access token hết hạn, dùng refresh token để lấy cặp token mới mà không phải đăng nhập lại.
  // Mỗi refresh token chỉ dùng được một lần.
  async refresh(token: unknown) {
    // Token phải là chuỗi đúng 43 ký tự; sai dạng thì từ chối luôn, không cần hỏi database.
    if (typeof token !== "string" || !REFRESH_TOKEN.test(token))
      throw unauthorized();
    // Tìm phiên theo bản băm của token, rồi kiểm tra phiên và tài khoản còn dùng được.
    const previousHash = this.hash(token);
    const session = await this.sessions.findByHash(previousHash);
    const user = await this.current(session);
    // Tạo token mới và ghi đè lên token cũ trong phiên.
    const refreshToken = randomBytes(32).toString("base64url");
    const rotated = await this.sessions.rotate(
      session!,
      previousHash,
      this.hash(refreshToken),
    );
    // null nghĩa là token cũ vừa được request khác dùng trước, hoặc phiên vừa bị thu hồi.
    if (!rotated) throw unauthorized();
    // Kiểm tra lại lần nữa sau khi ghi, phòng khi tài khoản bị khóa đúng lúc đang đổi token.
    // Recheck account/session after the write, including changes concurrent with rotation.
    return this.issue(
      rotated,
      await this.current(rotated, user.id),
      refreshToken,
    );
  }

  // Đăng xuất: tìm phiên hiện tại rồi thu hồi, từ đó các token của phiên này không dùng được nữa.
  async logout(
    authorization: string | undefined,
    refreshToken: unknown,
  ): Promise<void> {
    // Trường hợp 1: có gửi access token thì tìm phiên theo access token.
    if (authorization !== undefined) {
      const session = await this.findSessionByBearer(authorization);
      await this.sessions.revoke(session._id);
      return;
    }

    // Trường hợp 2: không có token nào thì coi như đã đăng xuất, không báo lỗi.
    if (refreshToken === undefined) {
      return;
    }

    // Trường hợp 3: chỉ có refresh token trong cookie thì tìm phiên theo refresh token.
    const session = await this.findSessionByRefreshToken(refreshToken);
    await this.sessions.revoke(session._id);
  }

  // Đổi mật khẩu: kiểm tra mật khẩu mới, mật khẩu hiện tại, rồi lưu bản băm mới và buộc đăng nhập lại.
  // Người đổi lấy từ phiên đăng nhập, không lấy từ dữ liệu client gửi lên (US-67-TC04).
  async changePassword(
    user: AuthPrincipal,
    accessToken: string | null,
    ip: string,
    currentPassword: string,
    newPassword: string,
  ) {
    // US-67-TC10: đếm mọi request đã qua Guard và kiểm tra định dạng DTO.
    await this.changePasswordLimiter.consumeRequest(ip);

    // US-67-TC03: chỉ kiểm tra, không trim hay normalize giá trị mật khẩu.
    this.passwords.validate(newPassword, "newPassword");
    // Spec 1.2, F02: luật này chỉ áp dụng cho mật khẩu mới. currentPassword không kiểm tra luật này
    // vì tài khoản cũ có thể đang dùng mật khẩu có khoảng trắng, chỉ cần verify đúng nguyên văn với hash.
    if (/\s/.test(newPassword)) {
      invalidField("newPassword", "Mật khẩu không được chứa khoảng trắng");
    }

    // Đọc bản băm mật khẩu đang lưu; tài khoản không còn hoặc không ACTIVE thì từ chối.
    const credentials = await this.users.findCredentialsById(user.id);
    if (!credentials || credentials.account.status !== "ACTIVE") {
      throw unauthorized();
    }

    // US-67-TC09: auth_version đổi giữa lúc Guard kiểm tra và lúc đọc account thì phiên này đã bị thu hồi.
    if (
      credentials.account.authVersion !== this.sessionAuthVersion(accessToken)
    ) {
      throw credentialsChanged();
    }

    // US-67-TC02: sai mật khẩu hiện tại hoặc mật khẩu mới trùng cũ thì không đổi gì.
    await this.changePasswordLimiter.reserveAttempt(user.id, ip);
    let currentIsValid: boolean;
    try {
      currentIsValid = await this.passwords.verifyOrThrow(
        credentials.passwordHash,
        currentPassword,
      );
    } catch (error) {
      // Lỗi hệ thống không phải lỗi của người dùng nên không tính là một lần sai.
      await this.changePasswordLimiter.releaseAttempt(user.id, ip);
      throw error;
    }
    // Mật khẩu hiện tại sai: báo lỗi và KHÔNG trả lại lượt thử, để giới hạn số lần đoán mật khẩu.
    if (!currentIsValid) {
      throw new ApplicationError(
        400,
        "CURRENT_PASSWORD_INVALID",
        "Mật khẩu hiện tại không đúng",
      );
    }
    // Mật khẩu hiện tại đúng thì trả lại lượt thử vừa giữ.
    await this.changePasswordLimiter.releaseAttempt(user.id, ip);
    // So mật khẩu mới với bản băm cũ; khớp nghĩa là người dùng nhập lại mật khẩu đang dùng.
    const newIsSameAsOld = await this.passwords.verifyOrThrow(
      credentials.passwordHash,
      newPassword,
    );
    if (newIsSameAsOld) {
      throw new ApplicationError(
        400,
        "PASSWORD_UNCHANGED",
        "Mật khẩu mới phải khác mật khẩu hiện tại",
      );
    }

    // US-67-F03: tạo hash trước khi ghi. newPassword đã qua policy nên lỗi ở đây chỉ có thể là lỗi hệ thống (US-67-TC11).
    let newHash: string;
    try {
      newHash = await this.passwords.hash(newPassword);
    } catch {
      throw new ApplicationError(
        503,
        "SERVICE_UNAVAILABLE",
        "Dịch vụ chưa sẵn sàng, vui lòng thử lại",
      );
    }

    // US-67-TC06, TC09: có thay đổi bảo mật chen vào sau lúc đọc thì không ghi đè.
    const updated = await this.users.updatePasswordIfUnchanged(
      user.id,
      credentials.passwordHash,
      credentials.account.authVersion,
      newHash,
    );
    if (!updated) {
      throw credentialsChanged();
    }

    // US-67-F04: không trả token mới; auth_version đã tăng nên mọi phiên cũ bị từ chối ở request tiếp theo.
    return {
      message: "Đã đổi mật khẩu, vui lòng đăng nhập lại",
      reauthenticationRequired: true,
    };
  }

  // Lấy claim av của access token. Dùng decode vì Guard đã xác minh chữ ký và hạn của chính token này.
  private sessionAuthVersion(accessToken: string | null): number {
    // Không có token thì không biết phiên nào đang gọi.
    if (!accessToken) {
      throw unauthorized();
    }
    return parseAccessClaims(this.jwt.decode(accessToken)).av;
  }

  // Dùng khi đăng xuất: tìm phiên từ header "Authorization: Bearer <token>". Không hợp lệ thì báo 401.
  private async findSessionByBearer(
    authorization: string,
  ): Promise<AuthSession> {
    // Tách token ra khỏi header; header sai dạng thì match là null và token là undefined.
    const match = BEARER.exec(authorization);
    const token = match?.[1];
    if (!token) {
      throw unauthorized();
    }

    let payload: unknown;
    try {
      // Vẫn kiểm tra chữ ký để chặn token giả, nhưng bỏ qua hạn dùng (ignoreExpiration)
      // vì token hết hạn vẫn phải đăng xuất được.
      payload = await this.jwt.verifyAsync(token, {
        algorithms: ["HS256"],
        ignoreExpiration: true,
        issuer: this.config.getOrThrow<string>("jwtIssuer"),
        audience: this.config.getOrThrow<string>("jwtAudience"),
      });
    } catch {
      throw unauthorized();
    }

    // Tìm phiên theo mã trong token; phiên phải tồn tại và thuộc đúng tài khoản ghi trong token.
    const claims = parseAccessClaims(payload);
    const session = await this.sessions.findById(claims.sid);
    if (!session || session.account_id.toHexString() !== claims.sub) {
      throw unauthorized();
    }
    return session;
  }

  // Dùng khi đăng xuất: tìm phiên từ refresh token trong cookie. Không hợp lệ thì báo 401.
  private async findSessionByRefreshToken(
    token: unknown,
  ): Promise<AuthSession> {
    // Token phải là chuỗi đúng 43 ký tự.
    if (typeof token !== "string" || !REFRESH_TOKEN.test(token)) {
      throw unauthorized();
    }

    // Database chỉ lưu bản băm nên phải băm token rồi mới tìm.
    const tokenHash = this.hash(token);
    const session = await this.sessions.findByHash(tokenHash);
    if (!session) {
      throw unauthorized();
    }
    return session;
  }

  // Tạo access token cho một phiên và gói kết quả trả về; dùng chung cho đăng nhập và làm mới token.
  private async issue(
    session: AuthSession,
    user: AuthPrincipal,
    refreshToken: string,
  ) {
    const now = Math.floor(Date.now() / 1000);
    // Hạn của access token là số nhỏ hơn giữa: bây giờ + thời gian sống trong cấu hình, và hạn của phiên.
    // Nhờ vậy token không bao giờ sống lâu hơn phiên.
    const exp = Math.min(
      now + this.config.getOrThrow<number>("jwtAccessTtlSeconds"),
      Math.floor(session.expires_at.getTime() / 1000),
    );
    // Phiên vừa hết hạn thì không cấp token nữa.
    if (exp <= now) throw unauthorized();
    // Ký token với đúng 5 giá trị mà parseAccessClaims sẽ kiểm tra lại.
    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      sid: session.id.toHexString(),
      av: Number(session.auth_version),
      iat: now,
      exp,
    });
    // body trả cho trình duyệt; refreshToken để riêng vì controller đặt nó vào cookie, không trả trong body.
    const body: AuthResponse = {
      accessToken,
      tokenType: "Bearer",
      expiresIn: exp - now,
      user,
    };
    return { body, refreshToken, expiresAt: session.expires_at };
  }
}
