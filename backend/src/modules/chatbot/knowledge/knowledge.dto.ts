// Tầng kiểm tra dữ liệu: nội dung tài liệu kiến thức Admin gửi lên.
import { IsDateString, IsIn, IsInt, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateKnowledgeDto {
  @ApiProperty() @Matches(/^[a-z0-9][a-z0-9-]{2,79}$/) sourceId!: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(160) title!: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(160) author!: string;
  @ApiProperty({
    description:
      "URL HTTPS của nguồn hoặc đường dẫn tài liệu nội bộ, hiển thị dạng văn bản",
  })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  sourceUri!: string;
  @ApiProperty() @IsDateString({ strict: true }) effectiveAt!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(100000) version!: number;
  @ApiProperty({ enum: ["PUBLIC", "MEMBER"] })
  @IsIn(["PUBLIC", "MEMBER"])
  audience!: "PUBLIC" | "MEMBER";
  @ApiProperty() @IsString() @MinLength(30) @MaxLength(30_000) content!: string;
}
