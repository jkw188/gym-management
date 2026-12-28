// Tầng nghiệp vụ: đọc mong muốn tập luyện của người dùng và dựng lịch tập gợi ý.
import type { ProfileInput } from './chatbot.dto';
import type { RetrievedChunk } from './knowledge/knowledge.service';

type TrainingEquipment = NonNullable<ProfileInput["trainingEquipment"]>;

const movements: Record<
  TrainingEquipment,
  { legs: string[]; upper: string[]; core: string[] }
> = {
  GYM: {
    legs: [
      "Đạp đùi trên máy",
      "Hip thrust trên máy",
      "Squat với tạ đơn trước ngực",
      "Gập chân trên máy",
    ],
    upper: [
      "Đẩy ngực trên máy",
      "Kéo cáp ngang",
      "Đẩy vai trên máy",
      "Kéo xô trên máy",
    ],
    core: ["Dead bug", "Bird dog"],
  },
  DUMBBELLS: {
    legs: [
      "Squat với tạ đơn trước ngực",
      "Romanian deadlift với tạ đơn",
      "Chùng chân lùi với tạ đơn",
      "Nâng hông với tạ đơn",
    ],
    upper: [
      "Đẩy ngực với tạ đơn trên sàn",
      "Kéo tạ đơn một tay có điểm tựa",
      "Đẩy vai với tạ đơn",
      "Kéo tạ đơn hai tay",
    ],
    core: ["Dead bug", "Bird dog"],
  },
  BODYWEIGHT: {
    legs: [
      "Squat chạm ghế chắc chắn",
      "Nâng hông trên sàn",
      "Chùng chân lùi có điểm tựa",
      "Hip hinge không tạ",
    ],
    upper: [
      "Chống đẩy vào tường",
      "Nâng tay chữ W khi nằm sấp",
      "Chống đẩy trên mặt tựa chắc chắn",
      "Nâng tay chữ T khi nằm sấp",
    ],
    core: ["Dead bug", "Bird dog"],
  },
};

const goalLabels = {
  GAIN_MUSCLE: "Tăng cơ",
  LOSE_FAT: "Giảm mỡ",
  MAINTAIN: "Duy trì",
  GENERAL: "Làm quen tập sức mạnh",
};
const equipmentLabels = {
  GYM: "Phòng gym",
  DUMBBELLS: "Tạ đơn",
  BODYWEIGHT: "Không cần tạ",
};
const goalNotes = {
  GAIN_MUSCLE: "Ưu tiên thực hiện đều và tăng dần khối lượng tập khi đã quen.",
  LOSE_FAT:
    "Giữ các buổi sức mạnh và có thể đi bộ nhanh vào ngày trống nếu phù hợp thể lực.",
  MAINTAIN: "Giữ lịch đều và mức gắng sức có thể duy trì lâu dài.",
  GENERAL: "Làm quen với kỹ thuật trước khi tăng khối lượng hoặc tải tập.",
};

// Đọc dụng cụ, số buổi, mục tiêu, kinh nghiệm từ câu hỏi hoặc hồ sơ.
export function trainingPreferences(
  question: string,
  profile?: ProfileInput,
  shortFollowUp = false,
) {
  const equipment =
    profile?.trainingEquipment ??
    (/\b(khong (?:co |dung |can )?(?:ta|thiet bi)|bodyweight|trong luong co the)\b/.test(
      question,
    )
      ? "BODYWEIGHT"
      : /\b(ta don|dumbbells?)\b/.test(question)
        ? "DUMBBELLS"
        : /\b(phong gym|tap (?:o )?gym|may tap)\b/.test(question)
          ? "GYM"
          : undefined);
  const numberWords = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7 };
  const dayMatch =
    /\b([1-7]|mot|hai|ba|bon|nam|sau|bay)\s*(?:buoi|ngay)\s*(?:\/|moi |mot |1 |trong )?\s*tuan\b/.exec(
      question,
    ) ??
    (shortFollowUp
      ? /\b([1-7]|mot|hai|ba|bon|nam|sau|bay)\s*buoi\b/.exec(question)
      : null);
  const days =
    profile?.daysPerWeek ??
    (dayMatch
      ? (numberWords[dayMatch[1] as keyof typeof numberWords] ??
        Number(dayMatch[1]))
      : undefined);
  const goal =
    profile?.goal ??
    (/\b(tang co|tang suc manh)\b/.test(question)
      ? "GAIN_MUSCLE"
      : /\b(giam (mo|can))\b/.test(question)
        ? "LOSE_FAT"
        : /\bduy tri\b/.test(question)
          ? "MAINTAIN"
          : undefined);
  const experience =
    profile?.experience ??
    (/\b(nguoi moi|moi tap|moi bat dau|chua tap)\b/.test(question)
      ? "BEGINNER"
      : undefined);
  return { equipment, days, goal, experience };
}

