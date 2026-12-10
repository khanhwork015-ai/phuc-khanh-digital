"use client";

import { Check, ChevronLeft, ChevronRight, Mail, MapPin, Phone, Clock, Globe } from "lucide-react";
import { m } from "motion/react";
import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { LogoFull } from "@/components/ui/Logo";
import { contactConfig } from "@/data/site-config";
import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";

const PillarDonutChart = dynamic(
  () => import("./ProfileCharts").then((mod) => mod.PillarDonutChart),
  { ssr: false, loading: () => <div className="h-36 animate-pulse rounded-xl bg-white/[0.03]" /> },
);

const BenefitBarChart = dynamic(
  () => import("./ProfileCharts").then((mod) => mod.BenefitBarChart),
  { ssr: false, loading: () => <div className="h-44 animate-pulse rounded-xl bg-white/[0.03]" /> },
);

const SLIDE_META = [
  { id: "slide-1", num: "01", title: "Tổng quan thương hiệu" },
  { id: "slide-2", num: "02", title: "Vấn đề thị trường" },
  { id: "slide-3", num: "03", title: "Phạm vi dịch vụ" },
  { id: "slide-4", num: "04", title: "Quy trình 5 bước" },
  { id: "slide-5", num: "05", title: "Cổng duyệt & Kiểm soát chất lượng" },
  { id: "slide-6", num: "06", title: "Tác dụng & Lợi ích thực tế" },
  { id: "slide-7", num: "07", title: "Phạm vi vận hành & Ưu đãi" },
  { id: "slide-8", num: "08", title: "Sản phẩm mẫu thực tế" },
  { id: "slide-9", num: "09", title: "Thông tin liên hệ" },
] as const;

const TOTAL_SLIDES = SLIDE_META.length;

const DeckContext = createContext<{ active: number }>({ active: 0 });

function SlideShell({
  id,
  eyebrow,
  footerLeft = "phuckhanh.digital",
  footerRight,
  children,
}: {
  id: string;
  eyebrow: string;
  footerLeft?: string;
  footerRight: string;
  children: React.ReactNode;
}) {
  const { active } = useContext(DeckContext);
  const index = SLIDE_META.findIndex((s) => s.id === id);
  const offset = index - active;
  const isActive = offset === 0;

  return (
    <m.section
      id={id}
      aria-label={footerRight}
      aria-hidden={!isActive}
      initial={false}
      animate={{ x: `${offset * 100}%`, opacity: isActive ? 1 : 0.35 }}
      transition={{ duration: 0.7, ease: easeOutExpo }}
      className={cn(
        "absolute inset-0 flex h-full w-full flex-col justify-between overflow-x-hidden overflow-y-auto border-b border-line px-4 pt-20 pb-24 sm:px-8 sm:pt-24 sm:pb-24 lg:px-12",
        !isActive && "pointer-events-none",
      )}
    >
      <div aria-hidden className="hairline-grid pointer-events-none absolute inset-0 opacity-45" />

      <m.div
        initial={{ opacity: 0, y: 40, scale: 0.985 }}
        animate={isActive ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 40, scale: 0.985 }}
        transition={{ duration: 0.65, ease: easeOutExpo, delay: isActive ? 0.2 : 0 }}
        className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-6 py-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-fg-3">
            Phúc Khánh Digital · Profile
          </span>
          <span className="inline-flex items-center rounded-full border border-line-accent bg-accent-muted px-3 py-1 font-mono text-[11px] uppercase tracking-[0.12em] text-accent">
            {eyebrow}
          </span>
        </div>

        {children}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 font-mono text-[11px] text-fg-3">
          <span>{footerLeft}</span>
          <span>{footerRight}</span>
        </div>
      </m.div>
    </m.section>
  );
}

