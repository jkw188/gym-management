// Tầng kiểm tra dữ liệu – US-68 bước 4: body tạo lần thanh toán VNPAY chỉ có version của transaction.
// Không nhận amount/status/returnUrl: ValidationPipe toàn cục (forbidNonWhitelisted) trả 400 khi có field lạ (US-68-TC02).
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

export class CreateVnpayAttemptDto {
  @ApiProperty({
    description:
      "version hiện tại của transaction (chống thao tác trên dữ liệu cũ)",
    example: 0,
  })
  @IsInt()
  @Min(0)
  version!: number;
}