// Dựng lịch tập gợi ý theo mong muốn; thiếu tài liệu nguồn thì không dựng.
export function buildTrainingPlan(
  preferences: ReturnType<typeof trainingPreferences>,
  chunks: RetrievedChunk[],
  profile?: ProfileInput,
) {
  const evidence = chunks.find(
    (chunk) =>
      chunk.sourceId === "us69-acsm-workout-programming" && chunk.version === 1,
  );
  if (!evidence) return undefined;
  const {
    equipment = "BODYWEIGHT",
    days = 2,
    goal = "GENERAL",
    experience = "BEGINNER",
  } = preferences;
  const split = experience === "EXPERIENCED" && days >= 4;
  const daysPerWeek = Math.min(days, split ? 4 : 3);
  const { legs, upper, core } = movements[equipment];
  const sets = experience === "EXPERIENCED" ? 3 : 2;
  const fullBody = [
    [legs[0], upper[0], upper[1], legs[1], core[0]],
    [legs[2], upper[2], upper[3], legs[3], core[1]],
  ];
  const schedule = Array.from({ length: daysPerWeek }, (_, index) => {
    const group = index % 2;
    const names = split
      ? group
        ? [...legs, core[1]]
        : [...upper, core[0]]
      : fullBody[group];
    return {
      title: split
        ? group
          ? "Thân dưới"
          : "Thân trên"
        : group
          ? "Toàn thân B"
          : "Toàn thân A",
      exercises: names.map((name) => ({
        name,
        sets,
        reps: core.includes(name) ? "6–10 mỗi bên" : "8–12",
      })),
    };
  });
  const adjustments = [
    split
      ? "Xếp một ngày nghỉ sau mỗi cặp buổi thân trên và thân dưới."
      : "Xếp các buổi toàn thân cách nhau ít nhất một ngày khi có thể.",
    "Khởi động nhẹ. Chọn mức cản mà khi hết hiệp vẫn có thể làm thêm vài lần đúng kỹ thuật. Nghỉ tới khi sẵn sàng cho hiệp sau.",
    "Khi có thể hoàn thành số lần cao nhất với kỹ thuật ổn định ở mọi hiệp, tăng nhẹ mức cản hoặc chọn biến thể khó hơn.",
    goalNotes[goal],
  ];
  const assumptions = [
    ...(!preferences.days ? ["Tạm chọn hai buổi mỗi tuần."] : []),
    ...(!preferences.equipment ? ["Tạm chọn bài không cần tạ."] : []),
    ...(!preferences.experience ? ["Tạm chọn mức mới tập."] : []),
    ...(!profile?.age || profile.safety !== "NONE"
      ? ["Lịch mẫu dành cho người trưởng thành khỏe mạnh."]
      : []),
  ];
  return {
    goal: goalLabels[goal],
    equipment: equipmentLabels[equipment],
    daysPerWeek,
    schedule,
    adjustments,
    assumptions,
    chunkId: evidence.chunkId,
  };
}
