// Cấu hình NestJS: khai báo phiếu nhập, phiếu xuất và phiếu điều chỉnh kho.
import { StockAdjustmentsController } from './stock-adjustments.controller';
import { StockAdjustmentsService } from './stock-adjustments.service';
import { StockIssuesController } from './stock-issues.controller';
import { StockIssuesService } from './stock-issues.service';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ServerClock } from '../../common/utils/business-date';
import { TransactionModule } from '../../infrastructure/transaction/transaction.module';
import { InventoryModule } from '../inventory/inventory.module';
import { OperationsModule } from '../operations/operations.module';
import { StockReceiptsController } from './stock-receipts.controller';
import { StockReceiptsService } from './stock-receipts.service';
import { StockRepository } from './stock.repository';
import { STOCK_MODELS } from './stock.schema';

@Module({
  imports: [
    TransactionModule,
    OperationsModule,
    InventoryModule,
    MongooseModule.forFeature(STOCK_MODELS),
  ],
  controllers: [
    StockAdjustmentsController,
    StockReceiptsController,
    StockIssuesController,
  ],
  providers: [
    StockAdjustmentsService,
    StockRepository,
    StockReceiptsService,
    StockIssuesService,
    ServerClock,
  ],
})
export class StockModule {}
