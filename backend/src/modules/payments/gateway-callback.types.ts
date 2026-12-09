// Tầng kiểu dữ liệu – US-68 bước 5: kết quả cổng ĐÃ KIỂM CHỮ KÝ (từ IPN, sau này cả QUERYDR) và kết quả xử lý của apply.
// IPN và QUERYDR cùng đổi dữ liệu của mình về GatewayReceipt rồi gọi chung GatewayCallbackService.apply (spec US-68-F05).

export interface GatewayReceipt {
  // US-68-D14: nguồn của kết quả. Hai nguồn hiểu vnp_ResponseCode khác nhau nên phân loại khác nhau.
  channel: 'IPN' | 'QUERYDR';
  merchantCode: string;          // vnp_TmnCode
  merchantRef: string;           // vnp_TxnRef = payment_attempts.merchant_ref
  amount: string | null;         // VND (đã chia 100); null khi vnp_Amount sai định dạng
  currency?: string;             // vnp_CurrCode nếu cổng gửi
  responseCode: string;          // vnp_ResponseCode
  transactionStatus: string;     // vnp_TransactionStatus
  transactionNo?: string;        // vnp_TransactionNo – mã giao dịch phía cổng
  bankCode?: string;             // vnp_BankCode
  payDate: Date | null;          // vnp_PayDate đã đọc theo GMT+7; null khi thiếu/sai
}

// US-68-F11: bốn loại kết quả cổng.
export type GatewayOutcome = 'SUCCESS' | 'FAILURE' | 'PENDING' | 'UNKNOWN';

// Kết quả apply; IPN đổi sang RspCode, QUERYDR (bước 7) dùng cho màn đối soát.
export type CallbackResult =
  | 'CONFIRMED'          // vừa áp dụng tiền
  | 'ALREADY_CONFIRMED'  // receipt/kết quả này đã ghi trước đó
  | 'NOT_FOUND'          // không có attempt khớp merchant + merchant_ref
  | 'INVALID_AMOUNT'     // số tiền/tiền tệ lệch với attempt
  | 'RECORDED';          // đã ghi bền vững kết quả không có tiền / chưa rõ (FAILED, PENDING, UNKNOWN, case)
