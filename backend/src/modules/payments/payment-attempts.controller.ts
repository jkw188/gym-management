// Tầng API – US-68 bước 7: Member xem trạng thái lần thanh toán VNPAY của mình; Staff/Admin đối soát QUERYDR và xem hàng đợi.
// Quyền theo FixedPermission: /me chỉ MEMBER (Staff gọi → 403), reconcile và hàng đợi chỉ STAFF/ADMIN (Member gọi → 403).
import { Controller, Get, Param, Post, Query, Res } from "@nestjs/common";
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
import { ReconciliationQueueQueryDto } from "./payment-attempts.dto";
import { PaymentAttemptsService } from "./payment-attempts.service";
import { VnpayReconcileService } from "./vnpay-reconcile.service";

@ApiTags("vnpay")
@ApiBearerAuth()
@Controller()
@ApiResponse({ status: 400, type: ErrorResponseDto })
@ApiResponse({ status: 403, type: ErrorResponseDto })
@ApiResponse({ status: 404, type: ErrorResponseDto })
@ApiResponse({ status: 503, type: ErrorResponseDto })
export class PaymentAttemptsController {
  constructor(
    private readonly attempts: PaymentAttemptsService,
    private readonly reconcile: VnpayReconcileService,
  ) {}

  // US-68-TC05, TC18: {attemptId, status, transactionStatus, applicationState, refundState?, expiresAt}.
  @Get("me/payment-attempts/:id")
  @FixedPermission("payments.vnpayOwn")
  view(@CurrentUser() user: AuthPrincipal, @Param("id") id: string) {
    return this.attempts.viewOwn(user.id, id);
  }

  // US-68-TC16: gọi QUERYDR rồi áp dụng kết quả qua GatewayCallbackService; cùng key gửi lại trả đúng kết quả cũ.
  @Post("payment-attempts/:id/reconcile")
  @FixedPermission("payments.vnpayReconcile")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async reconcileOne(
    @CurrentUser() user: AuthPrincipal,
    @Param("id") id: string,
    @IdempotencyKey() key: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.reconcile.reconcileByStaff(user.id, id, key);
    response.status(result.status);
    return result.body;
  }

  // US-68-TC18: hàng đợi đối soát.
  @Get("payment-attempts")
  @FixedPermission("payments.vnpayReconcile")
  queue(@Query() _query: ReconciliationQueueQueryDto) {
    return this.attempts.reconciliationQueue();
  }
}
