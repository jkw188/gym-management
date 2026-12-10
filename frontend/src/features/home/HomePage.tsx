// Tầng giao diện – trang: trang chủ cho Guest theo docs/design-handoff (DESIGN.md mục 6, bản mẫu guest.html).
// Chỉ đọc dữ liệu công khai (gói tập, lịch lớp, sản phẩm) qua API có sẵn; không có luật nghiệp vụ, lỗi tải thì ẩn phần đó.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { servicesApi, type PublicPlan } from '../services/services.api';
import { shopApi, type PublicProduct } from '../shop/shop.api';
import { AVAILABILITY_TEXT } from '../shop/ShopParts';
import { classesApi, type PublicSession } from '../classes/classes.api';
import { addDays, dayLabel, mondayOf, vietnamDate, vietnamTime } from '../shifts/shift-time';
import { formatVnd } from '../../utils/money';
import { useAuth } from '../auth/AuthProvider';

// Mỗi loại gói hiện tối đa 3 hàng; muốn xem hết thì bấm "Xem tất cả gói dịch vụ".
const PLAN_COUNT = 3;
// Cửa hàng: tối đa 2 danh mục, mỗi danh mục 3 sản phẩm.
const CATEGORY_COUNT = 2;
const PRODUCTS_PER_CATEGORY = 3;
// Lịch lớp: 5 cột từ thứ Hai đến thứ Sáu của tuần hiện tại.
const WEEK_DAYS = 5;

