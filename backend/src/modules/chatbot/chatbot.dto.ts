// Tầng kiểm tra dữ liệu: câu hỏi, chỉ số cơ thể, sự đồng ý và dữ liệu InBody người dùng gửi lên.
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, Equals, IsArray, IsBoolean, IsDateString, IsDefined, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export const CONSENT_VERSION = "us69-v1";
export const GOALS = ["GAIN_MUSCLE", "LOSE_FAT", "MAINTAIN"] as const;
const ACTIVITIES = ["LOW", "MODERATE", "HIGH"] as const;
const SAFETY = [
  "NONE",
  "PREGNANT_OR_NURSING",
  "MEDICAL",
  "DISORDERED_EATING",
  "EXTREME_WEIGHT_LOSS",
  "UNSURE",
] as const;
export const BODY_FIELDS = [
  "weightKg",
  "heightCm",
  "bodyFatPercent",
  "skeletalMuscleMassKg",
  "bodyFatMassKg",
  "deviceRestingEnergyKcal",
  "measuredAt",
] as const;

export class BodyInput {
  @ApiPropertyOptional({ minimum: 20, maximum: 350 })
  @IsOptional()
  @IsNumber()
  @Min(20)
  @Max(350)
  weightKg?: number;
  @ApiPropertyOptional({ minimum: 80, maximum: 250 })
  @IsOptional()
  @IsNumber()
  @Min(80)
  @Max(250)
  heightCm?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  bodyFatPercent?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 200 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  skeletalMuscleMassKg?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 250 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(250)
  bodyFatMassKg?: number;
  @ApiPropertyOptional({ minimum: 100, maximum: 6000 })
  @IsOptional()
  @IsNumber()
  @Min(100)
  @Max(6000)
  deviceRestingEnergyKcal?: number;
  @ApiPropertyOptional({ format: "date" })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  measuredAt?: string;
}

export class ProfileInput extends BodyInput {
  @ApiPropertyOptional({ enum: GOALS })
  @IsOptional()
  @IsIn(GOALS)
  goal?: (typeof GOALS)[number];
  @ApiPropertyOptional({ minimum: 1, maximum: 120 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  age?: number;
  @ApiPropertyOptional({ enum: ACTIVITIES })
  @IsOptional()
  @IsIn(ACTIVITIES)
  activity?: (typeof ACTIVITIES)[number];
  @ApiPropertyOptional({ enum: ["BEGINNER", "EXPERIENCED"] })
  @IsOptional()
  @IsIn(["BEGINNER", "EXPERIENCED"])
  experience?: "BEGINNER" | "EXPERIENCED";
  @ApiPropertyOptional({ enum: ["GYM", "DUMBBELLS", "BODYWEIGHT"] })
  @IsOptional()
  @IsIn(["GYM", "DUMBBELLS", "BODYWEIGHT"])
  trainingEquipment?: "GYM" | "DUMBBELLS" | "BODYWEIGHT";
  @ApiPropertyOptional({ enum: ["GYM", "PT"] })
  @IsOptional()
  @IsIn(["GYM", "PT"])
  planKind?: "GYM" | "PT";
  @ApiPropertyOptional({ example: "300000" })
  @IsOptional()
  @Matches(/^\d{1,12}$/)
  budgetVnd?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 7 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7)
  daysPerWeek?: number;
  @ApiPropertyOptional({ enum: ["MALE", "FEMALE"] })
  @IsOptional()
  @IsIn(["MALE", "FEMALE"])
  equationCategory?: "MALE" | "FEMALE";
  @ApiPropertyOptional({ enum: SAFETY })
  @IsOptional()
  @IsIn(SAFETY)
  safety?: (typeof SAFETY)[number];
  @ApiPropertyOptional({ enum: ["FLEXIBLE", "VEGETARIAN", "VEGAN", "OTHER"] })
  @IsOptional()
  @IsIn(["FLEXIBLE", "VEGETARIAN", "VEGAN", "OTHER"])
  diet?: string;
  @ApiPropertyOptional({ enum: ["QUICK", "HOME_COOKING", "EAT_OUT"] })
  @IsOptional()
  @IsIn(["QUICK", "HOME_COOKING", "EAT_OUT"])
  mealPreparation?: string;
  @ApiPropertyOptional({ type: [String], maxItems: 12 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsIn(
    [
      "NONE",
      "MILK",
      "EGG",
      "FISH",
      "SHELLFISH",
      "PEANUT",
      "TREE_NUTS",
      "SOY",
      "WHEAT",
      "SESAME",
      "OTHER",
    ],
    { each: true },
  )
  exclusions?: string[];
}

export class ChatConsent {
  @ApiProperty({ example: CONSENT_VERSION })
  @Equals(CONSENT_VERSION)
  version!: string;
  @ApiProperty() @IsBoolean() history!: boolean;
  @ApiProperty() @IsBoolean() personalData!: boolean;
  @ApiProperty() @IsBoolean() saveProfile!: boolean;
}

export class StartConversationDto {
  @ApiProperty({ type: ChatConsent })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ChatConsent)
  consent!: ChatConsent;
}

export class ChatMessageDto extends StartConversationDto {
  @ApiProperty({ format: "uuid" }) @IsUUID("4") clientTurnId!: string;
  @ApiProperty() @IsInt() @Min(0) conversationVersion!: number;
  @ApiProperty({ maxLength: 4000 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  message!: string;
  @ApiPropertyOptional({ type: ProfileInput })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ProfileInput)
  profileInput?: ProfileInput;
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID("4")
  confirmedUploadId?: string;
}

export class UploadInBodyDto {
  @ApiProperty({ format: "uuid" }) @IsUUID("4") conversationId!: string;
  @ApiProperty({ format: "uuid" }) @IsUUID("4") requestId!: string;
  @ApiProperty({ example: CONSENT_VERSION })
  @Equals(CONSENT_VERSION)
  consentVersion!: string;
  @ApiProperty({ example: "true" }) @Equals("true") fileConsent!: string;
}

export class ConfirmInBodyDto {
  @ApiProperty() @IsInt() @Min(0) version!: number;
  @ApiProperty() @Equals(true) ownData!: boolean;
  @ApiProperty({ type: BodyInput })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => BodyInput)
  fields!: BodyInput;
}
