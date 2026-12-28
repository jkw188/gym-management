// Cấu hình NestJS: khai báo phần kho kiến thức của chatbot.
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TransactionModule } from '../../../infrastructure/transaction/transaction.module';
import { AuthModule } from '../../auth/auth.module';
import { ChatbotProviderModule } from '../provider.module';
import { KnowledgeController } from './knowledge.controller';
import { KNOWLEDGE_MODELS } from './knowledge.schema';
import { KnowledgeService } from './knowledge.service';

@Module({
  imports: [
    AuthModule,
    TransactionModule,
    ChatbotProviderModule,
    MongooseModule.forFeature(KNOWLEDGE_MODELS),
  ],
  controllers: [KnowledgeController],
  providers: [KnowledgeService],
  exports: [KnowledgeService],
})
export class KnowledgeModule {}
