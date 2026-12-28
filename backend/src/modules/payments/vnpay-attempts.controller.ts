// Tầng API – US-68 bước 4: Member tạo lần thanh toán VNPAY Sandbox cho giao dịch của mình.
// Chỉ MEMBER (FixedPermission) → Staff/Admin gọi /me bị 403 (US-68-TC02); IP người dùng lấy từ request để gửi VNPAY.
import { Body, Controller, Param, Post, Req, Res } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiHeader,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Request, Response } from "express";
import { IdempotencyKey } from "../../common/decorators/idempotency-key.decorator";
import { ErrorResponseDto } from "../../common/http/error.dto";
import { CurrentUser } from "../auth/auth.decorators";
import { AuthPrincipal } from "../auth/auth.types";
import { FixedPermission } from "../users/access.policy";
import { CreateVnpayAttemptDto } from "./vnpay-attempts.dto";
import { VnpayAttemptsService } from "./vnpay-attempts.service";

@ApiTags("vnpay")
@ApiBearerAuth()
@Controller("me")
@ApiResponse({ status: 400, type: ErrorResponseDto })
@ApiResponse({ status: 403, type: ErrorResponseDto })
@ApiResponse({ status: 404, type: ErrorResponseDto })
@ApiResponse({ status: 409, type: ErrorResponseDto })
@ApiResponse({ status: 503, type: ErrorResponseDto })
export class VnpayAttemptsController {
  constructor(private readonly attempts: VnpayAttemptsService) {}

  // US-68-TC01–TC04: 201 {attemptId, paymentUrl, expiresAt}; gửi lại cùng key thì trả đúng kết quả đã lưu.
  @Post("transactions/:id/vnpay-attempts")
  @FixedPermission("payments.vnpayOwn")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async create(
    @CurrentUser() user: AuthPrincipal,
    @Param("id") id: string,
    @Body() dto: CreateVnpayAttemptDto,
    @IdempotencyKey() key: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.attempts.create(
      user.id,
      id,
      dto,
      key,
      request.ip ?? "",
    );
    response.status(result.status);
    return result.body;
  }
}