export function HomePage() {
  const { user } = useAuth();
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [sessions, setSessions] = useState<PublicSession[]>([]);
  // Bộ lọc chỉ đổi cách hiển thị dữ liệu đã tải, không gọi lại API.
  const [planKind, setPlanKind] = useState<'GYM' | 'PT'>('GYM');
  const [subject, setSubject] = useState('');
  const [weekStart] = useState(() => mondayOf(new Date()));
  const today = vietnamDate(new Date());

  useEffect(() => {
    // ignore = true khi rời trang trước lúc API trả về, để không cập nhật state của trang đã đóng.
    let ignore = false;
    servicesApi.list({ kind: '', q: '', minPrice: '', maxPrice: '', page: 1 })
      .then(page => { if (!ignore) setPlans(page.items); })
      .catch(() => undefined);
    shopApi.listProducts({ q: '', categoryId: '', availability: '' })
      .then(page => { if (!ignore) setProducts(page.items); })
      .catch(() => undefined);
    // limit 100 (giới hạn của API) để lấy đủ lớp trong 5 ngày.
    classesApi.list({ fromDate: weekStart, toDate: addDays(weekStart, WEEK_DAYS - 1), limit: 100 })
      .then(page => { if (!ignore) setSessions(page.items); })
      .catch(() => undefined);
    return () => { ignore = true; };
  }, [weekStart]);

  const shownPlans = plans.filter(plan => plan.kind === planKind).slice(0, PLAN_COUNT);

  // Danh sách môn lấy từ chính dữ liệu lớp trong tuần (subjectLabel), không gõ cứng.
  const subjectLabels = [...new Set(sessions.map(session => session.subjectLabel))];
  const shownSessions = subject ? sessions.filter(session => session.subjectLabel === subject) : sessions;
  const days = Array.from({ length: WEEK_DAYS }, (_, index) => addDays(weekStart, index));

  // Gom sản phẩm theo tên danh mục, giữ thứ tự server trả.
  const categories: { name: string; items: PublicProduct[] }[] = [];
  for (const product of products) {
    let group = categories.find(item => item.name === product.category.name);
    if (!group) {
      group = { name: product.category.name, items: [] };
      categories.push(group);
    }
    group.items.push(product);
  }

  return <div className="home-page">
    {/* 1. Banner gọn nền navy, ảnh nửa phải. */}
    <section className="home-band">
      <div className="home-hero">
        <img src="/images/gm-hero.webp" alt="Hội viên tập tạ đơn trong phòng tập" width="1320" height="880" fetchPriority="high" />
        <div className="home-hero-text">
          <h1>Rèn luyện thể lực và sự tập trung</h1>
          <p>Không gian tập luyện hiện đại, huấn luyện viên 1 kèm 1 và lớp nhóm miễn phí mỗi tuần.</p>
          <div className="home-actions">
            <Link to="/services" className="button-link">Xem gói tập</Link>
            <Link to="/classes" className="home-hero-link">Xem lịch lớp</Link>
          </div>
        </div>
      </div>
      {/* 2. Dòng thông tin dưới banner. */}
      <dl className="home-facts">
        <div><dt>Mở cửa</dt><dd className="num">5:30 – 22:00 mỗi ngày</dd></div>
        <div><dt>Huấn luyện</dt><dd>1 kèm 1 với PT</dd></div>
        <div><dt>Lớp nhóm</dt><dd>Miễn phí cho hội viên</dd></div>
      </dl>
    </section>

    {/* 3. Gói dịch vụ: tiêu đề + bộ lọc bên trái, danh sách hàng bên phải. */}
    {plans.length > 0 && <section className="home-section home-tone" aria-labelledby="home-plans-title">
      <div className="home-split">
        <div className="home-split-head">
          <h2 id="home-plans-title">Gói dịch vụ</h2>
          <p>Gói Gym tính theo số ngày. Gói PT có thêm số buổi tập 1 kèm 1 với huấn luyện viên.</p>
          <div className="view-switch" role="group" aria-label="Loại gói">
            <button type="button" aria-pressed={planKind === 'GYM'} onClick={() => setPlanKind('GYM')}>Gói Gym</button>
            <button type="button" aria-pressed={planKind === 'PT'} onClick={() => setPlanKind('PT')}>Gói PT</button>
          </div>
        </div>
        <div className="home-split-body">
          <ul className="home-plan-list">
            {shownPlans.map(plan => <li key={plan.id}>
              <div>
                <p className="home-plan-name">{plan.name} <span>· {plan.durationDays} ngày{plan.kind === 'PT' ? ` · ${plan.sessionsQuota} buổi PT` : ''}</span></p>
                <p className="home-plan-benefits">{plan.benefits}</p>
              </div>
              <p className="home-plan-price num">{formatVnd(plan.price)}</p>
              <Link to="/services">Đăng ký</Link>
            </li>)}
          </ul>
          {shownPlans.length === 0 && <p>Chưa có gói nào thuộc loại này.</p>}
          <Link className="home-more" to="/services">Xem tất cả gói dịch vụ</Link>
        </div>
      </div>
    </section>}

    {/* 4. Lịch lớp tuần này: 5 cột ngày, cột hôm nay nền đậm hơn; không có sức chứa / số chỗ. */}
    <section className="home-section" aria-labelledby="home-classes-title">
      <div className="home-inner">
        <div className="home-section-head">
          <div>
            <h2 id="home-classes-title">Lịch lớp tuần này</h2>
            <p>Lớp nhóm miễn phí cho hội viên, không cần đặt chỗ trước.</p>
          </div>
          {subjectLabels.length > 0 && <div className="view-switch" role="group" aria-label="Lọc theo môn">
            <button type="button" aria-pressed={subject === ''} onClick={() => setSubject('')}>Tất cả</button>
            {subjectLabels.map(label => <button key={label} type="button" aria-pressed={subject === label} onClick={() => setSubject(label)}>{label}</button>)}
          </div>}
        </div>
        <div className="home-week-scroll">
          <div className="home-week">
            {days.map((day, index) => {
              const daySessions = shownSessions.filter(session => vietnamDate(new Date(session.startAt)) === day);
              return <div key={day} className={day === today ? 'home-day today' : 'home-day'}>
                <p className="home-day-name">{dayLabel(day, index)}{day === today ? ' · hôm nay' : ''}</p>
                {daySessions.length === 0 && <p className="home-day-empty">Không có lớp</p>}
                {daySessions.map(session => <div key={session.id} className={session.ended ? 'home-class ended' : 'home-class'}>
                  <p className="num">{vietnamTime(session.startAt)} – {vietnamTime(session.endAt)}</p>
                  <p className="home-class-title">{session.title}</p>
                  <p>{session.trainerName ?? 'Chưa có tên PT'} · {session.location}</p>
                </div>)}
              </div>;
            })}
          </div>
        </div>
      </div>
    </section>

    {/* 5. Cửa hàng tại quầy: danh sách theo danh mục, không lưới ảnh. */}
    {categories.length > 0 && <section className="home-section home-tone" aria-labelledby="home-products-title">
      <div className="home-split">
        <div className="home-split-head">
          <h2 id="home-products-title">Cửa hàng tại quầy</h2>
          <p>Đặt trước trên web, thanh toán và nhận hàng tại quầy lễ tân.</p>
          <Link to="/shop" className="button-link">Vào cửa hàng</Link>
        </div>
        <div className="home-split-body home-shop">
          {categories.slice(0, CATEGORY_COUNT).map(category => <div key={category.name}>
            <h3>{category.name}</h3>
            <ul className="home-product-list">
              {category.items.slice(0, PRODUCTS_PER_CATEGORY).map(product => <li key={product.id}>
                <Link to={`/shop/${product.id}`}>{product.name}</Link>
                <span className={product.availability === 'IN_STOCK' ? 'status status-good' : 'status'}>{AVAILABILITY_TEXT[product.availability]}</span>
                <span className="home-product-price num">{formatVnd(product.price)}</span>
              </li>)}
            </ul>
          </div>)}
        </div>
      </div>
    </section>}

    {/* 6. Dải mời tạo tài khoản; đã đăng nhập thì ẩn. */}
    {!user && <section className="home-inner home-cta-wrap">
      <div className="home-cta">
        <img src="/images/gym-hero.jpg" alt="Giá tạ đơn trong khu tập tự do" width="1408" height="768" loading="lazy" />
        <div className="home-cta-text">
          <h2>Tạo tài khoản hội viên</h2>
          <p>Đăng ký gói tập, đặt lịch với PT và đặt mua sản phẩm ngay trên web.</p>
        </div>
        <Link to="/register" className="button-link">Đăng ký tài khoản</Link>
      </div>
    </section>}
  </div>;
}
