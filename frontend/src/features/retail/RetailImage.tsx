// Tầng giao diện: ảnh sản phẩm, có ảnh mặc định để thay thế.
import { useState } from 'react';

// Chỉ nhận ảnh có địa chỉ HTTPS hợp lệ.
function safeImage(value: string | null) {
  if (!value || /[\s\\\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
export const DEFAULT_PRODUCT_IMAGE = "/images/jikang-product-default.jpg";

// Hiện ảnh sản phẩm; địa chỉ sai hoặc tải lỗi thì dùng ảnh mặc định.
export function RetailImage({
  url,
  name,
}: {
  url: string | null;
  name: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!safeImage(url) || failed === url) {
    return (
      <img
        className="gm-retail-thumb"
        src={DEFAULT_PRODUCT_IMAGE}
        alt={`Ảnh mặc định ${name}`}
        width={64}
        height={64}
        loading="lazy"
      />
    );
  }
  return (
    <img
      className="gm-retail-thumb"
      src={url!}
      alt={name}
      width={64}
      height={64}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(url)}
    />
  );
}
