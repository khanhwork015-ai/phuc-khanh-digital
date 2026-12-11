"use client";

import { MaintenanceFallback } from "@/components/ui/MaintenanceFallback";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <MaintenanceFallback error={error} reset={reset} />;
}
