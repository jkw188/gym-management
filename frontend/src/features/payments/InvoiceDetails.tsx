// Tầng giao diện: hiển thị chứng từ (hóa đơn) và tóm tắt khoản đã thu.
import { formatDay } from '../../utils/day';
import { useEffect, useState } from 'react';
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerPagination } from '../../components/Puzzler';
import { paymentsApi, type InvoiceDetail, type PaymentSettlementResult } from './payments.api';
import { OperationsRecordLink } from '../auth/OperationsRecordLink';
import { refundLabel } from '../orders/OrderCancellation';
import { kindLabel, orderStatusLabel } from '../../utils/labels';
import { buyerLabel, money, paymentError, timestamp } from './payments-format';

const methodLabels: Record<string, string> = {
  CASH: "Tiền mặt",
  TRANSFER: "Chuyển khoản",
  VNPAY: "VNPay",
};

// Tải và hiện nội dung một hóa đơn.
export function InvoiceDetails({
  id,
  initiallyOpen = false,
  linkToOrder = false,
  headless = false,
}: {
  id: string;
  initiallyOpen?: boolean;
  linkToOrder?: boolean;
  headless?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen || headless);
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [linePage, setLinePage] = useState(1);
  const [printing, setPrinting] = useState(false);
  // Khi in thì bỏ phân trang để giấy có đủ mọi dòng hàng; hộp in đóng lại thì trở về như cũ.
  const linesPerPage = printing ? 1000 : 4;
  useEffect(() => {
    if (!printing) return;
    window.print();
    setPrinting(false);
  }, [printing]);
  useEffect(() => {
    let active = true;
    setInvoice(null);
    setError("");
    if (open)
      paymentsApi.invoice(id).then(
        (value) => {
          if (active) setInvoice(value);
        },
        (reason) => {
          if (active) setError(paymentError(reason));
        },
      );
    return () => {
      active = false;
    };
  }, [id, open, retry]);
  return (
    <section aria-label="Chứng từ nội bộ">
      {!headless && (
        <button
          type="button"
          className="secondary"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Ẩn chứng từ" : "Xem chứng từ"}
        </button>
      )}
      {open &&
        (error ? (
          <div role="alert" className="gm-form-alert">
            <p>{error}</p>
            <button
              type="button"
              className="secondary"
              onClick={() => setRetry((value) => value + 1)}
            >
              Tải lại chứng từ
            </button>
          </div>
        ) : !invoice ? (
          <p role="status">Đang tải chứng từ…</p>
        ) : (
          <article
            className={printing ? "jk-invoice-print" : undefined}
            style={headless ? undefined : { marginTop: 12 }}
          >
            <dl className="gm-facts">
              <div>
                <dt>Số chứng từ</dt>
                <dd>{invoice.invoiceNo}</dd>
              </div>
              <div>
                <dt>Mã giao dịch</dt>
                <dd>{invoice.transactionCode}</dd>
              </div>
              <div>
                <dt>Ngày lập</dt>
                <dd>{timestamp(invoice.issuedAt)}</dd>
              </div>
              <div>
                <dt>Tổng tiền</dt>
                <dd>{money(invoice.totalAmount)}</dd>
              </div>
              <div className="gm-facts-wide">
                <dt>Người mua lúc lập</dt>
                <dd>{buyerLabel(invoice.buyerSnapshot)}</dd>
              </div>
              {invoice.orderCode && (
                <div className="gm-facts-wide">
                  <dt>Đơn hàng</dt>
                  <dd>
                    {invoice.orderCode}
                    {invoice.orderStatus
                      ? ` · ${orderStatusLabel(invoice.orderStatus)}`
                      : ""}{" "}
                    {linkToOrder && (
                      <OperationsRecordLink record="order" id={invoice.orderId}>
                        Mở đơn hàng
                      </OperationsRecordLink>
                    )}
                  </dd>
                </div>
              )}
              {invoice.serviceLine && (
                <>
                  <div>
                    <dt>Gói dịch vụ</dt>
                    <dd>
                      {invoice.serviceLine.planName} (
                      {kindLabel(invoice.serviceLine.kind)})
                    </dd>
                  </div>
                  {/* US-21-TC17: chứng từ giữ quyền lợi gói theo snapshot lúc thu, không đọc lại gói hiện tại. */}
                  <div className="gm-facts-wide">
                    <dt>Quyền lợi lúc bán</dt>
                    <dd>{invoice.serviceLine.benefits}</dd>
                  </div>
                  <div>
                    <dt>Kỳ dịch vụ</dt>
                    <dd>
                      {formatDay(invoice.serviceLine.startDate)} –{" "}
                      {formatDay(invoice.serviceLine.endDate)}
                    </dd>
                  </div>
                  <div>
                    <dt>Giá gốc / Khấu trừ</dt>
                    <dd>
                      {money(invoice.serviceLine.listPrice)} /{" "}
                      {money(invoice.serviceLine.creditAmount)}
                    </dd>
                  </div>
                  <div>
                    <dt>Số buổi</dt>
                    <dd>
                      {invoice.serviceLine.sessions
                        ? `${invoice.serviceLine.sessions} buổi`
                        : "—"}
                    </dd>
                  </div>
                </>
              )}
              {invoice.payment ? (
                <>
                  <div>
                    <dt>Phương thức thu</dt>
                    <dd>
                      {methodLabels[invoice.payment.method] ??
                        invoice.payment.method}{" "}
                      · {money(invoice.payment.amount)}
                    </dd>
                  </div>
                  <div>
                    <dt>Tham chiếu</dt>
                    <dd>{invoice.payment.reference || "—"}</dd>
                  </div>
                  {invoice.payment.paidAt && (
                    <div className="gm-facts-wide">
                      <dt>Thời điểm thực nhận</dt>
                      <dd>{timestamp(invoice.payment.paidAt)}</dd>
                    </div>
                  )}
                </>
              ) : (
                <div className="gm-facts-wide">
                  <dt>Khoản thu</dt>
                  <dd>Chứng từ không có khoản thu tiền</dd>
                </div>
              )}
            </dl>
            {invoice.retailLines && invoice.retailLines.length > 0 && (
              <div className="gm-dialog-table-wrap">
                <div className="puzzler-scroll">
                  <table className="puzzler-table">
                    <PuzzlerColGroup widths={["44%", "10%", "22%", "24%"]} />
                    <thead>
                      <tr>
                        <th>Sản phẩm</th>
                        <th>SL</th>
                        <th>Đơn giá</th>
                        <th>Thành tiền</th>
                      </tr>
                    </thead>
                    {(() => {
                      const safeLinePage = Math.min(
                        linePage,
                        Math.max(
                          1,
                          Math.ceil(invoice.retailLines.length / linesPerPage),
                        ),
                      );
                      const visibleLines = invoice.retailLines.slice(
                        (safeLinePage - 1) * linesPerPage,
                        safeLinePage * linesPerPage,
                      );
                      return (
                        <tbody key={safeLinePage}>
                          {visibleLines.map((line) => (
                            <tr key={line.productId}>
                              <td>
                                <strong>{line.name}</strong>
                                <small className="jk-table-date">
                                  {line.sku}
                                </small>
                              </td>
                              <td>{line.quantity}</td>
                              <td>{money(line.unitPrice)}</td>
                              <td>
                                <strong>{money(line.lineTotal)}</strong>
                              </td>
                            </tr>
                          ))}
                          {invoice.retailLines.length > 4 && (
                            <PuzzlerBlanks
                              columns={4}
                              count={4 - visibleLines.length}
                            />
                          )}
                        </tbody>
                      );
                    })()}
                  </table>
                </div>
                {invoice.retailLines.length > linesPerPage && (
                  <PuzzlerPagination
                    page={Math.min(
                      linePage,
                      Math.ceil(invoice.retailLines.length / 4),
                    )}
                    totalPages={Math.ceil(invoice.retailLines.length / 4)}
                    label="Phân trang dòng hàng chứng từ"
                    onPage={setLinePage}
                  />
                )}
              </div>
            )}
            {invoice.refunds &&
              invoice.refunds.length > 0 &&
              invoice.refunds.map((refund) => (
                <p
                  key={refund.id}
                  className="gm-form-note"
                  style={{ marginTop: 10, marginBottom: 0 }}
                >
                  Nghĩa vụ hoàn: <strong>{money(refund.amount)}</strong> ·{" "}
                  {refundLabel(refund.status)}
                </p>
              ))}
            <div className="jk-dialog-actions jk-no-print">
              <button
                type="button"
                className="secondary"
                onClick={() => setPrinting(true)}
              >
                In / Lưu PDF
              </button>
            </div>
          </article>
        ))}
    </section>
  );
}

