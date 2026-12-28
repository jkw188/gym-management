// Tầng API – US-68 bước 10: Staff/Admin duyệt hoàn nghĩa vụ US-46 qua VNPAY Sandbox (POST /api/refunds/:id/vnpay-refund).
// Quyền như xác minh chi hoàn US-46 (refunds.confirmPayout: STAFF/ADMIN); Member gọi → 403. Cần header Idempotency-Key.
import { Controller, Param, Post, Res } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiHeader,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Response } from "express";
import { IdempotencyKey } from "../../common/decorators/idempotency-key.decorator";
import { ErrorResponseDto } from "../../common/http/error.dto";
import { CurrentUser } from "../auth/auth.decorators";
import { AuthPrincipal } from "../auth/auth.types";
import { FixedPermission } from "../users/access.policy";
import { VnpayRefundService } from "./vnpay-refund.service";

@ApiTags("vnpay")
@ApiBearerAuth()
@Controller("refunds")
@ApiResponse({ status: 403, type: ErrorResponseDto })
@ApiResponse({ status: 404, type: ErrorResponseDto })
@ApiResponse({ status: 409, type: ErrorResponseDto })
@ApiResponse({ status: 503, type: ErrorResponseDto })
export class VnpayRefundController {
  constructor(private readonly refunds: VnpayRefundService) {}

  // US-68-TC22, TC23: 201 {refundId, attemptId, status, refundStatus}.
  @Post(":id/vnpay-refund")
  @FixedPermission("refunds.confirmPayout")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async refund(
    @CurrentUser() user: AuthPrincipal,
    @Param("id") id: string,
    @IdempotencyKey() key: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.refunds.refundByStaff(user.id, id, key);
    response.status(result.status);
    return result.body;
  }
}