function CheckList({ items, className }: { items: readonly React.ReactNode[]; className?: string }) {
  return (
    <ul className={cn("flex flex-col gap-2 text-sm leading-relaxed text-fg-2", className)}>
      {items.map((item, idx) => (
        <li key={idx} className="flex items-start gap-2.5">
          <Check size={16} strokeWidth={2.2} className="mt-1 shrink-0 text-accent" aria-hidden />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function FadeUpItem({
  delay = 0,
  className,
  children,
}: {
  delay?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <m.div
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: false, amount: 0.12 }}
      transition={{ duration: 0.5, delay, ease: easeOutExpo }}
      className={className}
    >
      {children}
    </m.div>
  );
}

export function ProfileDeck() {
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  // One wheel/trackpad gesture (events closer than 200 ms apart) moves at most one slide.
  const wheelGesture = useRef({ ts: 0, consumed: false });

  const goToSlide = useCallback((index: number) => {
    setActiveIndex(Math.max(0, Math.min(TOTAL_SLIDES - 1, index)));
  }, []);

  // True when the current slide still has content to scroll in that direction.
  const canScrollWithin = useCallback(
    (dir: 1 | -1) => {
      const el = document.getElementById(SLIDE_META[activeIndex]?.id ?? "");
      if (!el) return false;
      if (dir > 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 2;
      return el.scrollTop > 2;
    },
    [activeIndex],
  );

  const onWheel = (e: React.WheelEvent) => {
    const now = performance.now();
    if (now - wheelGesture.current.ts > 200) wheelGesture.current.consumed = false;
    wheelGesture.current.ts = now;
    if (wheelGesture.current.consumed || Math.abs(e.deltaY) < 4) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    if (canScrollWithin(dir)) return; // let the slide scroll normally first
    wheelGesture.current.consumed = true;
    goToSlide(activeIndex + dir);
  };

  // Keyboard: left/right (and up/down, page keys) move one slide at a time.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown") {
        e.preventDefault();
        goToSlide(activeIndex + 1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") {
        e.preventDefault();
        goToSlide(activeIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, goToSlide]);

  return (
    <DeckContext.Provider value={{ active: activeIndex }}>
    <div
      className="relative h-[100dvh] w-full overflow-hidden"
      onTouchStart={(e) => {
        const t = e.touches[0];
        touchStart.current = t ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchEnd={(e) => {
        const start = touchStart.current;
        const t = e.changedTouches[0];
        touchStart.current = null;
        if (!start || !t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          goToSlide(activeIndex + (dx < 0 ? 1 : -1));
        } else if (Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx) * 1.5) {
          const dir = dy < 0 ? 1 : -1;
          if (!canScrollWithin(dir)) goToSlide(activeIndex + dir);
        }
      }}
      onWheel={onWheel}
    >
      {/* SLIDE 1: TỔNG QUAN THƯƠNG HIỆU */}
      <SlideShell
        id="slide-1"
        eyebrow="Hồ sơ năng lực đối tác · 2026"
        footerLeft="phuckhanh.digital · Cà Mau, Việt Nam"
        footerRight="01 / 09 · Tổng quan thương hiệu"
      >
        <div className="grid items-center gap-8 lg:grid-cols-[1.25fr_0.75fr]">
          <div className="flex flex-col gap-5">
            <span className="inline-flex w-fit items-center rounded-full border border-line-strong bg-white/[0.03] px-3.5 py-1.5 text-xs font-medium text-fg-2">
              Quản lý Fanpage &amp; chạy quảng cáo Facebook trọn gói cho cửa hàng, doanh nghiệp nhỏ
            </span>
            <h1 className="text-3xl font-extrabold leading-[1.15] tracking-tight text-fg sm:text-4xl lg:text-5xl">
              Bạn lo kinh doanh, <span className="text-accent">Fanpage để chúng tôi lo</span>.
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-fg-2 sm:text-[17px]">
              Phúc Khánh Digital quản lý toàn bộ Fanpage Facebook cho cửa hàng và doanh nghiệp nhỏ: viết bài, thiết kế ảnh, quay chụp,
              đăng đúng giờ và chạy quảng cáo. Bài nào cũng gửi bạn xem trước, bạn bấm Duyệt rồi mới đăng.
            </p>

            <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
              {[
                { val: "15–20 bài", lbl: "Bài đăng được làm và đăng mỗi tháng" },
                { val: "3–5 phút", lbl: "Thời gian bạn duyệt bài mỗi tuần" },
                { val: "4 lớp", lbl: "Lần kiểm tra chất lượng trước khi gửi bạn" },
              ].map((kpi, idx) => (
                <FadeUpItem key={kpi.val} delay={0.08 + idx * 0.08} className="rounded-2xl border border-line bg-surface/90 p-4 transition-colors hover:border-line-strong">
                  <div className="text-xl font-extrabold text-accent sm:text-2xl">{kpi.val}</div>
                  <div className="mt-1 text-xs leading-snug text-fg-2">{kpi.lbl}</div>
                </FadeUpItem>
              ))}
            </div>
          </div>

          <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-line-accent bg-surface/90 p-7 text-center shadow-lg">
            <LogoFull className="w-44 sm:w-52" />
            <div className="text-lg font-bold text-ivory">Giữ chữ tín từ việc nhỏ</div>
            <p className="text-sm leading-relaxed text-fg-2">
              Làm việc nghiêm túc, đúng hẹn, riêng cho từng thương hiệu.
            </p>
            <ButtonLink href="/#dang-ky-tu-van" size="sm" className="mt-1 w-full sm:w-auto">
              Nhận tư vấn miễn phí
            </ButtonLink>
          </div>
        </div>
      </SlideShell>

      {/* SLIDE 2: BỐI CẢNH & NỖI ĐAU DOANH NGHIỆP */}
      <SlideShell
        id="slide-2"
        eyebrow="01 · Bối cảnh & Nỗi đau doanh nghiệp"
        footerRight="02 / 09 · Vấn đề thị trường"
      >
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">
            Vì sao nhiều Fanpage đăng rồi mà vẫn <span className="text-accent">không có khách</span>?
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-fg-2 sm:text-base">
            Ba chuyện chủ cửa hàng hay gặp, khiến tốn thời gian, mất khách và giảm uy tín.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {[
            {
              tag: "Tự làm thì không đều",
              title: "Đăng vài bài rồi bỏ 4 tuần",
              desc: "Bạn bận bán hàng nên không kịp nghĩ nội dung hay chụp ảnh. Trang vắng dần, khách cũ quên bạn, khách mới không biết bạn.",
              points: ["Ít người xem và tương tác", "Không có kế hoạch đăng bài dài hạn"],
            },
            {
              tag: "Thuê người ngoài",
              title: "Sai giá, sai cách xưng hô",
              desc: "Người viết không biết bảng giá, sản phẩm hay những từ nên tránh. Bài nghe xa lạ, thậm chí ký hợp đồng xong bạn vẫn phải tự viết nháp gửi qua.",
              points: ["Người viết không hiểu thương hiệu", "Mất thời gian nhắn qua nhắn lại"],
            },
            {
              tag: "Viết hàng loạt, rập khuôn",
              title: "Đọc là thấy làm cho có",
              desc: "Bài nào cũng giống bài nào; ảnh nhìn giả, người hoặc vật bị méo, sai dấu tiếng Việt hoặc logo bị biến dạng.",
              points: ["Giảm uy tín với khách hàng", "Dễ lỗi định dạng khi đăng"],
            },
          ].map((item, idx) => (
            <FadeUpItem key={item.title} delay={idx * 0.08} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface/90 p-5 transition-colors hover:border-line-strong">
              <span className="inline-flex w-fit rounded-full border border-rose-400/30 bg-rose-400/10 px-3 py-1 text-xs font-medium text-rose-300">
                {item.tag}
              </span>
              <h3 className="text-base font-bold text-fg">{item.title}</h3>
              <p className="text-sm leading-relaxed text-fg-2">{item.desc}</p>
              <CheckList items={item.points} className="mt-auto border-t border-line pt-3" />
            </FadeUpItem>
          ))}
        </div>

        <div className="rounded-2xl border border-line-accent bg-accent-muted/40 px-5 py-4 text-sm leading-relaxed text-fg-2">
          <strong className="text-ivory">Giải pháp của Phúc Khánh Digital:</strong>{" "}
          Không chỉ &ldquo;viết thuê vài bài&rdquo;, chúng tôi lo{" "}
          <strong className="text-accent">toàn bộ Fanpage của bạn từ đầu đến cuối</strong>. Bạn chỉ cần xem và duyệt bài.
        </div>
      </SlideShell>

      {/* SLIDE 3: PHÚC KHÁNH DIGITAL LÀM VỀ CÁI GÌ */}
      <SlideShell
        id="slide-3"
        eyebrow="02 · Phúc Khánh Digital làm về cái gì?"
        footerRight="03 / 09 · Phạm vi dịch vụ"
      >
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">
            Chúng tôi lo Fanpage &amp; quảng cáo Facebook <span className="text-accent">trọn gói</span> cho bạn
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-fg-2 sm:text-base">
            Bạn chỉ làm việc với một đầu mối. Chúng tôi lo từ viết bài, làm ảnh, đăng bài đến chạy quảng cáo cho 01 Fanpage của bạn.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              num: "01 / HỒ SƠ THƯƠNG HIỆU",
              title: "Tìm hiểu và lập hồ sơ thương hiệu",
              desc: "Ghi lại giọng văn, cách xưng hô với khách, bảng giá thật, những từ nên tránh và file logo gốc của bạn (gọi là Brand Kit).",
            },
            {
              num: "02 / CONTENT & DESIGN",
              title: "Sản xuất 15–20 bài đăng/tháng",
              desc: "Viết caption tự nhiên (biên tập 2 lượt) kết hợp thiết kế hình ảnh đời thực, gắn logo gốc đúng vùng an toàn.",
            },
            {
              num: "03 / MEDIA PRODUCTION",
              title: "Quay dựng Video & Chụp ảnh",
              desc: "Trực tiếp quay dựng video ngắn (Reels) và chụp ảnh sản phẩm, dịch vụ, không gian, hoạt động thật của doanh nghiệp.",
            },
            {
              num: "04 / PAGE MANAGEMENT",
              title: "Quản trị & Đăng bài đúng giờ",
              desc: "Lên lịch bài viết cả tháng, tự động đăng đúng khung giờ vàng, cập nhật thông tin trang và theo dõi vận hành.",
            },
            {
              num: "05 / FACEBOOK ADS",
              title: "Triển khai quảng cáo Facebook",
              desc: "Thiết lập, theo dõi và điều chỉnh chiến dịch quảng cáo bám sát mục tiêu kinh doanh và ngân sách đã thống nhất.",
            },
            {
              num: "06 / REPORTING",
              title: "Báo cáo số liệu thật",
              desc: "Tổng hợp kết quả nội dung & quảng cáo trực tiếp từ Fanpage vào sáng Chủ nhật / cuối tháng để cùng tối ưu.",
              accent: true,
            },
          ].map((svc, idx) => (
            <FadeUpItem
              key={svc.num}
              delay={idx * 0.06}
              className={cn(
                "flex flex-col gap-2 rounded-2xl border p-5 transition-colors hover:border-line-strong",
                svc.accent ? "border-line-accent bg-accent-muted/25" : "border-line bg-surface/90",
              )}
            >
              <span className="font-mono text-[11px] font-semibold tracking-wider text-accent">{svc.num}</span>
              <h3 className="text-base font-bold text-fg">{svc.title}</h3>
              <p className="text-sm leading-relaxed text-fg-2">{svc.desc}</p>
            </FadeUpItem>
          ))}
        </div>
      </SlideShell>

      {/* SLIDE 4: QUY TRÌNH 5 BƯỚC + BIỂU ĐỒ */}
      <SlideShell
        id="slide-4"
        eyebrow="03 · Làm như thế nào?"
        footerRight="04 / 09 · Quy trình 5 bước"
      >
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">
            Làm việc qua <span className="text-accent">5 bước đơn giản</span>
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-fg-2 sm:text-base">
            Từ lúc đồng ý hợp tác đến bài đầu tiên chỉ mất <strong className="text-fg">3–5 ngày làm việc</strong>. Mỗi thương hiệu có hồ sơ và lịch đăng riêng.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { num: "BƯỚC 01", title: "Tìm hiểu cửa hàng", desc: "Trao đổi 20–30 phút về sản phẩm, bảng giá, cách xưng hô với khách, từ nên tránh và logo gốc." },
            { num: "BƯỚC 02", title: "Lên lịch cả tháng", desc: "Chốt lịch đăng cả tháng trước khi viết; xen kẽ ảnh và video ngắn để trang luôn sinh động." },
            { num: "BƯỚC 03", title: "Viết và chỉnh 2 lần", desc: "Lần 1 viết đủ thông tin. Lần 2 chỉnh cho tự nhiên, dễ đọc trên điện thoại." },
            { num: "BƯỚC 04", title: "Bạn duyệt bài", desc: "Chúng tôi kiểm tra 4 lần rồi gửi link xem bài lúc 19:00. Bạn duyệt chỉ mất 3–5 phút." },
            { num: "BƯỚC 05", title: "Đăng & báo cáo", desc: "Bài được đăng đúng giờ hẹn. Mỗi tuần bạn nhận số liệu thật để chọn giờ đăng tốt hơn.", accent: true },
          ].map((step, idx) => (
            <FadeUpItem
              key={step.num}
              delay={idx * 0.07}
              className={cn(
                "flex flex-col gap-1.5 rounded-2xl border p-4 transition-colors hover:border-line-strong",
                step.accent ? "border-line-accent bg-accent-muted/25" : "border-line bg-surface/90",
              )}
            >
              <span className="font-mono text-[11px] font-semibold text-accent">{step.num}</span>
              <h3 className="text-sm font-bold text-fg">{step.title}</h3>
              <p className="text-xs leading-relaxed text-fg-2">{step.desc}</p>
            </FadeUpItem>
          ))}
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_1.25fr]">
          <div className="flex flex-col justify-between gap-4 rounded-2xl border border-line bg-surface/90 p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg">Cách chia nội dung 60 / 25 / 15</h3>
              <span className="font-mono text-[11px] text-accent">MỖI THÁNG</span>
            </div>
            <PillarDonutChart />
          </div>

          <div className="flex flex-col justify-center gap-3 rounded-2xl border border-line bg-surface/90 p-5">
            <h3 className="text-base font-bold text-ivory">Vì sao chia nội dung 60 / 25 / 15 lại hiệu quả?</h3>
            <CheckList
              items={[
                <>
                  <strong className="text-fg">60% Chia sẻ mẹo hữu ích:</strong> Giải đáp thắc mắc của khách, để khách tin bạn là người am hiểu và thường xuyên ghé xem trang.
                </>,
                <>
                  <strong className="text-fg">25% Bài bán hàng &amp; ưu đãi:</strong> Giới thiệu sản phẩm để khách nhắn tin hỏi mua, đúng giá và đúng chương trình thật.
                </>,
                <>
                  <strong className="text-fg">15% Trò chuyện &amp; kể chuyện cửa hàng:</strong> Cho khách thấy con người và hậu trường thật, tạo thiện cảm.
                </>,
              ]}
            />
          </div>
        </div>
      </SlideShell>

      {/* SLIDE 5: CỔNG DUYỆT & 4 CHỐT CHẶN */}
      <SlideShell
        id="slide-5"
        eyebrow="04 · Cách duyệt bài & 4 lần kiểm tra chất lượng"
        footerRight="05 / 09 · Duyệt bài & Kiểm tra chất lượng"
      >
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="flex flex-col justify-between gap-5 rounded-2xl border border-line-accent bg-surface/90 p-6">
            <div className="flex flex-col gap-3">
              <span className="inline-flex w-fit rounded-full border border-line-accent bg-accent-muted px-3 py-1 text-xs font-medium text-accent">
                Trang duyệt bài riêng cho từng thương hiệu
              </span>
              <h2 className="text-2xl font-bold text-fg">Duyệt bài chỉ bằng một lần bấm, bảo mật bằng mã PIN</h2>
              <p className="text-sm leading-relaxed text-fg-2">
                Mỗi khách hàng có một đường link duyệt bài riêng, mở thẳng trên điện thoại mà không cần cài ứng dụng.
              </p>
              <CheckList
                className="mt-2"
                items={[
                  <>
                    <strong className="text-fg">Xem trước như bài thật:</strong> Hiện đúng như trên Facebook (nội dung, ảnh, logo, giờ đăng).
                  </>,
                  <>
                    <strong className="text-fg">Thao tác đơn giản:</strong> Bấm <em>Duyệt</em>, <em>Yêu cầu chỉnh sửa</em> hoặc <em>Sửa trực tiếp</em> ngay trên bài.
                  </>,
                  <>
                    <strong className="text-fg">Lịch đăng dễ nhìn:</strong> Kéo-thả để đổi ngày đăng và gửi <em>Yêu cầu nội dung mới</em> khi có tin gấp.
                  </>,
                  <>
                    <strong className="text-fg">Dữ liệu riêng tư:</strong> Mã PIN 4 số riêng, không dùng chung dữ liệu với thương hiệu khác.
                  </>,
                ]}
              />
            </div>

            <div className="rounded-xl border border-line bg-canvas/70 px-4 py-3 font-mono text-xs leading-relaxed text-ivory">
              Các bước của một bài: Nháp → Chờ duyệt → Chờ bạn duyệt (19:00) → Đã duyệt → Đã đăng đúng giờ
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <h3 className="text-base font-bold text-fg sm:text-lg">4 lần kiểm tra trước khi bài tới tay bạn</h3>
            {[
              {
                num: "LẦN 01 · CHÍNH TẢ & DẤU",
                title: "Đúng chính tả, đúng dấu tiếng Việt",
                desc: "Kiểm tra từng dấu trên cả ảnh và nội dung bài ngay trên điện thoại thật, không sai dấu, không ký tự lạ.",
              },
              {
                num: "LẦN 02 · HÌNH ẢNH",
                title: "Ảnh sạch, không lỗi, không dính logo lạ",
                desc: "Loại bỏ ảnh bị lỗi như bàn tay méo, khuôn mặt thiếu tự nhiên hoặc dính logo của nơi khác.",
              },
              {
                num: "LẦN 03 · LOGO",
                title: "Logo của bạn đặt đúng chỗ",
                desc: "Dùng file logo gốc của bạn, đặt cách lề hợp lý, dễ nhìn trên nền ảnh và không bị cắt khi lên Facebook.",
              },
              {
                num: "LẦN 04 · THÔNG TIN",
                title: "Thông tin đúng sự thật",
                desc: "Không tự bịa giá, địa chỉ hay khuyến mãi; thiếu thông tin thì hỏi lại bạn. Văn bản cũng được làm gọn trước khi đăng.",
              },
            ].map((guard) => (
              <div key={guard.num} className="rounded-2xl border border-line bg-surface/90 p-4">
                <div className="font-mono text-[11px] font-semibold text-accent">{guard.num}</div>
                <h4 className="mt-1 text-sm font-bold text-fg">{guard.title}</h4>
                <p className="mt-1 text-xs leading-relaxed text-fg-2">{guard.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </SlideShell>

      {/* SLIDE 6: TÁC DỤNG & LỢI ÍCH */}
      <SlideShell
        id="slide-6"
        eyebrow="05 · Bạn nhận lại được gì"
        footerRight="06 / 09 · Lợi ích thực tế"
      >
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">
            Bạn nhận lại <span className="text-accent">những gì</span> khi hợp tác với chúng tôi?
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-fg-2 sm:text-base">
            Không chỉ có bài đăng đều đặn, bạn còn lấy lại thời gian cho việc kinh doanh và vẫn nắm quyền quyết định về hình ảnh lẫn ngân sách.
          </p>
        </div>

        <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              {
                tag: "Tiết kiệm thời gian",
                title: "Chỉ 3–5 phút/tuần",
                desc: "Không còn phải tự nghĩ ý tưởng hay viết nháp. Bạn chỉ mở link xem bài lúc 19:00 và bấm Duyệt.",
              },
              {
                tag: "Đúng chất thương hiệu",
                title: "Giữ trọn chất riêng",
                desc: "Mọi bài viết, ảnh và video đều đúng giọng thương hiệu và đúng bảng giá thực tế của bạn.",
              },
              {
                tag: "An tâm & chủ động",
                title: "Giữ toàn quyền quản trị",
                desc: "Chúng tôi chỉ được cấp quyền lên lịch bài theo quy định của Facebook; bạn luôn giữ quyền quản trị cao nhất và duyệt ngân sách trước khi chạy quảng cáo.",
              },
              {
                tag: "Kết quả rõ ràng",
                title: "Số liệu thật",
                desc: "Báo cáo hằng tuần, hằng tháng lấy trực tiếp từ Fanpage của bạn, giúp chọn giờ đăng và cải thiện quảng cáo.",
              },
            ].map((card, idx) => (
              <FadeUpItem key={card.title} delay={idx * 0.07} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface/90 p-5 transition-colors hover:border-line-strong">
                <span className="inline-flex w-fit rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-300">
                  {card.tag}
                </span>
                <h3 className="text-base font-bold text-fg">{card.title}</h3>
                <p className="text-sm leading-relaxed text-fg-2">{card.desc}</p>
              </FadeUpItem>
            ))}
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-2xl border border-line bg-surface/90 p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-fg">Thời gian bạn dành cho Fanpage (phút mỗi tuần)</h3>
              <span className="font-mono text-[11px] text-accent">TIẾT KIỆM</span>
            </div>
            <BenefitBarChart />
            <p className="text-xs leading-relaxed text-fg-2">
              Giảm hơn <strong className="text-accent">90% thời gian</strong> tự lo nội dung, mà Fanpage vẫn có đều đặn 15–20 bài chất lượng mỗi tháng.
            </p>
          </div>
        </div>
      </SlideShell>

      {/* SLIDE 7: GÓI VẬN HÀNH */}
      <SlideShell
        id="slide-7"
        eyebrow="06 · Gói vận hành trọn gói"
        footerRight="07 / 09 · Phạm vi vận hành"
      >
        <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="flex flex-col justify-between gap-5 rounded-2xl border border-line-accent bg-surface/90 p-6">
            <div>
              <span className="inline-flex rounded-full border border-line-accent bg-accent-muted px-3 py-1 text-xs font-medium text-accent">
                Gói vận hành trọn gói · 01 Fanpage
              </span>
              <h2 className="mt-3 text-2xl font-bold text-accent sm:text-[26px]">
                Dịch vụ Quản trị Fanpage &amp; Quảng cáo Facebook
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ivory">
                15–20 bài đăng mỗi tháng · Hồ sơ thương hiệu riêng · Bạn duyệt rồi mới đăng · Quản lý Fanpage &amp; chạy quảng cáo Facebook · Báo cáo số liệu thật.
              </p>
            </div>

            <CheckList
              items={[
                "Lên kế hoạch nội dung và lịch đăng cả tháng",
                "Viết 15–20 bài + thiết kế ảnh gắn logo của bạn",
                "Quay video và chụp ảnh sản phẩm, không gian cửa hàng",
                "Quản lý Fanpage, đăng đúng giờ và chạy quảng cáo Facebook",
                "Báo cáo kết quả hằng tháng để cùng điều chỉnh",
              ]}
            />

            <div className="border-t border-line pt-3 text-xs leading-relaxed text-fg-2">
              Báo giá và ngân sách quảng cáo được tư vấn riêng theo quy mô và mục tiêu của bạn, thống nhất trước khi thực hiện.
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex flex-1 flex-col justify-center gap-2 rounded-2xl border border-line bg-surface/90 p-6">
              <span className="font-mono text-[11px] font-semibold text-accent">HỢP TÁC LÂU DÀI</span>
              <h3 className="text-lg font-bold text-fg">Cùng nhìn lại kết quả sau mỗi giai đoạn</h3>
              <p className="text-sm leading-relaxed text-fg-2">
                Trước khi bắt đầu, hai bên thống nhất mục tiêu và cách đo kết quả. Sau 3 tháng, cùng xem lại những gì đã làm và kết quả thật, rồi mới quyết định có làm tiếp hay không.
              </p>
            </div>
          </div>
        </div>
      </SlideShell>

      {/* SLIDE 8: SẢN PHẨM MẪU THỰC TẾ */}
      <SlideShell
        id="slide-8"
        eyebrow="07 · Bài viết & Hình ảnh mẫu thực tế"
        footerRight="08 / 09 · Sản phẩm mẫu thực tế"
      >
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">
            Cách làm nội dung cho <span className="text-accent">các thương hiệu</span>
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-fg-2 sm:text-base">
            Mỗi bài viết đều được biên tập tự nhiên theo đúng giọng thương hiệu, có quy tắc riêng về hình ảnh và logo cho từng thương hiệu.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {[
            {
              brand: "Hoa Sữa Coffee & Tea",
              meta: "F&B · Quán cà phê",
              metaClass: "text-emerald-400",
              voice: "Giọng thủ thỉ, ấm áp, gần gũi với khách quen",
              points: [
                "Mỗi ngày một bài, chuẩn bị trước cho cả tuần",
                "Mỗi bài có từ 3 ảnh trở lên",
                "Cập nhật xu hướng cà phê, đồ uống, không gian quán",
              ],
            },
            {
              brand: "KPD Projects",
              meta: "Kiến trúc & Xây dựng",
              metaClass: "text-amber-400",
              voice: "Giọng nhẹ nhàng, tinh tế, ưu tiên cảm giác an yên",
              points: [
                "Bài ngắn gọn, dễ đọc, không dùng từ kỹ thuật khô cứng",
                "Logo đặt ở khoảng trống tự nhiên trong ảnh",
                "Ảnh chọn đúng ngữ cảnh cảm xúc của bài",
              ],
            },
            {
              brand: "Phúc Khánh Studio",
              meta: "Creative Studio",
              metaClass: "text-accent",
              voice: "Kể chuyện thật, không viết theo kiểu bán hàng",
              points: [
                "Ảnh phong cách chibi đồng bộ với avatar của cả nhóm",
                "Kết hợp tin tức mới hữu ích và câu chuyện của nhóm",
                "Ít nhất một bài mỗi ngày gửi duyệt",
              ],
            },
          ].map((sample) => (
            <article key={sample.brand} className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface/90">
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                <h3 className="text-sm font-bold text-fg">{sample.brand}</h3>
                <span className={cn("font-mono text-[11px]", sample.metaClass)}>{sample.meta}</span>
              </div>
              <div className="flex flex-1 flex-col gap-4 bg-elevated/70 p-5">
                <p className="text-base font-semibold leading-snug text-fg">{sample.voice}</p>
                <ul className="flex flex-col gap-2.5">
                  {sample.points.map((point) => (
                    <li key={point} className="flex gap-2 text-sm leading-relaxed text-fg-2">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </SlideShell>

      {/* SLIDE 9: THƯƠNG HIỆU ĐỒNG HÀNH & KẾT NỐI */}
      <SlideShell
        id="slide-9"
        eyebrow="08 · Thương hiệu đồng hành & Kết nối"
        footerLeft="Cảm ơn bạn đã dành thời gian tìm hiểu"
        footerRight="09 / 09 · Thông tin liên hệ"
      >
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">
            Sẵn sàng đồng hành cùng <span className="text-accent">thương hiệu của bạn</span>
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-fg-2 sm:text-base">
            Một số thương hiệu đang hợp tác và làm việc cùng Phúc Khánh Digital.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { tag: "F&B", tagClass: "text-emerald-400", name: "Hoa Sữa Coffee & Tea", desc: "Quản lý Fanpage, viết nội dung và duyệt bài trực tuyến." },
            { tag: "TECH", tagClass: "text-sky-400", name: "SHIN AIOS", desc: "Tự động hóa bằng AI, xây dựng thương hiệu." },
            { tag: "ARCHITECTURE", tagClass: "text-amber-400", name: "KPD Projects", desc: "Thiết kế kiến trúc nội thất và xây dựng." },
            { tag: "STUDIO", tagClass: "text-amber-300", name: "Phúc Khánh Studio", desc: "Sản xuất hình ảnh, video sáng tạo." },
            { tag: "CORE", tagClass: "text-accent", name: "Phúc Khánh Digital", desc: "Quản lý Fanpage Facebook trọn gói cho cửa hàng, doanh nghiệp nhỏ.", accent: true },
          ].map((partner, idx) => (
            <FadeUpItem
              key={partner.name}
              delay={idx * 0.06}
              className={cn(
                "flex flex-col gap-1.5 rounded-2xl border p-4 transition-colors hover:border-line-strong",
                partner.accent ? "border-line-accent bg-accent-muted/25" : "border-line bg-surface/90",
              )}
            >
              <span className={cn("font-mono text-[11px] font-semibold", partner.tagClass)}>{partner.tag}</span>
              <h3 className="text-sm font-bold text-fg">{partner.name}</h3>
              <p className="text-xs leading-relaxed text-fg-2">{partner.desc}</p>
            </FadeUpItem>
          ))}
        </div>

        <div className="flex flex-col justify-between gap-6 rounded-2xl border border-line-accent bg-surface/90 p-6 lg:flex-row lg:items-center">
          <div className="flex flex-col gap-2">
            <span className="inline-flex w-fit rounded-full border border-line-accent bg-accent-muted px-3 py-1 text-xs font-medium text-accent">
              Liên hệ tư vấn hợp tác
            </span>
            <h3 className="text-xl font-bold text-ivory">Phúc Khánh Digital</h3>
            <p className="flex items-start gap-2 text-sm text-fg-2">
              <MapPin size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
              <span>177 Ngô Quyền, Phường An Xuyên, TP. Cà Mau</span>
            </p>
            <div className="pt-2">
              <ButtonLink href="/#dang-ky-tu-van" size="sm">
                Đăng ký tư vấn ngay
              </ButtonLink>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 sm:gap-x-8">
            <a href={contactConfig.phoneHref} className="group flex flex-col gap-0.5 rounded-xl p-1 transition-colors hover:bg-white/[0.03]">
              <span className="flex items-center gap-1.5 font-mono text-[11px] text-accent">
                <Phone size={12} aria-hidden /> HOTLINE / ZALO
              </span>
              <strong className="text-base text-fg group-hover:text-accent">{contactConfig.phoneDisplay}</strong>
            </a>
            <a href={`mailto:${contactConfig.email}`} className="group flex flex-col gap-0.5 rounded-xl p-1 transition-colors hover:bg-white/[0.03]">
              <span className="flex items-center gap-1.5 font-mono text-[11px] text-accent">
                <Mail size={12} aria-hidden /> EMAIL
              </span>
              <strong className="text-sm text-fg group-hover:text-accent sm:text-base">{contactConfig.email}</strong>
            </a>
            <a href="https://phuckhanh.digital" className="group flex flex-col gap-0.5 rounded-xl p-1 transition-colors hover:bg-white/[0.03]">
              <span className="flex items-center gap-1.5 font-mono text-[11px] text-accent">
                <Globe size={12} aria-hidden /> WEBSITE
              </span>
              <strong className="text-sm text-fg group-hover:text-accent sm:text-base">https://phuckhanh.digital</strong>
            </a>
            <div className="flex flex-col gap-0.5 p-1">
              <span className="flex items-center gap-1.5 font-mono text-[11px] text-accent">
                <Clock size={12} aria-hidden /> THỜI GIAN LÀM VIỆC
              </span>
              <strong className="text-sm text-fg sm:text-base">Hỗ trợ &amp; tư vấn hằng ngày</strong>
            </div>
          </div>
        </div>
      </SlideShell>

      {/* Right-side vertical slide dot rail (tablet/desktop) */}
      <nav
        aria-label="Điều hướng từng trang Profile"
        className="fixed right-4 top-1/2 z-30 hidden -translate-y-1/2 flex-col gap-2 rounded-full border border-line bg-surface/80 p-1.5 backdrop-blur-md md:flex"
      >
        {SLIDE_META.map((slide, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={slide.id}
              type="button"
              onClick={() => goToSlide(idx)}
              aria-label={`Trang ${slide.num}: ${slide.title}`}
              aria-current={isActive ? "step" : undefined}
              title={`${slide.num} · ${slide.title}`}
              className="group flex size-6 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span
                className={cn(
                  "block rounded-full transition-all duration-300",
                  isActive ? "h-4 w-2 bg-accent" : "size-2 bg-fg-3/50 group-hover:bg-fg-2",
                )}
              />
            </button>
          );
        })}
      </nav>

      {/* Bottom-left floating slide prev/next bar (away from FloatingContactBar on bottom-right) */}
      <div
        role="region"
        aria-label="Chuyển slide"
        className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-[max(0.75rem,env(safe-area-inset-left))] z-30 flex items-center gap-1 rounded-full border border-line-strong bg-surface/90 p-1 backdrop-blur-xl sm:bottom-[max(1.5rem,env(safe-area-inset-bottom))] sm:left-[max(1.5rem,env(safe-area-inset-left))]"
      >
        <button
          type="button"
          onClick={() => goToSlide(activeIndex - 1)}
          disabled={activeIndex === 0}
          aria-label="Trang trước"
          className="flex size-11 touch-manipulation items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-white/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronLeft size={18} strokeWidth={1.8} />
        </button>
        <span className="px-2 font-mono text-xs font-medium text-fg">
          <span className="text-accent">{SLIDE_META[activeIndex]?.num}</span> / 0{TOTAL_SLIDES}
        </span>
        <button
          type="button"
          onClick={() => goToSlide(activeIndex + 1)}
          disabled={activeIndex === TOTAL_SLIDES - 1}
          aria-label="Trang tiếp theo"
          className="flex size-11 touch-manipulation items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-white/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronRight size={18} strokeWidth={1.8} />
        </button>
      </div>
    </div>
    </DeckContext.Provider>
  );
}
