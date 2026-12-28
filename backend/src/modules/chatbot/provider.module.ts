// Cấu hình NestJS: chọn Gemini làm nơi cung cấp AI cho chatbot và kho kiến thức.
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ChatbotConfig } from './chatbot.config';
import { ChatbotLimits } from './chatbot-limits.service';
import { CHATBOT_MODELS } from './chatbot.schema';
import { EmbeddingProvider, GeminiProvider, LlmProvider } from './model-provider';

@Module({
  imports: [MongooseModule.forFeature(CHATBOT_MODELS)],
  providers: [
    ChatbotConfig,
    ChatbotLimits,
    GeminiProvider,
    { provide: EmbeddingProvider, useExisting: GeminiProvider },
    { provide: LlmProvider, useExisting: GeminiProvider },
  ],
  exports: [
    ChatbotConfig,
    ChatbotLimits,
    EmbeddingProvider,
    LlmProvider,
    MongooseModule,
  ],
})
export class ChatbotProviderModule {}
