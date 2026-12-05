"use client";

import {
  BarChart3,
  BookOpen,
  ExternalLink,
  Globe,
  Inbox,
  History,
  KeyRound,
  Link2,
  LogOut,
  Menu,
  MessageSquarePlus,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/ui/Logo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import type { UserRole } from "@/db/types";
import { roleLabels } from "@/lib/permissions";
import { easeOutExpo } from "@/lib/theme";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/dashboard/overview", label: "Tổng quan", icon: BarChart3, exact: true, moderatorHidden: true },
  { href: "/dashboard/fanpages", label: "Fanpages", icon: Globe, exact: false },
  { href: "/dashboard/content-requests", label: "Yêu cầu nội dung", icon: MessageSquarePlus, exact: false },
  { href: "/dashboard/brand-kit", label: "Brand Kit", icon: BookOpen, exact: false, studioOnly: true },
  { href: "/dashboard/leads", label: "Lead", icon: Inbox, exact: false, moderatorHidden: true },
  { href: "/dashboard/customers", label: "Khách hàng", icon: Users, exact: false },
  { href: "/dashboard/accounts", label: "Tài khoản", icon: KeyRound, exact: false, adminOnly: true },
  { href: "/dashboard/history", label: "Lịch sử", icon: History, exact: false, adminOnly: true },
  { href: "/dashboard/ket-noi", label: "Kết nối", icon: Link2, exact: false, adminOnly: true },
];

const JAVIS_URL = "https://phuckhanhstudio.tail158e96.ts.net/";

export function DashboardShell({
  username,
  role,
  children,
  studioEnabled = false,
}: {
  username: string;
  role: UserRole;
  children: React.ReactNode;
  studioEnabled?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newRequestCount, setNewRequestCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function refreshRequestCount() {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/admin/content-requests?countOnly=1", { cache: "no-store", signal: controller.signal });
        const json = await res.json();
        if (res.ok && json.ok && !controller.signal.aborted) setNewRequestCount(json.counts.new);
      } catch { /* The requests screen provides retry and error details. */ }
    }
    void refreshRequestCount();
    const interval = window.setInterval(() => void refreshRequestCount(), 60000);
    const refresh = () => { void refreshRequestCount(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("content-requests-updated", refresh);
    return () => { controller.abort(); window.clearInterval(interval); window.removeEventListener("focus", refresh); window.removeEventListener("content-requests-updated", refresh); };
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  function renderSidebarContent(isMobile: boolean) {
    return (
      <>
        <div className="flex items-center justify-between px-2 py-2">
          <Link
            href="/"
            aria-label="Về trang chủ Landing Page"
            onClick={() => isMobile && setMobileMenuOpen(false)}
          >
            <Logo />
          </Link>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Đóng menu"
              className="inline-flex size-9 items-center justify-center rounded-xl border border-line text-fg-2 hover:text-fg"
            >
              <X size={18} />
            </button>
          )}
        </div>

        <div className="mt-6 flex-1 space-y-1 overflow-y-auto">
          {navItems.filter((item) => (!item.adminOnly || role === "ADMIN") && (!item.moderatorHidden || role !== "MODERATOR") && (!item.studioOnly || studioEnabled)).map((item) => {
            const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => isMobile && setMobileMenuOpen(false)}
                className={cn(
                  "relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors",
                  active ? "text-canvas" : "text-fg-2 hover:bg-elevated/70 hover:text-fg",
                )}
              >
                {active && (
                  <m.span
                    layoutId={isMobile ? undefined : "dashboard-nav-pill"}
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-accent"
                  />
                )}
                <Icon size={17} strokeWidth={1.7} className="relative z-10 shrink-0" />
                <span className="relative z-10">{item.label}</span>
                {item.href === "/dashboard/content-requests" && newRequestCount > 0 && <span aria-label={newRequestCount + " yêu cầu chưa tiếp nhận"} className={"relative z-10 ml-auto rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums " + (active ? "bg-canvas/15" : "bg-accent-muted text-accent")}>{newRequestCount > 99 ? "99+" : newRequestCount}</span>}
              </Link>
            );
          })}
        </div>

        <div className="space-y-2 border-t border-line pt-4">
          <ThemeToggle variant="full" />

          {role === "ADMIN" && (
            <a
              href={JAVIS_URL}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between rounded-xl border border-line bg-canvas/80 px-3.5 py-2.5 text-xs font-medium text-fg-2 transition-colors hover:border-line-strong hover:text-fg"
            >
              <span>Mở Javis OS (Nội bộ)</span>
              <ExternalLink size={14} />
            </a>
          )}

          <div className="flex items-center justify-between rounded-xl bg-elevated/60 px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-fg">{username}</p>
              <p className="truncate font-mono text-[10px] text-accent">{roleLabels[role]}</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              aria-label="Đăng xuất"
              className="inline-flex size-8 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-canvas hover:text-fg disabled:opacity-50"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="min-h-dvh bg-canvas text-fg">
      <div className="flex min-h-dvh w-full">
        <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-surface/60 p-4 lg:flex">
          {renderSidebarContent(false)}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-canvas/80 px-4 backdrop-blur-xl lg:hidden">
            <Link href="/" aria-label="Về trang chủ">
              <Logo />
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Mở menu điều hướng"
              aria-expanded={mobileMenuOpen}
              className="inline-flex size-10 items-center justify-center rounded-xl border border-line bg-surface text-fg-2 transition-colors hover:border-line-strong hover:text-fg"
            >
              <Menu size={20} />
            </button>
          </header>

          <main className="flex-1 p-4 sm:p-6 lg:p-8">
            <m.div
              key={pathname}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: easeOutExpo }}
              className="mx-auto w-full max-w-6xl"
            >
              {children}
            </m.div>
          </main>
        </div>
      </div>

      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-black/65 backdrop-blur-sm"
              aria-hidden="true"
            />
            <m.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.26, ease: easeOutExpo }}
              aria-label="Menu điều hướng di động"
              className="fixed inset-y-0 left-0 z-10 flex w-72 max-w-[85vw] flex-col border-r border-line bg-surface p-4 shadow-2xl shadow-black/60"
            >
              {renderSidebarContent(true)}
            </m.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
