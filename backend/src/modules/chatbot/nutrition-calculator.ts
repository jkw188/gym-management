// Tầng nghiệp vụ: kiểm tra chỉ số cơ thể và ước tính nhu cầu dinh dưỡng bằng công thức, không nhờ AI tính.
import { Injectable } from '@nestjs/common';
import { invalidField } from '../../common/errors/application-error';
import { BodyInput, ProfileInput } from './chatbot.dto';

export const NUTRITION_VERSION = "mifflin-st-jeor-rounded-v1";
export const NUTRITION_SOURCE = "https://pubmed.ncbi.nlm.nih.gov/2305711/";
export const MISSING_NUTRITION_POLICY =
  "Chưa có hệ số hoạt động, chính sách dinh dưỡng hoặc bảng thực phẩm được duyệt để tính mức ăn, dưỡng chất và thực đơn định lượng.";
export const GENERAL_NUTRITION_ONLY =
  "Trường hợp này phù hợp với thông tin chung. Hãy trao đổi với chuyên gia dinh dưỡng hoặc bác sĩ để có hướng dẫn cá nhân.";

// Kiểm tra chỉ số cơ thể có hợp lý với nhau không.
export function validateBody(body: BodyInput, requireMeasurement = false) {
  const {
    weightKg,
    bodyFatMassKg,
    skeletalMuscleMassKg,
    bodyFatPercent,
    measuredAt,
  } = body;
  if (
    requireMeasurement &&
    body.weightKg == null &&
    body.heightCm == null &&
    bodyFatPercent == null &&
    bodyFatMassKg == null &&
    skeletalMuscleMassKg == null &&
    body.deviceRestingEnergyKcal == null
  ) {
    invalidField("fields", "Cần xác nhận ít nhất một chỉ số đo");
  }
  if (measuredAt && Date.parse(measuredAt) > Date.now())
    invalidField("measuredAt", "Ngày đo không thể ở tương lai");
  if (
    weightKg != null &&
    (bodyFatMassKg ?? 0) + (skeletalMuscleMassKg ?? 0) > weightKg
  ) {
    invalidField(
      "fields",
      "Khối lượng mỡ và cơ vượt cân nặng. Vui lòng xác nhận giá trị và đơn vị",
    );
  }
  if (
    weightKg != null &&
    bodyFatPercent != null &&
    bodyFatMassKg != null &&
    Math.abs(bodyFatMassKg - (weightKg * bodyFatPercent) / 100) >
      Math.max(0.5, weightKg * 0.02)
  ) {
    invalidField(
      "bodyFatMassKg",
      "Khối lượng mỡ và tỷ lệ mỡ không khớp. Vui lòng kiểm tra kg và %",
    );
  }
}

@Injectable()
export class NutritionCalculator {
  // Ước tính năng lượng cơ thể dùng lúc nghỉ từ tuổi, cân nặng, chiều cao; thiếu dữ liệu hoặc không an toàn thì không tính.
  estimate(profile?: ProfileInput) {
    if (
      !profile ||
      profile.safety !== "NONE" ||
      !profile.age ||
      profile.age < 19 ||
      profile.age > 78 ||
      !profile.weightKg ||
      !profile.heightCm ||
      !profile.activity ||
      !profile.equationCategory
    )
      return undefined;
    const { age, weightKg, heightCm, equationCategory } = profile;
    const restingEnergyKcal =
      10 * weightKg +
      6.25 * heightCm -
      5 * age +
      (equationCategory === "MALE" ? 5 : -161);
    return {
      restingEnergyKcal: Math.round(restingEnergyKcal * 100) / 100,
      modelVersion: NUTRITION_VERSION,
      sourceUri: NUTRITION_SOURCE,
      input: { age, weightKg, heightCm, equationCategory },
      assumptions: [
        "Phương trình Mifflin–St Jeor hệ số rút gọn dành cho người trưởng thành phù hợp phạm vi nghiên cứu.",
        "Kết quả ước tính năng lượng lúc nghỉ. Nhu cầu hoạt động và mức ăn chưa được tính.",
      ],
    };
  }
}
