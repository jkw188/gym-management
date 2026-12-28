// Tầng giao diện – thành phần dùng chung: ảnh trang trí cho gói tập theo loại gói (GYM hoặc PT).
// Gói không có field ảnh trong spec, nên mọi gói cùng loại dùng chung một ảnh; ảnh chỉ để trang trí.

const PLAN_IMAGES: Record<"GYM" | "PT", string> = {
  GYM: "/images/jikang-gym.webp",
  PT: "/images/jikang-pt.webp",
};

// alt="" vì ảnh chỉ trang trí: trình đọc màn hình bỏ qua, tên gói đã có ở tiêu đề thẻ.
export function PlanImage({ kind }: { kind: "GYM" | "PT" }) {
  return (
    <img
      className="plan-image"
      src={PLAN_IMAGES[kind]}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  );
}
