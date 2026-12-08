"use client";

import { animate, m, useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { easeOutExpo } from "@/lib/theme";

const PILLARS = [
  { label: "60% Chia sẻ kiến thức", pct: 60, color: "#e9be57" },
  { label: "25% Bán hàng & Ưu đãi", pct: 25, color: "#34d399" },
  { label: "15% Tương tác & Kể chuyện", pct: 15, color: "#60a5fa" },
] as const;

function useCountUp(target: number, active: boolean, duration = 0.9, delay = 0) {
  const [value, setValue] = useState(0);

  useEffect(() => {
    if (!active) {
      setValue(0);
      return;
    }
    const controls = animate(0, target, {
      duration,
      delay,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setValue(Math.round(latest)),
    });
    return () => controls.stop();
  }, [active, target, duration, delay]);

  return value;
}

export function PillarDonutChart() {
  const containerRef = useRef<HTMLDivElement>(null);
  const inView = useInView(containerRef, { once: false, amount: 0.35 });
  const totalPct = useCountUp(100, inView, 1.05);

  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let accumulated = 0;

  return (
    <div ref={containerRef} className="flex flex-col items-center gap-5 sm:flex-row sm:justify-center sm:gap-7">
      <div className="relative size-36 shrink-0">
        <svg
          viewBox="0 0 140 140"
          className="size-full -rotate-90"
          role="img"
          aria-label="Biểu đồ cấu trúc nội dung 60/25/15"
        >
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="22"
            className="text-white/[0.06]"
          />
          {PILLARS.map((item, idx) => {
            const dash = (item.pct / 100) * circumference;
            const offset = -(accumulated / 100) * circumference;
            accumulated += item.pct;
            return (
              <m.circle
                key={item.label}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={item.color}
                strokeWidth="22"
                strokeLinecap="butt"
                strokeDashoffset={offset}
                initial={{ strokeDasharray: `0 ${circumference}`, opacity: 0.4 }}
                animate={
                  inView
                    ? { strokeDasharray: `${dash} ${circumference}`, opacity: 1 }
                    : { strokeDasharray: `0 ${circumference}`, opacity: 0.4 }
                }
                transition={{ duration: 0.75, delay: idx * 0.16, ease: easeOutExpo }}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-[10px] uppercase tracking-wider text-fg-3">Tổng</span>
          <span className="font-mono text-base font-bold text-fg">{totalPct}%</span>
        </div>
      </div>

      <ul className="flex flex-col gap-2.5 text-xs sm:text-sm">
        {PILLARS.map((item, idx) => (
          <m.li
            key={item.label}
            initial={{ opacity: 0, x: 12 }}
            animate={inView ? { opacity: 1, x: 0 } : { opacity: 0, x: 12 }}
            transition={{ duration: 0.45, delay: 0.15 + idx * 0.1, ease: easeOutExpo }}
            className="flex items-center gap-2.5 text-fg-2"
          >
            <span
              className="size-3 shrink-0 rounded-sm"
              style={{ backgroundColor: item.color }}
              aria-hidden
            />
            <span>{item.label}</span>
          </m.li>
        ))}
      </ul>
    </div>
  );
}

const TIME_BARS = [
  { label: "Chủ DN tự làm", value: 180, colorClass: "bg-rose-400/75", textClass: "text-rose-300" },
  { label: "Thuê ngoài rời rạc", value: 75, colorClass: "bg-zinc-400/60", textClass: "text-fg-2" },
  { label: "Phúc Khánh Digital", value: 5, colorClass: "bg-accent", textClass: "text-accent font-semibold" },
] as const;

function AnimatedBarItem({
  label,
  value,
  max,
  colorClass,
  textClass,
  inView,
  delay,
}: {
  label: string;
  value: number;
  max: number;
  colorClass: string;
  textClass: string;
  inView: boolean;
  delay: number;
}) {
  const count = useCountUp(value, inView, 0.85, delay);
  const heightPct = Math.max(5, Math.round((value / max) * 100));

  return (
    <div className="flex h-full flex-1 flex-col items-center justify-end gap-2">
      <span className={`font-mono text-xs tabular-nums ${textClass}`}>{count}p</span>
      <div className="flex w-full max-w-[52px] flex-1 items-end justify-center">
        <div className="flex h-full w-full items-end" aria-label={`${label}: ${value} phút/tuần`}>
          <m.div
            className={`w-full origin-bottom rounded-t-lg ${colorClass}`}
            style={{ height: `${heightPct}%` }}
            initial={{ scaleY: 0, opacity: 0.5 }}
            animate={inView ? { scaleY: 1, opacity: 1 } : { scaleY: 0, opacity: 0.5 }}
            transition={{ duration: 0.8, delay, ease: easeOutExpo }}
          />
        </div>
      </div>
    </div>
  );
}

export function BenefitBarChart() {
  const containerRef = useRef<HTMLDivElement>(null);
  const inView = useInView(containerRef, { once: false, amount: 0.35 });
  const max = 180;

  return (
    <div
      ref={containerRef}
      className="flex flex-col gap-4"
      role="img"
      aria-label="Biểu đồ thời gian chủ doanh nghiệp dành cho Fanpage mỗi tuần"
    >
      <div className="flex h-44 items-end justify-around gap-4 border-b border-line px-2 pt-6 pb-2">
        {TIME_BARS.map((bar, idx) => (
          <AnimatedBarItem
            key={bar.label}
            label={bar.label}
            value={bar.value}
            max={max}
            colorClass={bar.colorClass}
            textClass={bar.textClass}
            inView={inView}
            delay={idx * 0.14}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 text-center text-[11px] leading-tight text-fg-2">
        {TIME_BARS.map((bar) => (
          <span key={bar.label}>{bar.label}</span>
        ))}
      </div>
    </div>
  );
}
