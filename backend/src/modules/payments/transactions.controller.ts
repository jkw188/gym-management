// Tầng API: xem giao dịch, đối chiếu trước và xác nhận thu tiền.
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { IdempotencyKey } from '../../common/decorators/idempotency-key.decorator';
import { CurrentUser } from '../auth/auth.decorators';
import { AuthPrincipal } from '../auth/auth.types';
import { FixedPermission } from '../users/access.policy';
import { PaymentReviewDto, TransactionQueryDto } from './payment-review.dto';
import { PaymentReviewService } from './payment-review.service';
import { PaymentsQueryService } from './payments-query.service';
import { SettlementService } from './settlement.service';

@ApiTags("transactions")
@ApiBearerAuth()
@Controller("transactions")
export class TransactionsController {
  constructor(
    private readonly query: PaymentsQueryService,
    private readonly review: PaymentReviewService,
    private readonly settlement: SettlementService,
  ) {}

  // Danh sách giao dịch, có lọc và chia trang.
  @Get()
  @FixedPermission("transactions.read")
  list(@Query() query: TransactionQueryDto) {
    return this.query.list(query);
  }

  // Chi tiết một giao dịch.
  @Get(":id")
  @FixedPermission("transactions.read")
  detail(@Param("id") id: string) {
    return this.query.detail(id);
  }

  // Đối chiếu khoản thu trước khi xác nhận, chưa ghi nhận tiền.
  @Post(":id/payment-preview")
  @HttpCode(200)
  @FixedPermission("transactions.read")
  preview(@Param("id") id: string, @Body() input: PaymentReviewDto) {
    return this.review.review(id, input);
  }

  // Xác nhận đã thu tiền; giao dịch hoàn tất.
  @Post(":id/confirm-payment")
  @HttpCode(200)
  @FixedPermission("transactions.confirmPayment")
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async confirm(
    @CurrentUser() actor: AuthPrincipal,
    @Param("id") id: string,
    @Body() input: PaymentReviewDto,
    @IdempotencyKey() key: string,
  ) {
    return (await this.settlement.confirm(actor.id, id, input, key)).body;
  }
}
