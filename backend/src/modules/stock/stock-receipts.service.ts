// Tầng nghiệp vụ: phiếu nhập kho, dùng lại toàn bộ luật chung trong StockDocumentsService.
import { Injectable } from '@nestjs/common';
import { StockDocumentsService } from './stock-documents.service';

@Injectable()
export class StockReceiptsService extends StockDocumentsService {
  protected readonly kind = "RECEIPT" as const;
}
