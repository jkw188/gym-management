// Tầng giao diện – trang: Admin quản lý danh mục và sản phẩm bán lẻ.
import { PuzzlerBlanks, PuzzlerColGroup, PuzzlerEmpty, PuzzlerPagination } from '../../components/Puzzler';
import { FilterBar } from '../../components/FilterBar';
import { WorkspaceDialog } from '../../components/WorkspaceDialog';
import { SearchField } from '../../components/SearchField';
import { StatusChip } from '../../components/StatusChip';
import { Icon } from '../../components/Icon';
import { useEffect, useRef, useState } from 'react';
import { useViewportList } from '../../components/useViewportList';
import { retailApi, type CatalogKind, type Category, type Product, type RetailPage } from './retail.api';
import { RetailForm } from './RetailForm';
import { RetailImage } from './RetailImage';

// Một trang dùng cho cả danh mục và sản phẩm, phân biệt bằng kind.
export function RetailCatalogPage({ kind }: { kind: CatalogKind }) {
  const product = kind === "products";
  const [q, setQ] = useState(""),
    [search, setSearch] = useState(""),
    [status, setStatus] = useState(""),
    [categoryId, setCategoryId] = useState("");
  const [draft, setDraft] = useState({ status: "", categoryId: "" });
  const [page, setPage] = useState(1),
    [revision, setRevision] = useState(0);
  const { listRef, limit, ready } = useViewportList(() => setPage(1), {
    rowHeight: product ? 72 : 42,
  });
  const [data, setData] = useState<RetailPage<Category | Product>>(),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [categories, setCategories] = useState<RetailPage<Category>>(),
    [categoryPage, setCategoryPage] = useState(1),
    [categoryError, setCategoryError] = useState("");
  const [form, setForm] = useState<{ initial?: Category | Product } | null>(
      null,
    ),
    [notice, setNotice] = useState("");
  const [detailLoading, setDetailLoading] = useState(false);
  const opening = useRef(false),
    detailRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    detailRequest.current?.abort();
    opening.current = false;
    setDetailLoading(false);
    setForm(null);
  }, [kind]);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    retailApi
      .list(
        kind,
        {
          page,
          limit: limit ?? 20,
          q: search,
          status,
          ...(product ? { categoryId } : {}),
        },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error
              ? failure.message
              : "Không tải được danh sách.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [kind, page, search, status, categoryId, revision, product, ready, limit]);
  useEffect(() => {
    if (!product) return;
    const controller = new AbortController();
    setCategoryError("");
    retailApi
      .list<Category>(
        "categories",
        { page: categoryPage, limit: 100 },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setCategories(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setCategoryError(
            failure instanceof Error
              ? failure.message
              : "Không tải được danh mục.",
          );
      });
    return () => controller.abort();
  }, [product, categoryPage, revision]);
  async function edit(id: string) {
    if (opening.current || form) return;
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    opening.current = true;
    setDetailLoading(true);
    setError("");
    try {
      const initial = await retailApi.detail(kind, id, controller.signal);
      if (!controller.signal.aborted) setForm({ initial });
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          failure instanceof Error
            ? failure.message
            : "Không tải được chi tiết.",
        );
    } finally {
      if (!controller.signal.aborted) {
        opening.current = false;
        setDetailLoading(false);
      }
    }
  }
  return (
    <section className="auth-card">
      <h2>{product ? "Quản lý sản phẩm bán lẻ" : "Quản lý danh mục bán lẻ"}</h2>
      {notice && <p role="status">{notice}</p>}
      {form && (
        <WorkspaceDialog
          title={
            form.initial
              ? product
                ? "Chỉnh sửa sản phẩm"
                : "Chỉnh sửa danh mục"
              : product
                ? "Tạo sản phẩm"
                : "Tạo danh mục"
          }
          onClose={() => setForm(null)}
        >
          <RetailForm
            kind={kind}
            initial={form.initial}
            onClose={() => setForm(null)}
            onSaved={() => {
              setForm(null);
              setNotice("Đã lưu thành công.");
              setRevision((value) => value + 1);
            }}
          />
        </WorkspaceDialog>
      )}
      <div className="gm-desk-list">
        <FilterBar
          onOpen={() => setDraft({ status, categoryId })}
          onSubmit={(_, fromDialog) => {
            if (fromDialog) {
              setStatus(draft.status);
              setCategoryId(draft.categoryId);
            }
            setSearch(q.trim());
            setPage(1);
            setRevision((value) => value + 1);
          }}
          search={
            <SearchField
              label={`Tìm theo tên${product ? " hoặc SKU" : ""}`}
              placeholder={product ? "SKU hoặc tên sản phẩm" : "Tên danh mục"}
              maxLength={120}
              value={q}
              onChange={(event) => setQ(event.target.value)}
            />
          }
          actions={
            <>
              <button
                type="button"
                className="secondary"
                title="Tải lại danh sách"
                onClick={() => setRevision((value) => value + 1)}
              >
                <Icon name="retry" label="Tải lại danh sách" />
              </button>
              <button
                type="button"
                className="gm-primary"
                disabled={Boolean(form) || detailLoading}
                onClick={() => {
                  setNotice("");
                  setForm({});
                }}
              >
                Tạo {product ? "sản phẩm" : "danh mục"}
              </button>
            </>
          }
        >
          <label>
            Lọc trạng thái
            <select
              value={draft.status}
              onChange={(event) =>
                setDraft({ ...draft, status: event.target.value })
              }
            >
              <option value="">Tất cả</option>
              <option value="ACTIVE">Đang bán</option>
              <option value="INACTIVE">Ngừng bán</option>
            </select>
          </label>
          {product && (
            <>
              <label>
                Lọc danh mục
                <select
                  value={draft.categoryId}
                  onChange={(event) =>
                    setDraft({ ...draft, categoryId: event.target.value })
                  }
                >
                  <option value="">Tất cả danh mục</option>
                  {draft.categoryId &&
                    !categories?.items.some(
                      (category) => category.id === draft.categoryId,
                    ) && (
                      <option value={draft.categoryId}>Danh mục đã chọn</option>
                    )}
                  {categories?.items.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                      {category.status === "ACTIVE" ? "" : " (Ngừng bán)"}
                    </option>
                  ))}
                </select>
              </label>
              {categoryError && <p role="alert">{categoryError}</p>}
              <button
                type="button"
                disabled={categoryPage <= 1}
                onClick={() => setCategoryPage((value) => value - 1)}
              >
                Danh mục trước
              </button>
              <button
                type="button"
                disabled={!categories || categoryPage >= categories.totalPages}
                onClick={() => setCategoryPage((value) => value + 1)}
              >
                Danh mục sau
              </button>
            </>
          )}
        </FilterBar>
        <div
          className="gm-viewport-list"
          ref={listRef}
          aria-busy={loading || detailLoading || undefined}
        >
          {(loading || detailLoading) && (
            <p className="sr-only" role="status">
              Đang tải…
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {!error && (
            <>
              <div className="puzzler-scroll">
                {!loading && data?.items.length === 0 && (
                  <PuzzlerEmpty>
                    <p>Không có {product ? "sản phẩm" : "danh mục"} phù hợp.</p>
                  </PuzzlerEmpty>
                )}
                <table
                  className={
                    product ? "puzzler-table puzzler-rows-72" : "puzzler-table"
                  }
                >
                  <PuzzlerColGroup
                    widths={
                      product
                        ? ["20%", "9%", "22%", "12%", "17%", "12%", "8%"]
                        : ["58%", "26%", "16%"]
                    }
                  />
                  <thead>
                    <tr>
                      <th>Tên</th>
                      {product && (
                        <>
                          <th>Ảnh</th>
                          <th>SKU / Danh mục</th>
                          <th>Giá bán</th>
                          <th>Hiệu lực bán</th>
                        </>
                      )}
                      <th>Trạng thái</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.items
                      .filter((row) =>
                        product ? "sku" in row : !("sku" in row),
                      )
                      .map((row) => (
                        <tr key={row.id}>
                          <td>{row.name}</td>
                          {"sku" in row && (
                            <>
                              <td>
                                <RetailImage
                                  url={row.imageUrl}
                                  name={row.name}
                                />
                              </td>
                              <td>
                                {row.sku}
                                <br />
                                {row.categoryName}
                                {row.categoryStatus === "ACTIVE"
                                  ? ""
                                  : " (Ngừng bán)"}
                              </td>
                              <td>
                                {new Intl.NumberFormat("vi-VN").format(
                                  BigInt(row.price),
                                )}{" "}
                                ₫
                              </td>
                              <td>
                                <StatusChip
                                  tone={
                                    row.effectiveActive
                                      ? "good"
                                      : row.status === "ACTIVE"
                                        ? "warn"
                                        : "neutral"
                                  }
                                >
                                  {row.effectiveActive
                                    ? "Đang bán"
                                    : row.status === "ACTIVE"
                                      ? "Ẩn do danh mục ngừng bán"
                                      : "Ngừng bán"}
                                </StatusChip>
                              </td>
                            </>
                          )}
                          <td>
                            <StatusChip
                              tone={
                                row.status === "ACTIVE" ? "good" : "neutral"
                              }
                            >
                              {row.status === "ACTIVE"
                                ? "Đang bán"
                                : "Ngừng bán"}
                            </StatusChip>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="gm-row-link"
                              aria-label={`Sửa ${row.name}`}
                              disabled={Boolean(form) || detailLoading}
                              onClick={() => void edit(row.id)}
                            >
                              Sửa <Icon name="next" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    <PuzzlerBlanks
                      columns={product ? 7 : 3}
                      count={
                        (limit ?? 5) -
                        (data?.items.filter((row) =>
                          product ? "sku" in row : !("sku" in row),
                        ).length ?? 0)
                      }
                      loading={
                        loading &&
                        (!data ||
                          data.items.some((row) =>
                            product ? !("sku" in row) : "sku" in row,
                          ))
                      }
                    />
                  </tbody>
                </table>
              </div>
              <PuzzlerPagination
                page={page}
                totalPages={data?.totalPages ?? 1}
                busy={loading || !data}
                label="Phân trang danh mục bán lẻ"
                onPage={(page) => setPage(page)}
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
