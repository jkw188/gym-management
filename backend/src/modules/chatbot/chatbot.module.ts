// Cấu hình NestJS: khai báo các thành phần của chatbot tư vấn.
import { Module } from '@nestjs/common';
import { TransactionModule } from '../../infrastructure/transaction/transaction.module';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { SalesModule } from '../sales/sales.module';
import { ChatbotController } from './chatbot.controller';
import { ChatbotOriginGuard, ChatbotPrincipalService } from './chatbot-principal.service';
import { ChatbotService } from './chatbot.service';
import { ConsultationService } from './consultation.service';
import { InBodyService } from './inbody.service';
import { KnowledgeModule } from './knowledge/knowledge.module';
import { NutritionCalculator } from './nutrition-calculator';
import { ChatbotProviderModule } from './provider.module';

@Module({
  imports: [
    AuthModule,
    CatalogModule,
    KnowledgeModule,
    SalesModule,
    TransactionModule,
    ChatbotProviderModule,
  ],
  controllers: [ChatbotController],
  providers: [
    ChatbotService,
    ChatbotPrincipalService,
    ChatbotOriginGuard,
    ConsultationService,
    InBodyService,
    NutritionCalculator,
  ],
})
export class ChatbotModule {}