// Tóm tắt kết quả sau khi xác nhận thu tiền.
export function SettlementSummary({
  result,
}: {
  result: PaymentSettlementResult;
}) {
  return (
    <section
      aria-label="Kết quả xác nhận thu"
      className="gm-form-meta"
      style={{ marginBottom: 0 }}
    >
      <dl className="gm-facts">
        <div>
          <dt>Mã giao dịch</dt>
          <dd>{result.transactionCode}</dd>
        </div>
        <div>
          <dt>Số chứng từ</dt>
          <dd>{result.invoiceNo}</dd>
        </div>
        {result.kind === "RETAIL" ? (
          <div className="gm-facts-wide">
            <dt>Đơn hàng</dt>
            <dd>{result.orderCode} đã thanh toán (bàn giao là bước riêng)</dd>
          </div>
        ) : (
          <>
            <div>
              <dt>Kỳ gói thực tế</dt>
              <dd>
                {formatDay(result.startDate)} – {formatDay(result.endDate)}
              </dd>
            </div>
            <div>
              <dt>Mã gói hội viên</dt>
              <dd>{result.membershipId}</dd>
            </div>
          </>
        )}
      </dl>
      <p className="gm-form-note" style={{ marginTop: 10, marginBottom: 10 }}>
        {result.notificationState === "NO_LINKED_ACCOUNT"
          ? "Thông báo đã lưu; hội viên chưa có tài khoản nhận."
          : "Đã xác nhận khoản thu và lưu thông báo."}
      </p>
      <InvoiceDetails id={result.invoiceId} />
    </section>
  );
}
