"use client";

import { Menu, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ScrollProgress } from "@/components/motion/ScrollProgress";
import { ButtonLink } from "@/components/ui/Button";
import { Logo } from "@/components/ui/Logo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { siteConfig } from "@/data/site-config";
import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";

export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const pathname = usePathname() ?? "/";
  const isHome = pathname === "/";

  const resolveHref = (href: string) => {
    if (href.startsWith("#") && !isHome) return `/${href}`;
    return href;
  };

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-50 border-b transition-[background-color,border-color] duration-300 ease-out",
        scrolled || open
          ? "border-line bg-canvas/75 backdrop-blur-xl backdrop-saturate-150"
          : "border-transparent bg-transparent",
      )}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3.5 focus:py-2 focus:text-sm focus:font-semibold focus:text-canvas"
      >
        Bỏ qua điều hướng
      </a>
      <nav aria-label="Điều hướng chính" className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-5 md:px-8">
        <Link href={isHome ? "#main" : "/"} aria-label={`${siteConfig.name} - Về trang chủ`} className="shrink-0 rounded-lg">
          <Logo />
        </Link>

        <ul className="hidden items-center gap-1 lg:flex">
          {siteConfig.nav.map((item) => {
            const active = item.href === pathname;
            return (
              <li key={item.href}>
                <Link
                  href={resolveHref(item.href)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-medium transition-colors duration-200",
                    active ? "bg-accent-muted text-accent" : "text-fg-2 hover:text-fg",
                  )}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle className="hidden sm:inline-flex" />
          <ButtonLink
            href={siteConfig.profileCta.href}
            variant="secondary"
            size="sm"
            aria-current={pathname === siteConfig.profileCta.href ? "page" : undefined}
            className={cn(
              "hidden sm:inline-flex",
              pathname === siteConfig.profileCta.href && "border-line-accent bg-accent-muted text-accent",
            )}
          >
            {siteConfig.profileCta.label}
          </ButtonLink>
          <ButtonLink href={resolveHref(siteConfig.cta.href)} size="sm" className="hidden sm:inline-flex">
            {siteConfig.cta.label}
          </ButtonLink>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={open ? "mobile-menu" : undefined}
            aria-label={open ? "Đóng menu" : "Mở menu"}
            className="inline-flex size-10 items-center justify-center rounded-xl border border-line-strong bg-elevated text-fg hover:border-line-accent transition-colors lg:hidden"
          >
            {open ? <X size={18} strokeWidth={1.5} /> : <Menu size={18} strokeWidth={1.5} />}
          </button>
        </div>
      </nav>

      <AnimatePresence>
        {open && (
          <m.div
            id="mobile-menu"
            data-lenis-prevent
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.25, ease: easeOutExpo }}
            className="border-t border-line bg-canvas/95 px-5 pb-6 pt-2 backdrop-blur-xl lg:hidden"
          >
            <ul className="flex flex-col">
              {siteConfig.nav.map((item) => {
                const active = item.href === pathname;
                return (
                  <li key={item.href} className="border-b border-line">
                    <Link
                      href={resolveHref(item.href)}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={cn(
                        "block py-3.5 text-[15px] font-medium",
                        active ? "text-accent" : "text-fg-2 hover:text-fg",
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="mt-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-fg-2">Giao diện</span>
                <ThemeToggle />
              </div>
              <ButtonLink
                href={siteConfig.profileCta.href}
                variant="secondary"
                aria-current={pathname === siteConfig.profileCta.href ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={cn(
                  "w-full",
                  pathname === siteConfig.profileCta.href && "border-line-accent bg-accent-muted text-accent",
                )}
              >
                {siteConfig.profileCta.label}
              </ButtonLink>
              <ButtonLink href={resolveHref(siteConfig.cta.href)} onClick={() => setOpen(false)} className="w-full">
                {siteConfig.cta.label}
              </ButtonLink>
            </div>
          </m.div>
        )}
      </AnimatePresence>
      <ScrollProgress />
    </header>
  );
}
