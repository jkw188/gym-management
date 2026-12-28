// Tầng giao diện – thành phần dùng chung (US-35 bước 3): ảnh sản phẩm có placeholder, nhãn tình trạng kho, luật nút "Thử lại".
import { useState } from 'react';
import { ApiError } from '../../api/client';
import type { Availability } from './shop.api';

// Chỉ lỗi mạng (không có status) và lỗi 5xx mới nên "Thử lại"; lỗi 4xx gửi lại y nguyên vẫn sai.
export function canRetry(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status === undefined || error.status >= 500;
}

// US-35-TC03: nhãn hiển thị cho từng tình trạng kho.
export const AVAILABILITY_TEXT: Record<Availability, string> = { IN_STOCK: "Còn hàng", OUT_OF_STOCK: "Hết hàng", UNAVAILABLE: "Không khả dụng" };

// Chỉ hiện ảnh HTTPS hợp lệ (theo luật ảnh của US-34); URL lạ coi như không có ảnh.
function isSafeImage(url: string | undefined): url is string {
  // Có khoảng trắng, dấu \ hoặc ký tự điều khiển thì không phải địa chỉ ảnh bình thường.
  if (!url || /[\s\\\u0000-\u001f\u007f]/.test(url)) return false;
  try {
    // Phải là https và không kèm tài khoản/mật khẩu trong địa chỉ.
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export const DEFAULT_PRODUCT_IMAGE = "/images/jikang-product-default.jpg";

// US-35-TC12: không có ảnh hoặc ảnh tải lỗi thì hiện ảnh mặc định thay cho ảnh vỡ.
export function ShopImage({ url, name, size }: { url?: string; name: string; size: number }) {
  // Nhớ địa chỉ ảnh tải lỗi; sang sản phẩm có ảnh khác thì tự thử lại.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!isSafeImage(url) || failedUrl === url)
    return (
      <span className="shop-image-placeholder">
        <img src={DEFAULT_PRODUCT_IMAGE} alt="" width={size} height={size} loading="lazy" />
        {name && <span className="sr-only">Không có ảnh</span>}
      </span>
    );
  return <img src={url} alt={name} width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />;
}
