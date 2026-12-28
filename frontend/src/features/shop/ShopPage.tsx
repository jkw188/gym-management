// Tầng giao diện – trang (US-35 bước 3): /shop – Guest/Member tìm, lọc sản phẩm đang bán và mở trang chi tiết.
// Chỉ xem: không gửi request ghi, không giữ hàng hay giữ giá (US-35-F04, TC09).
import { useEffect, useState } from "react";
import {
  useViewportList,
  withListLimit,
} from "../../components/useViewportList";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client";
import { FilterBar } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { PuzzlerPagination } from "../../components/Puzzler";
import { SearchField } from "../../components/SearchField";
import { formatVnd } from "../../utils/money";
import {
  shopApi,
  type PublicCategory,
  type PublicPage,
  type PublicProduct,
} from "./shop.api";
import { AVAILABILITY_TEXT, canRetry, ShopImage } from "./ShopParts";

// Lỗi 400 có details thì hiện lý do cụ thể; lỗi khác hiện message của server hoặc câu chung.
function errorText(error: unknown): string {
  if (!(error instanceof ApiError))
    return "Không kết nối được máy chủ. Bộ lọc vẫn được giữ, hãy thử lại.";
  if (error.details && error.details.length > 0)
    return error.details.map((detail) => detail.message).join(". ");
  return error.message;
}

export function ShopPage() {
  // Chữ đang gõ trong ô tìm kiếm; q là giá trị đã chốt sau 300ms ngừng gõ.
  const [searchText, setSearchText] = useState("");
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [page, setPage] = useState(1);
  const { listRef, limit, ready } = useViewportList(() => setPage(1), {
    rowHeight: 280,
    grid: { minWidth: 205, gap: 12 },
  });
  const [availability, setAvailability] = useState("");
  const [draftCategoryId, setDraftCategoryId] = useState("");
  const [draftAvailability, setDraftAvailability] = useState("");
  // Tăng số này để tải lại đúng bộ lọc hiện tại (nút "Thử lại").
  const [reloadCount, setReloadCount] = useState(0);

  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [data, setData] = useState<PublicPage<PublicProduct> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(false);

  // Danh mục cho ô chọn; lỗi thì ô chỉ còn "Tất cả", danh sách sản phẩm vẫn dùng được.
  useEffect(() => {
    shopApi
      .listCategories()
      .then((page) => setCategories(page.items))
      .catch(() => setCategories([]));
  }, []);

  // Debounce 300ms: gõ nhanh "nước" chỉ gửi một request q=nước.
  useEffect(() => {
    const timer = setTimeout(() => {
      const keyword = searchText.trim();
      if (keyword !== q) {
        setQ(keyword);
        setPage(1);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText, q]);

  // Tải danh sách mỗi khi bộ lọc đã chốt đổi hoặc bấm "Thử lại".
  useEffect(() => {
    if (!ready) return;
    // ignore = true khi bộ lọc đã đổi tiếp, để response cũ về muộn không ghi đè kết quả mới.
    let ignore = false;
    setLoading(true);
    setError("");
    // US-35-TC12: đang tải hoặc lỗi thì không hiện danh sách cũ như thể vẫn đúng.
    setData(null);
    shopApi
      .listProducts(
        withListLimit(
          { q, categoryId, availability, ...(page > 1 ? { page } : {}) },
          limit,
        ),
      )
      .then((result) => {
        if (!ignore) setData(result);
      })
      .catch((failure) => {
        if (ignore) return;
        setError(errorText(failure));
        setRetry(canRetry(failure));
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [q, categoryId, availability, reloadCount, page, ready, limit]);

  return (
    <section className="auth-card classes-page jk-catalog-page">
      <h1>Cửa hàng</h1>
      <p>
        Giá và tình trạng hàng tại thời điểm xem. Xem sản phẩm không giữ hàng
        hay giữ giá.
      </p>

      <div className="gm-desk-list">
        <FilterBar
          title="Bộ lọc sản phẩm"
          onOpen={() => {
            setDraftCategoryId(categoryId);
            setDraftAvailability(availability);
          }}
          onSubmit={(event, fromDialog) => {
            event.preventDefault();
            setQ(searchText.trim());
            setPage(1);
            if (fromDialog) {
              setCategoryId(draftCategoryId);
              setAvailability(draftAvailability);
            }
          }}
          search={
            <SearchField
              label="Tìm sản phẩm"
              placeholder="Nhập tên hoặc mã sản phẩm"
              maxLength={120}
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
          }
        >
          <label>
            Danh mục
            <select
              value={draftCategoryId}
              onChange={(event) => setDraftCategoryId(event.target.value)}
            >
              <option value="">Tất cả</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tình trạng
            <select
              value={draftAvailability}
              onChange={(event) => setDraftAvailability(event.target.value)}
            >
              <option value="">Tất cả</option>
              <option value="IN_STOCK">Còn hàng</option>
              <option value="OUT_OF_STOCK">Hết hàng</option>
            </select>
          </label>
        </FilterBar>

        <div className="gm-viewport-list" ref={listRef}>
          {loading && <p>Đang tải sản phẩm...</p>}

          {error && (
            <div className="form-error" role="alert">
              <p>{error}</p>
              {retry && (
                <button
                  type="button"
                  onClick={() => setReloadCount((count) => count + 1)}
                >
                  <Icon name="retry" label="Thử lại" />
                </button>
              )}
            </div>
          )}

          {data && data.items.length === 0 && (
            <p>Không tìm thấy sản phẩm phù hợp.</p>
          )}

          {data && data.items.length > 0 && (
            <ul aria-label="Danh sách sản phẩm" className="jk-catalog-grid">
              {data.items.map((product) => (
                <li
                  data-list-row
                  key={product.id}
                  className="jk-catalog-product"
                >
                  <div className="jk-catalog-media">
                    <ShopImage
                      url={product.imageUrl}
                      name={product.name}
                      size={320}
                    />
                  </div>
                  <div className="jk-catalog-copy">
                    <h2>{product.name}</h2>
                    <small>
                      {product.category.name} · {product.sku}
                    </small>
                    <span className="shop-price">
                      {formatVnd(product.price)}
                    </span>
                    <span
                      className={
                        product.availability === "IN_STOCK"
                          ? "status status-good"
                          : "status"
                      }
                    >
                      {AVAILABILITY_TEXT[product.availability]}
                    </span>
                    <Link
                      className="jk-cart-continue"
                      to={`/shop/${product.id}`}
                    >
                      Xem chi tiết
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {data && (page > 1 || data.totalPages > 1) && (
            <PuzzlerPagination
              page={data.page}
              totalPages={data.totalPages}
              label="Phân trang cửa hàng"
              onPage={setPage}
            />
          )}
        </div>
      </div>
    </section>
  );
}
