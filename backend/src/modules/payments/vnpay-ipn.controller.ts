// Tầng API – US-68 bước 5: GET /api/payments/vnpay/ipn – VNPAY gọi server-to-server, PUBLIC (không JWT).
// Luôn trả 200 với JSON {RspCode, Message} theo VNPAY, không dùng khuôn lỗi HTTP chuẩn; xác thực bằng chữ ký trong service.
// Bước 7: GET /api/payments/vnpay/return – trình duyệt Member quay về, PUBLIC, chỉ redirect 302 về trang kết quả frontend.
import { Controller, Get, HttpCode, Req, Res } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../auth/auth.decorators';
import { VnpayIpnService } from './vnpay-ipn.service';
import { VnpayReturnService } from './vnpay-return.service';

@Controller("payments/vnpay")
export class VnpayIpnController {
  constructor(
    private readonly ipn: VnpayIpnService,
    private readonly returns: VnpayReturnService,
  ) {}

  // US-68-TC06, 08, 09, 15, 17: toàn bộ query đưa nguyên cho service kiểm chữ ký (kể cả field lặp để chặn).
  @Public()
  @Get("ipn")
  @HttpCode(200)
  @ApiExcludeEndpoint()
  handle(@Req() request: Request) {
    return this.ipn.handle(request.query as Record<string, unknown>);
  }

  // US-68-TC05, TC18: không settlement từ query; địa chỉ redirect do service lấy từ cấu hình (allowlist), không từ URL.
  @Public()
  @Get("return")
  @ApiExcludeEndpoint()
  async handleReturn(@Req() request: Request, @Res() response: Response) {
    response.redirect(
      302,
      await this.returns.handle(request.query as Record<string, unknown>),
    );
  }
}
