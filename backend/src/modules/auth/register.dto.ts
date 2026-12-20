import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Length, MaxLength, ValidateIf } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ minLength: 2, maxLength: 120, description: 'Trim và gộp khoảng trắng trước khi kiểm tra độ dài' })
  @IsString() fullName!: string;

  @ApiProperty({ maxLength: 32, example: '0901234567' })
  @IsString() @MaxLength(32) phone!: string;

  @ApiPropertyOptional({ maxLength: 190, format: 'email' })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString() email?: string;

  @ApiProperty({ format: 'password', writeOnly: true, minLength: 12, maxLength: 128 })
  @IsString() @Length(12, 128) password!: string;
}

export class RegisterResponseDto {
  @ApiProperty({ pattern: '^[a-f0-9]{24}$' }) id!: string;
  @ApiProperty({ enum: ['LOGIN'] }) nextAction!: 'LOGIN';
}

// US-01 bước 2 (F03): body của POST /api/auth/register/request-code, chưa có password.
// Email bắt buộc (US-01-TC02); field lạ bị ValidationPipe từ chối (US-01-TC04).
export class RequestRegistrationCodeDto {
  @ApiProperty({ minLength: 2, maxLength: 120, description: 'Trim và gộp khoảng trắng trước khi kiểm tra độ dài' })
  @IsString() fullName!: string;

  @ApiProperty({ maxLength: 32, example: '0901234567' })
  @IsString() @MaxLength(32) phone!: string;

  @ApiProperty({ maxLength: 190, format: 'email' })
  @IsString() email!: string;
}

export class RequestRegistrationCodeResponseDto {
  @ApiProperty({ description: 'Gửi lại cùng mã OTP ở bước xác nhận' }) challenge!: string;
  @ApiProperty({ example: 600 }) expiresInSeconds!: number;
}
