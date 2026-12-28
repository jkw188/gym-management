// Tầng API – xử lý lỗi: thống nhất lỗi 401 và 503 của các API tài khoản.
import { ArgumentsHost, Catch } from '@nestjs/common';
import { ApplicationError } from '../../common/errors/application-error';
import { HttpErrorFilter, mapError } from '../../common/http/http-error.filter';

// US-06 error codes are scoped to Users; the existing Auth/Health contracts stay intact.
@Catch()
export class UsersHttpErrorFilter extends HttpErrorFilter {
  // Đổi lỗi 401 và 503 của API tài khoản về câu báo thống nhất.
  override catch(exception: unknown, host: ArgumentsHost): void {
    const error = mapError(exception);
    if (error.status === 401)
      exception = new ApplicationError(
        401,
        "UNAUTHENTICATED",
        "Cần đăng nhập lại",
      );
    if (
      error.status === 503 &&
      ![
        "SECURITY_STATE_NOT_READY",
        "PERMISSION_CATALOG_NOT_READY",
        "SERVICE_UNAVAILABLE",
      ].includes(error.code)
    ) {
      exception = new ApplicationError(
        503,
        "SERVICE_UNAVAILABLE",
        "Dịch vụ chưa sẵn sàng, vui lòng thử lại",
      );
    }
    super.catch(exception, host);
  }
}
