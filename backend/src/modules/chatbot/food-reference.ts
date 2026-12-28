// Hàm hỗ trợ chatbot: tìm món ăn được nhắc trong câu hỏi và lấy số liệu dinh dưỡng có nguồn.
import { FOOD_CATALOG } from './food-catalog';
import type { RetrievedChunk } from './knowledge/knowledge.service';

type Food = (typeof FOOD_CATALOG)[number];
const sourceId = (food: Food) => "us69-fdc-" + food.fdcId;

// Tìm tối đa 2 món ăn được nhắc trong câu hỏi về dinh dưỡng; câu hỏi giá tiền thì bỏ qua.
export function findFoodReferences(question: string) {
  if (
    !/\b(calo|calorie|kcal|thanh phan|bao nhieu|dinh duong|protein|chat beo|chat xo|dam|carb)\b/.test(
      question,
    )
  )
    return [];
  if (/\b(gia|bao nhieu tien|bao nhieu dong)\b/.test(question)) return [];
  const words = " " + question.replace(/[^a-z0-9]+/g, " ") + " ";
  return FOOD_CATALOG.filter((food) =>
    food.aliases.some((alias) => words.includes(" " + alias + " ")),
  ).slice(0, 2);
}

export function foodReferenceSources(foods: Food[]) {
  return foods.map(sourceId);
}

// Ghép món ăn với tài liệu nguồn; chỉ nhận món đúng trạng thái sống/chín mà người dùng hỏi.
export function buildFoodReferences(
  foods: Food[],
  chunks: RetrievedChunk[],
  requestedPreparation?: "RAW" | "COOKED",
) {
  return foods.flatMap((food) => {
    const raw = /^(Tươi|Sống|Chưa chế biến)/.test(food.state);
    const cooked = /^(Nấu|Nướng|Luộc|Chín|Áp chảo|Làm chín|Rang)/.test(
      food.state,
    );
    if (
      (requestedPreparation === "RAW" && !raw) ||
      (requestedPreparation === "COOKED" && !cooked)
    )
      return [];
    const source = chunks.find(
      (chunk) =>
        chunk.sourceId === sourceId(food) &&
        chunk.version === 1 &&
        chunk.sourceUri ===
          "https://fdc.nal.usda.gov/food-details/" + food.fdcId + "/nutrients",
    );
    return source
      ? [
          {
            fdcId: food.fdcId,
            name: food.name,
            state: food.state,
            per100g: food.per100g,
            chunkId: source.chunkId,
          },
        ]
      : [];
  });
}
