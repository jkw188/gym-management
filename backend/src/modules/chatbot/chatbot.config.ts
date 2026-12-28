// Cấu hình chatbot: đọc biến môi trường (bật/tắt, khóa API, giới hạn chi phí).
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApplicationError } from '../../common/errors/application-error';

@Injectable()
export class ChatbotConfig {
  constructor(private readonly config: ConfigService) {}
  // Đọc một biến cấu hình dạng số và kiểm tra nằm trong khoảng cho phép.
  private number(
    key: string,
    fallback: number,
    minimum: number,
    maximum: number,
  ) {
    const raw = this.config.get<string>(key);
    if (raw === undefined || raw === "") return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < minimum || value > maximum) {
      throw new ApplicationError(
        503,
        "CHATBOT_CONFIG_INVALID",
        "Cấu hình chatbot chưa hợp lệ",
      );
    }
    return value;
  }
  get enabled() {
    return this.config.get("CHATBOT_ENABLED") === "true";
  }
  get apiKey() {
    return this.config.get<string>("GEMINI_API_KEY", "").trim();
  }
  get model() {
    return (
      this.config.get<string>("CHATBOT_GEMINI_MODEL") || "gemini-3.5-flash-lite"
    );
  }
  get embeddingModel() {
    return (
      this.config.get<string>("CHATBOT_EMBEDDING_MODEL") ||
      "gemini-embedding-001"
    );
  }
  get dimension() {
    return Math.floor(
      this.number("CHATBOT_EMBEDDING_DIMENSION", 768, 128, 3072),
    );
  }
  get timeout() {
    return Math.floor(this.number("CHATBOT_TIMEOUT_MS", 30_000, 1000, 30_000));
  }
  get budgetMicros() {
    return Math.floor(
      this.number("CHATBOT_DAILY_BUDGET_USD", 0, 0, 1000) * 1_000_000,
    );
  }
  get demoBudgetMicros() {
    return Math.floor(
      this.number("CHATBOT_TOTAL_BUDGET_USD", 0, 0, 10000) * 1_000_000,
    );
  }
  get book() {
    return this.config.get<string>("CHATBOT_BUDGET_PERIOD") || "us69-demo";
  }
  get generationInputRate() {
    return this.number("CHATBOT_GENERATION_INPUT_RATE", 0.3, 0.001, 100);
  }
  get generationOutputRate() {
    return this.number("CHATBOT_GENERATION_OUTPUT_RATE", 2.5, 0.001, 100);
  }
  get embeddingInputRate() {
    return this.number("CHATBOT_EMBEDDING_INPUT_RATE", 0.15, 0.001, 100);
  }
  get similarity() {
    return this.number("CHATBOT_RETRIEVAL_MIN_COSINE", 0.55, 0, 1);
  }
  get vectorIndex() {
    return this.config.get<string>("CHATBOT_VECTOR_INDEX", "").trim();
  }
  get vectorBackend() {
    return this.vectorIndex ? "mongodb" : "exact";
  }

  // Báo lỗi nếu AI đang tắt hoặc thiếu khóa, thiếu ngân sách.
  requireProvider() {
    if (
      !this.enabled ||
      !this.apiKey ||
      !this.budgetMicros ||
      !this.demoBudgetMicros
    ) {
      throw new ApplicationError(
        503,
        "CHATBOT_DISABLED",
        "Dịch vụ AI đang tạm tắt hoặc chưa được cấu hình",
      );
    }
  }
}
