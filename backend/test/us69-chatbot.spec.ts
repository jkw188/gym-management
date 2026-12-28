import {
  validateAnswer,
  classifyQuestion,
} from "../src/modules/chatbot/consultation.service";
import { normalizeEvidence } from "../src/modules/chatbot/inbody-file";
import {
  chunkKnowledge,
  RetrievedChunk,
} from "../src/modules/chatbot/knowledge/knowledge.service";
import {
  NutritionCalculator,
  validateBody,
} from "../src/modules/chatbot/nutrition-calculator";
import { buildTrainingPlan } from "../src/modules/chatbot/training-plan";
import { buildFoodReferences } from "../src/modules/chatbot/food-reference";

describe("US-69 data boundaries", () => {
  it("uses the Mifflin fixture for resting energy only and respects screening", () => {
    const calculator = new NutritionCalculator();
    const profile = {
      age: 25,
      weightKg: 70,
      heightCm: 175,
      activity: "MODERATE",
      equationCategory: "MALE",
      safety: "NONE",
    } as const;
    expect(calculator.estimate(profile)).toMatchObject({
      restingEnergyKcal: 1673.75,
      modelVersion: "mifflin-st-jeor-rounded-v1",
    });
    expect(calculator.estimate(profile)).not.toHaveProperty("tdee");
    expect(
      calculator.estimate({ ...profile, activity: undefined }),
    ).toBeUndefined();
    expect(calculator.estimate({ ...profile, age: 17 })).toBeUndefined();
    expect(
      calculator.estimate({ ...profile, safety: "MEDICAL" }),
    ).toBeUndefined();
    expect(() =>
      validateBody({ weightKg: 70, bodyFatMassKg: 30, bodyFatPercent: 20 }),
    ).toThrow();
  });

  it("uses category terms for retrieval and excludes identifiers and measurements", () => {
    const query = classifyQuestion(
      "Tôi là Nguyễn Văn A, 0912345678, 70kg. Gói PT giá bao nhiêu?",
    );
    expect(query).toMatchObject({ asksPlans: true, generalOnly: false });
    expect(query.query).toContain("huấn luyện cá nhân PT");
    expect(query.query).not.toMatch(/Nguyễn|0912|70/);
    expect(classifyQuestion("Tôi có bệnh nền nên ăn gì?").generalOnly).toBe(
      true,
    );
  });

  it("uses the retrieved guide to adapt a workout by schedule, goal and equipment", () => {
    const intent = classifyQuestion(
      "Tôi mới tập với tạ đơn, ba buổi mỗi tuần. Lên kế hoạch tập tăng cơ.",
    );
    expect(intent).toMatchObject({
      training: true,
      asksPlans: false,
      trainingContext: {
        days: 3,
        goal: "GAIN_MUSCLE",
        equipment: "DUMBBELLS",
        experience: "BEGINNER",
      },
    });
    const guide = {
      sourceId: "us69-acsm-workout-programming",
      chunkId: "guide",
      version: 1,
    } as RetrievedChunk;
    expect(buildTrainingPlan(intent.trainingContext, [])).toBeUndefined();
    const plan = buildTrainingPlan(intent.trainingContext, [guide]);
    expect(plan?.schedule).toHaveLength(3);
    expect(plan?.schedule[0].exercises[0]).toMatchObject({
      name: expect.stringContaining("tạ đơn"),
      sets: 2,
      reps: "8–12",
    });
    expect(classifyQuestion("Tôi đau gối, xin một lịch tập.").generalOnly).toBe(
      true,
    );
  });

  it("carries recent workout preferences only when the follow-up is about training", () => {
    const recent = [
      { message: "Lập lịch tập tăng cơ ở phòng gym", hasTrainingPlan: true },
    ];
    expect(classifyQuestion("Ba buổi thôi", undefined, recent)).toMatchObject({
      training: true,
      trainingContext: { days: 3, goal: "GAIN_MUSCLE", equipment: "GYM" },
    });
    expect(
      classifyQuestion("Giá gói GYM bao nhiêu?", undefined, recent),
    ).toMatchObject({ training: false, asksPlans: true });
  });

  it("uses the named USDA entry and keeps its preparation and unit", () => {
    const intent = classifyQuestion("Ức gà nướng bao nhiêu protein?");
    const source = {
      sourceId: "us69-fdc-171477",
      version: 1,
      chunkId: "food",
      sourceUri: "https://fdc.nal.usda.gov/food-details/171477/nutrients",
    } as RetrievedChunk;
    expect(buildFoodReferences(intent.foods, [])).toEqual([]);
    expect(buildFoodReferences(intent.foods, [source], "RAW")).toEqual([]);
    expect(buildFoodReferences(intent.foods, [source])).toMatchObject([
      {
        state: "Nướng chín",
        chunkId: "food",
        per100g: { proteinG: expect.any(Number) },
      },
    ]);
  });

  it("keeps evidence tied to units and requires a single measurement when conflicting", () => {
    const rows = [
      { key: "weightKg", label: "Weight", unit: "kg", value: "70,4", page: 1 },
      { key: "heightCm", label: "Height", unit: "m", value: "1.75", page: 1 },
      {
        key: "skeletalMuscleMassKg",
        label: "Lean mass",
        unit: "kg",
        value: "22",
        page: 1,
      },
      { key: "bodyFatPercent", label: "PBF", unit: "kg", value: "30", page: 1 },
    ];
    expect(normalizeEvidence(rows, 1).fields).toEqual({ weightKg: 70.4 });
    expect(
      normalizeEvidence([...rows, { ...rows[0], value: "80", page: 2 }], 2)
        .fields,
    ).toEqual({});
  });

  it("rejects invented IDs and unsafe markup before rendering", () => {
    const sources = [{ chunkId: "kb1" }] as RetrievedChunk[];
    const output = {
      answer: "Gói có hỗ trợ tập gym.",
      followUpQuestions: [],
      recommendations: [],
      chunkIds: ["kb1"],
    };
    expect(validateAnswer(output, sources, [])).toEqual(output);
    expect(() =>
      validateAnswer({ ...output, chunkIds: ["kb2"] }, sources, []),
    ).toThrow();
    expect(() =>
      validateAnswer(
        { ...output, answer: '<a href="https://example.com">Mở</a>' },
        sources,
        [],
      ),
    ).toThrow();
    expect(() =>
      validateAnswer(
        {
          ...output,
          recommendations: [
            { planId: "fake", reason: "Lý do", tradeOff: "Lưu ý" },
          ],
        },
        sources,
        [],
      ),
    ).toThrow();
  });

  it("splits and overlaps normalized paragraph chunks within the prompt budget", () => {
    const paragraphs = Array.from({ length: 10 }, (_, index) =>
      ("đoạn " + index + " ").repeat(65).trim(),
    );
    const chunks = chunkKnowledge(paragraphs.join("\n\n"));
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.length <= 2300)).toBe(true);
    expect(chunks[1]).toContain(chunks[0].slice(-100));
  });
});
