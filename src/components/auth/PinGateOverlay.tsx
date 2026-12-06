"use client";

import { Check, Delete, KeyRound, Loader2, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Logo } from "@/components/ui/Logo";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { cn } from "@/lib/utils";

type PinStep = "verify" | "create" | "confirm";

export function PinGateOverlay({
  initialHasPin,
  initialPinVerifiedUntil,
  username,
  portalLabel,
  children,
}: {
  initialHasPin: boolean;
  initialPinVerifiedUntil: string | null;
  username: string;
  portalLabel: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [unlockedUntil, setUnlockedUntil] = useState(initialPinVerifiedUntil);
  const unlocked = Boolean(unlockedUntil);
  const [step, setStep] = useState<PinStep>(initialHasPin ? "verify" : "create");
  const [firstPin, setFirstPin] = useState("");
  const [pin, setPin] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const shakeRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setUnlockedUntil(initialPinVerifiedUntil);
  }, [initialPinVerifiedUntil]);

  useEffect(() => {
    setStep(initialHasPin ? "verify" : "create");
    setPin("");
    setFirstPin("");
    setSuccess(false);
  }, [initialHasPin]);

  useEffect(() => {
    if (!unlockedUntil) return;
    const lockIfExpired = () => {
      if (Date.parse(unlockedUntil) > Date.now()) return;
      setUnlockedUntil(null);
      setSuccess(false);
      setPin("");
      setFirstPin("");
      setStep("verify");
      setErrorMessage("Xác nhận PIN đã hết hạn. Vui lòng nhập lại để tiếp tục.");
      router.refresh();
    };
    const timer = window.setTimeout(lockIfExpired, Math.max(0, Date.parse(unlockedUntil) - Date.now()));
    window.addEventListener("focus", lockIfExpired);
    document.addEventListener("visibilitychange", lockIfExpired);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", lockIfExpired);
      document.removeEventListener("visibilitychange", lockIfExpired);
    };
  }, [unlockedUntil, router]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const triggerShake = useCallback((message: string) => {
    setErrorMessage(message);
    setPin("");
    const el = shakeRef.current;
    if (el) {
      el.classList.remove("pin-shake");
      void el.offsetWidth;
      el.classList.add("pin-shake");
    }
  }, []);

  const submitPinToServer = useCallback(async (targetPin: string, confirmPin?: string) => {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/auth/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmPin ? { pin: targetPin, confirmPin } : { pin: targetPin }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; pinVerifiedUntil?: string };
      if (!res.ok || !data.ok || !data.pinVerifiedUntil || !Number.isFinite(Date.parse(data.pinVerifiedUntil)) || Date.parse(data.pinVerifiedUntil) <= Date.now()) {
        triggerShake(data.message ?? "Mã PIN không chính xác.");
        if (confirmPin) {
          setFirstPin("");
          setStep("create");
        }
        return;
      }

      setSuccess(true);
      timerRef.current = window.setTimeout(() => {
        setUnlockedUntil(data.pinVerifiedUntil!);
        setStep("verify");
        router.refresh();
      }, 320);
    } catch {
      triggerShake("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setSubmitting(false);
    }
  }, [triggerShake, router]);

  const handlePinChange = useCallback((raw: string) => {
    if (submitting || success) return;
    const value = raw.replace(/\D/g, "").slice(0, 4);
    setPin(value);
    if (errorMessage) setErrorMessage(null);

    if (value.length < 4) return;

    if (step === "create") {
      setFirstPin(value);
      setPin("");
      setStep("confirm");
      return;
    }

    if (step === "confirm") {
      if (value !== firstPin) {
        setFirstPin("");
        setStep("create");
        triggerShake("Mã PIN xác nhận không khớp. Vui lòng tạo lại.");
        return;
      }
      void submitPinToServer(firstPin, value);
      return;
    }

    void submitPinToServer(value);
  }, [submitting, success, errorMessage, step, firstPin, triggerShake, submitPinToServer]);

  useEffect(() => {
    if (unlocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handlePinChange(pin + e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handlePinChange(pin.slice(0, -1));
      } else if (e.key === "Escape") {
        handlePinChange("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [unlocked, pin, handlePinChange]);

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

  if (unlocked) {
    return <>{children}</>;
  }

  const heading =
    step === "create"
      ? "Tạo mã PIN 4 số"
      : step === "confirm"
        ? "Xác nhận lại mã PIN"
        : "Nhập mã PIN 4 số";

  const description =
    step === "create"
      ? "Thiết lập mã PIN 4 số cho lần đăng nhập đầu tiên. Các lần truy cập sau bạn sẽ dùng mã PIN này để mở khóa."
      : step === "confirm"
        ? "Nhập lại đúng 4 chữ số vừa tạo để hoàn tất thiết lập."
        : "Nhập mã PIN 4 số của bạn để tiếp tục truy cập hệ thống.";

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas px-4 py-12">
      <div className="hairline-grid pointer-events-none absolute inset-0 opacity-40" />
      <div className="pointer-events-none absolute left-1/2 top-0 h-80 w-80 -translate-x-1/2 rounded-full bg-accent/10 blur-[120px]" />

      <div className="relative z-10 w-full max-w-md">
        <div className="mb-6 flex items-center justify-between gap-3">
          <Logo />
          <ThemeToggle />
        </div>

        <div className="flex flex-col items-center rounded-2xl border border-line bg-surface/90 px-6 py-10 text-center shadow-2xl shadow-black/40 backdrop-blur-xl sm:px-8">
          <span
            className={cn(
              "flex size-14 items-center justify-center rounded-2xl border transition-colors duration-300",
              success
                ? "border-line-accent bg-accent-muted text-accent"
                : "border-line bg-elevated text-fg-2",
            )}
          >
            {submitting ? (
              <Loader2 size={22} className="animate-spin" />
            ) : success ? (
              <Check size={24} strokeWidth={1.75} aria-hidden />
            ) : (
              <KeyRound size={22} strokeWidth={1.5} aria-hidden />
            )}
          </span>

          <p className="mt-5 font-mono text-xs uppercase tracking-[0.16em] text-accent">{portalLabel}</p>
          <p className="mt-1 font-mono text-xs text-fg-3">Tài khoản: {username}</p>
          <h1 className="mt-1.5 text-xl font-semibold tracking-tight text-fg">{heading}</h1>
          <p className="mt-2 max-w-xs text-sm text-fg-2">{description}</p>

          <div ref={shakeRef} className="mt-7">
            <div className="flex justify-center gap-2.5" aria-label="Mã PIN 4 số">
              {[0, 1, 2, 3].map((i) => {
                const filled = i < pin.length;
                const focusNext = i === pin.length;
                return (
                  <span
                    key={i}
                    className={cn(
                      "flex size-14 items-center justify-center rounded-xl border bg-canvas font-mono text-2xl transition-colors duration-200",
                      errorMessage
                        ? "border-red-400/60 text-red-300"
                        : success
                          ? "border-line-accent text-accent"
                          : filled
                            ? "border-line-strong text-fg"
                            : focusNext
                              ? "border-line-accent/60 text-fg-3"
                              : "border-line text-fg-3",
                    )}
                  >
                    {filled ? "•" : ""}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="mt-4 min-h-5" aria-live="polite">
            {errorMessage && <p className="text-xs text-red-300">{errorMessage}</p>}
            {step === "confirm" && !errorMessage && !submitting && (
              <button
                type="button"
                onClick={() => {
                  setFirstPin("");
                  setPin("");
                  setStep("create");
                }}
                className="text-xs text-fg-3 underline underline-offset-4 hover:text-fg-2"
              >
                Nhập lại mã PIN mới
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Bàn phím nhập mã PIN"
            className="mt-4 grid w-full max-w-[264px] grid-cols-3 gap-2.5"
          >
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
              <button
                key={digit}
                type="button"
                disabled={submitting || success}
                onClick={() => handlePinChange(pin + digit)}
                className="flex h-13 items-center justify-center rounded-xl border border-line bg-canvas font-mono text-lg font-semibold text-fg transition-all hover:border-line-accent hover:bg-accent-muted hover:text-accent active:scale-95 disabled:pointer-events-none disabled:opacity-50"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              disabled={submitting || success || pin.length === 0}
              onClick={() => handlePinChange("")}
              className="flex h-13 items-center justify-center rounded-xl border border-line bg-canvas text-xs font-medium text-fg-3 transition-all hover:border-line-strong hover:text-fg active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            >
              Xoá
            </button>
            <button
              type="button"
              disabled={submitting || success}
              onClick={() => handlePinChange(`${pin}0`)}
              className="flex h-13 items-center justify-center rounded-xl border border-line bg-canvas font-mono text-lg font-semibold text-fg transition-all hover:border-line-accent hover:bg-accent-muted hover:text-accent active:scale-95 disabled:pointer-events-none disabled:opacity-50"
            >
              0
            </button>
            <button
              type="button"
              aria-label="Xoá một số"
              disabled={submitting || success || pin.length === 0}
              onClick={() => handlePinChange(pin.slice(0, -1))}
              className="flex h-13 items-center justify-center rounded-xl border border-line bg-canvas text-fg-2 transition-all hover:border-line-strong hover:text-fg active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            >
              <Delete size={18} />
            </button>
          </div>

          <div className="mt-6 w-full border-t border-line pt-5">
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-canvas px-3.5 text-xs font-medium text-fg-2 transition-colors hover:border-line-strong hover:text-fg disabled:opacity-50"
            >
              <LogOut size={13} />
              <span>{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
