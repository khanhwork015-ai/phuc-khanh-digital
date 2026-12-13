"use client";
import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { Logo } from "@/components/ui/Logo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import type { UserRole } from "@/db/types";
import { roleLabels } from "@/lib/permissions";

export function ReviewShell({ username, role, pinAvailable = false, children }: { username: string; role: UserRole; pinAvailable?: boolean; children: ReactNode }) {
  const router = useRouter();
  async function logout() { await fetch("/api/auth/logout", { method: "POST" }); router.replace("/login"); router.refresh(); }
  return <div className="min-h-dvh bg-canvas text-fg">
    <header className="border-b border-line bg-surface"><div className="mx-auto flex max-w-[1600px] flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4 lg:px-8">
      <div className="min-w-0 shrink-0"><Logo /></div>
      <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-end sm:gap-3">
        <span className="min-w-0 truncate text-xs text-fg-2"><strong className="text-fg">{username}</strong> · {roleLabels[role]}</span>
        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle />
          <AccountMenu pinAvailable={pinAvailable} />
          <button type="button" onClick={() => void logout()} aria-label="Đăng xuất" title="Đăng xuất" className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-line-strong bg-elevated text-fg hover:border-line-accent text-xs font-medium transition-colors sm:w-auto sm:px-3"><LogOut aria-hidden="true" size={16} /><span className="hidden sm:inline">Đăng xuất</span></button>
        </div>
      </div></div></header>
    <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">{children}</main>
  </div>;
}
