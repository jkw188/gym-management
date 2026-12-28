// Tầng giao diện: hàng ô số liệu dùng chung cho các trang báo cáo.
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../components/Icon';

// Hàng ô số liệu ở đầu trang báo cáo.
export function ReportMetrics({
  label,
  metrics,
  loading = false,
}: {
  label: string;
  metrics: {
    label: string;
    value: ReactNode;
    icon: IconName;
    note?: ReactNode;
  }[];
  loading?: boolean;
}) {
  return (
    <dl
      className="gm-report-metrics"
      aria-label={label}
      aria-busy={loading || undefined}
    >
      {metrics.map((metric) => (
        <div className="gm-panel gm-report-metric" key={metric.label}>
          <dt>
            <span className="gm-icon-tile">
              <Icon name={metric.icon} />
            </span>
            {metric.label}
          </dt>
          <dd>
            {loading ? (
              <span
                className="puzzler-skeleton-bar gm-metric-skeleton"
                aria-hidden="true"
              />
            ) : (
              <>
                {metric.value}
                {metric.note && <small>{metric.note}</small>}
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
