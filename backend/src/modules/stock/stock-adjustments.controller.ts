// Tầng API: xem, tạo, sửa và ghi sổ phiếu điều chỉnh kho.
import { Body, Controller, Get, Param, Post, Patch, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { IdempotencyKey } from '../../common/decorators/idempotency-key.decorator';
import { CurrentUser } from '../auth/auth.decorators';
import { AuthPrincipal } from '../auth/auth.types';
import { FixedPermission } from '../users/access.policy';
import { CreateAdjustmentDto, AdjustmentResponseDto, UpdateAdjustmentDto } from './stock-adjustments.dto';
import { EmptyStockQueryDto, PostReceiptDto, PostedReceiptResponseDto, ReceiptPageResponseDto, ReceiptQueryDto } from './stock-receipts.dto';
import { StockAdjustmentsService } from './stock-adjustments.service';

@ApiTags("Stock adjustments")
@ApiBearerAuth()
@Controller("stock-adjustments")
@FixedPermission("stockAdjustments.manage")
export class StockAdjustmentsController {
  constructor(private readonly service: StockAdjustmentsService) {}
  // Danh sách phiếu điều chỉnh kho.
  @Get()
  @ApiOkResponse({ type: ReceiptPageResponseDto })
  list(@Query() query: ReceiptQueryDto) {
    return this.service.list(query);
  }
  // Chi tiết một phiếu.
  @Get(":id")
  @ApiOkResponse({ type: AdjustmentResponseDto })
  detail(@Param("id") id: string, @Query() _query: EmptyStockQueryDto) {
    return this.service.detail(id);
  }
  // Tạo phiếu nháp, chưa thay đổi tồn kho.
  @Post()
  @ApiCreatedResponse({ type: AdjustmentResponseDto })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async create(
    @CurrentUser() actor: AuthPrincipal,
    @Body() input: CreateAdjustmentDto,
    @IdempotencyKey() key: string,
    @Query() _query: EmptyStockQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.service.save(actor.id, input, key);
    response.status(result.status);
    return result.body;
  }
  // Sửa phiếu nháp.
  @Patch(":id")
  @ApiOkResponse({ type: AdjustmentResponseDto })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async update(
    @CurrentUser() actor: AuthPrincipal,
    @Param("id") id: string,
    @Body() input: UpdateAdjustmentDto,
    @IdempotencyKey() key: string,
    @Query() _query: EmptyStockQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.service.save(actor.id, input, key, id);
    response.status(result.status);
    return result.body;
  }
  // Ghi sổ phiếu: từ lúc này tồn kho mới thay đổi.
  @Post(":id/post")
  @ApiOkResponse({ type: PostedReceiptResponseDto })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async post(
    @CurrentUser() actor: AuthPrincipal,
    @Param("id") id: string,
    @Body() input: PostReceiptDto,
    @IdempotencyKey() key: string,
    @Query() _query: EmptyStockQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.service.post(actor.id, id, input, key);
    response.status(result.status);
    return result.body;
  }
}
