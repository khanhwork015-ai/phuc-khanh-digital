import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import { getSessionUser } from "@/lib/auth";
import { headers } from "next/headers";
import { appSurface, loginDestination } from "@/lib/app-surface";

export const metadata: Metadata = {
  title: "Đăng nhập",
  robots: { index: false, follow: false },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; username?: string }>;
}) {
  const user = await getSessionUser();
  const surface = appSurface((await headers()).get("host") ?? "");
  if (user) {
    redirect(loginDestination(user.role, surface));
  }

  const { next, username } = await searchParams;

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas px-4 py-12">
      <div className="hairline-grid pointer-events-none absolute inset-0 opacity-40" />
      <div className="pointer-events-none absolute left-1/2 top-0 h-80 w-80 -translate-x-1/2 rounded-full bg-accent/10 blur-[120px]" />
      <div className="relative z-10 flex w-full justify-center">
        <LoginForm nextPath={next} surface={surface} initialUsername={typeof username === "string" ? username : ""} />
      </div>
    </main>
  );
}
