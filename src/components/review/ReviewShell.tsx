"use client";
import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import type { UserRole } from "@/db/types";
import { roleLabels } from "@/lib/permissions";

export function ReviewShell({ username, role, children }: { username: string; role: UserRole; children: ReactNode }) {
  const router = useRouter();
  async function logout() { await fetch("/api/auth/logout", { method: "POST" }); router.replace("/login"); router.refresh(); }
  return <div className="min-h-dvh bg-canvas text-fg">
    <header className="border-b border-line bg-surface"><div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-8">
      <Logo /><div className="flex flex-wrap items-center gap-3"><span className="text-xs text-fg-2"><strong className="text-fg">{username}</strong> · {roleLabels[role]}</span><ThemeToggle />
        <button type="button" onClick={() => void logout()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-line px-3 text-xs text-fg-2"><LogOut aria-hidden="true" size={14} />Đăng xuất</button>
      </div></div></header>
    <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">{children}</main>
  </div>;
}
