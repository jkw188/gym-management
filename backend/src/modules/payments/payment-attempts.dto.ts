// Tầng kiểm tra dữ liệu – US-68 bước 7: tham số hàng đợi đối soát GET /payment-attempts?reconciliation=open.
import { ApiProperty } from "@nestjs/swagger";
import { IsIn } from "class-validator";

export class ReconciliationQueueQueryDto {
  // Hiện chỉ có hàng đợi "open" (spec mục 5 API).
  @ApiProperty({ enum: ["open"] })
  @IsIn(["open"])
  reconciliation!: "open";
}
