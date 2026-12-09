// Tầng API – US-68 bước 5: GET /api/payments/vnpay/ipn – VNPAY gọi server-to-server, PUBLIC (không JWT).
// Luôn trả 200 với JSON {RspCode, Message} theo VNPAY, không dùng khuôn lỗi HTTP chuẩn; xác thực bằng chữ ký trong service.
import { Controller, Get, HttpCode, Req } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { Request } from 'express';
import { Public } from '../auth/auth.decorators';
import { VnpayIpnService } from './vnpay-ipn.service';

@Controller('payments/vnpay')
export class VnpayIpnController {
  constructor(private readonly ipn: VnpayIpnService) {}

  // US-68-TC06, 08, 09, 15, 17: toàn bộ query đưa nguyên cho service kiểm chữ ký (kể cả field lặp để chặn).
  @Public() @Get('ipn') @HttpCode(200) @ApiExcludeEndpoint()
  handle(@Req() request: Request) {
    return this.ipn.handle(request.query as Record<string, unknown>);
  }
}
