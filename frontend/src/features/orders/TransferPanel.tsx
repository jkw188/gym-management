// Tầng giao diện – khung tài khoản nhận chuyển khoản trong chi tiết đơn: ngân hàng, số tài khoản, số tiền, nội dung và nút sao chép.
// Chỉ hiển thị dữ liệu server trả về; không có nút "Tôi đã chuyển khoản" vì chỉ nhân viên xác nhận khoản thu (US-42-TC07).
import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { formatVnd } from '../../utils/money';
import type { OwnPaymentInstructions } from './my-orders.api';

type TransferOption = NonNullable<OwnPaymentInstructions["transferOptions"]>[number];

// US-42-TC07: một tài khoản nhận; amountDue là số tiền phải trả, dạng chuỗi số đồng do server tính.
export function TransferPanel({ option, amountDue }: { option: TransferOption; amountDue: string }) {
  // Câu báo sau khi bấm sao chép (thành công hoặc trình duyệt không cho phép).
  const [message, setMessage] = useState("");

  // Chép một giá trị vào bộ nhớ tạm để khách dán sang ứng dụng ngân hàng, tránh gõ sai số.
  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(`Đã sao chép ${label}`);
    } catch {
      // Trình duyệt chặn quyền sao chép: báo để khách tự chép, thông tin vẫn hiện đủ trên màn hình.
      setMessage(`Không sao chép được ${label}. Bạn hãy chép tay.`);
    }
  }

  return (
    <div className="jk-transfer">
      <p className="jk-transfer-bank">
        <Icon name="card" /> {option.bankName}
      </p>
      <dl>
        <div className="jk-transfer-row">
          <div>
            <dt>Số tài khoản</dt>
            <dd className="jk-transfer-number">{option.accountNumber}</dd>
          </div>
          <button type="button" className="secondary jk-transfer-copy" aria-label="Sao chép số tài khoản" onClick={() => void copy("số tài khoản", option.accountNumber)}>
            Sao chép
          </button>
        </div>
        <div>
          <dt>Chủ tài khoản</dt>
          <dd>{option.accountName}</dd>
        </div>
        <div className="jk-transfer-row">
          <div>
            <dt>Số tiền</dt>
            <dd className="jk-transfer-amount">{formatVnd(amountDue)}</dd>
          </div>
          {/* Chép số thuần (1150000) vì ô số tiền của ứng dụng ngân hàng thường không nhận dấu chấm và ký hiệu đồng. */}
          <button type="button" className="secondary jk-transfer-copy" aria-label="Sao chép số tiền" onClick={() => void copy("số tiền", amountDue)}>
            Sao chép
          </button>
        </div>
        <div className="jk-transfer-row">
          <div>
            <dt>Nội dung chuyển khoản</dt>
            <dd>{option.transferContent}</dd>
          </div>
          <button type="button" className="secondary jk-transfer-copy" aria-label="Sao chép nội dung" onClick={() => void copy("nội dung chuyển khoản", option.transferContent)}>
            Sao chép
          </button>
        </div>
      </dl>
      <p className="jk-transfer-warning">Ghi đúng nội dung này để nhân viên tìm được khoản tiền của bạn.</p>
      <p role="status">{message}</p>
    </div>
  );
}
