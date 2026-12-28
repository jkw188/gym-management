// Kết nối dịch vụ ngoài: gọi Gemini để sinh câu trả lời và tạo vector (embedding) cho tìm kiếm.
import { Injectable } from '@nestjs/common';
import { ApplicationError } from '../../common/errors/application-error';
import { ChatbotConfig } from './chatbot.config';
import { ChatbotLimits } from './chatbot-limits.service';
import { Usage } from './chatbot.schema';

type BeforeCall = () => Promise<void>;
type InlineData = { mimeType: string; data: string };
type GenerationInput = {
  instruction: string;
  data: unknown;
  schema: object;
  file?: InlineData;
  beforeCall: BeforeCall;
};
type ModelResponse = {
  embedding?: { values?: number[] };
  totalTokens?: number;
  modelVersion?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
};

export abstract class LlmProvider {
  abstract generate(
    input: GenerationInput,
  ): Promise<{ value: unknown; usage?: Usage; modelVersion: string }>;
}

export abstract class EmbeddingProvider {
  abstract embed(
    text: string,
    purpose: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY",
    beforeCall: BeforeCall,
  ): Promise<{ vector: number[]; usage?: Usage }>;
}

export class ProviderError extends ApplicationError {
  constructor(
    code: "PROVIDER_UNKNOWN" | "PROVIDER_FAILED" | "PROVIDER_OUTPUT_INVALID",
  ) {
    super(503, code, "Dịch vụ AI chưa trả về kết quả sử dụng được");
  }
}

@Injectable()
export class GeminiProvider implements LlmProvider, EmbeddingProvider {
  constructor(
    private readonly config: ChatbotConfig,
    private readonly limits: ChatbotLimits,
  ) {}

  // Gửi một request tới Gemini, có giới hạn thời gian; lỗi được đổi thành ProviderError.
  private async call(
    model: string,
    method: string,
    body: object,
    deadline: number,
  ): Promise<ModelResponse> {
    if (!/^[\w.-]+$/.test(model)) throw new ProviderError("PROVIDER_FAILED");
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new ProviderError("PROVIDER_UNKNOWN");
    let response: Response;
    try {
      response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          model +
          ":" +
          method,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(remaining),
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": this.config.apiKey,
          },
          body: JSON.stringify(body),
        },
      );
    } catch {
      throw new ProviderError("PROVIDER_UNKNOWN");
    }
    if (!response.ok)
      throw new ProviderError(
        response.status >= 500 ? "PROVIDER_UNKNOWN" : "PROVIDER_FAILED",
      );
    try {
      return (await response.json()) as ModelResponse;
    } catch {
      throw new ProviderError("PROVIDER_UNKNOWN");
    }
  }

  // Nhờ AI sinh câu trả lời. Giữ trước chi phí, gọi xong thì tính lại theo số token thật.
  async generate(input: GenerationInput) {
    this.config.requireProvider();
    const deadline = Date.now() + this.config.timeout;
    const model = this.config.model;
    const instruction = { parts: [{ text: input.instruction }] };
    const contents = [
      {
        role: "user",
        parts: [
          { text: JSON.stringify(input.data) },
          ...(input.file ? [{ inlineData: input.file }] : []),
        ],
      },
    ];
    // Gemini counts the same instruction, text and media sent in generateContent.
    // Reserve the full response cap (including thinking) plus a margin for schema overhead.
    const maxOutputTokens = 2048;
    const request = {
      systemInstruction: instruction,
      contents,
      generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: input.schema,
        maxOutputTokens,
        thinkingConfig: { thinkingLevel: "minimal" },
      },
    };
    const settleOutput = await this.limits.reserveCost(
      Math.ceil(maxOutputTokens * this.config.generationOutputRate),
    );
    let settleInput: ((actual: number) => Promise<void>) | undefined;
    try {
      await input.beforeCall();
      const counted = await this.call(
        model,
        "countTokens",
        {
          generateContentRequest: { model: "models/" + model, ...request },
        },
        deadline,
      );
      if (
        !Number.isSafeInteger(counted.totalTokens) ||
        counted.totalTokens! < 1 ||
        counted.totalTokens! > 50_000
      ) {
        throw new ProviderError("PROVIDER_FAILED");
      }
      settleInput = await this.limits.reserveCost(
        Math.ceil(
          (counted.totalTokens! + 1024) * this.config.generationInputRate,
        ),
      );
      await input.beforeCall();
    } catch (error) {
      await settleInput?.(0);
      await settleOutput(0);
      throw error;
    }
    const response = await this.call(
      model,
      "generateContent",
      request,
      deadline,
    );
    const usage = this.generationUsage(response);
    if (usage) {
      await settleInput(
        Math.ceil(usage.input * this.config.generationInputRate),
      );
      await settleOutput(
        Math.ceil(usage.output * this.config.generationOutputRate),
      );
    }
    const candidate = response.candidates?.[0];
    const text = candidate?.content?.parts
      ?.filter((part) => !part.thought)
      .map((part) => part.text ?? "")
      .join("");
    if (candidate?.finishReason !== "STOP" || !text || text.length > 20_000)
      throw new ProviderError("PROVIDER_OUTPUT_INVALID");
    try {
      return {
        value: JSON.parse(text) as unknown,
        usage,
        modelVersion: response.modelVersion ?? model,
      };
    } catch {
      throw new ProviderError("PROVIDER_OUTPUT_INVALID");
    }
  }

  // Đổi đoạn chữ thành vector để so độ giống nhau về nghĩa.
  async embed(
    text: string,
    purpose: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY",
    beforeCall: BeforeCall,
  ) {
    this.config.requireProvider();
    const deadline = Date.now() + this.config.timeout;
    const model = this.config.embeddingModel;
    const reserve = Math.ceil(
      (Buffer.byteLength(text, "utf8") + 32) * this.config.embeddingInputRate,
    );
    const settle = await this.limits.reserveCost(reserve);
    try {
      await beforeCall();
    } catch (error) {
      await settle(0);
      throw error;
    }
    const response = await this.call(
      model,
      "embedContent",
      {
        model: "models/" + model,
        content: { parts: [{ text }] },
        taskType: purpose,
        outputDimensionality: this.config.dimension,
      },
      deadline,
    );
    const count = response.usageMetadata?.promptTokenCount;
    const usage =
      Number.isSafeInteger(count) && count! > 0
        ? {
            input: count!,
            output: 0,
            costMicros: Math.ceil(count! * this.config.embeddingInputRate),
          }
        : undefined;
    if (usage) await settle(usage.costMicros);
    const vector = response.embedding?.values;
    if (
      !Array.isArray(vector) ||
      vector.length !== this.config.dimension ||
      !vector.every(Number.isFinite) ||
      !vector.some((value) => value !== 0)
    )
      throw new ProviderError("PROVIDER_OUTPUT_INVALID");
    const norm = Math.hypot(...vector);
    return { vector: vector.map((value) => value / norm), usage };
  }

  // Tính số token và chi phí của một lần gọi; số liệu bất thường thì trả undefined.
  private generationUsage(response: ModelResponse): Usage | undefined {
    const usage = response.usageMetadata;
    const input = usage?.promptTokenCount;
    const output =
      (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
    if (
      !Number.isSafeInteger(input) ||
      input! < 1 ||
      !Number.isSafeInteger(output) ||
      output < 0
    )
      return undefined;
    return {
      input: input!,
      output,
      costMicros:
        Math.ceil(input! * this.config.generationInputRate) +
        Math.ceil(output * this.config.generationOutputRate),
    };
  }
}
