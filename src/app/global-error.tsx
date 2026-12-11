"use client";

import { MaintenanceFallback } from "@/components/ui/MaintenanceFallback";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="vi">
      <body style={{ margin: 0, background: "#0b0b0e", color: "#f4f4f5" }}>
        <MaintenanceFallback error={error} reset={reset} />
      </body>
    </html>
  );
}
