"use client";

import { useEffect, useState } from "react";

function isChunkBuildError(error: Error & { digest?: string }): boolean {
  const msg = `${error?.name || ""} ${error?.message || ""}`.toLowerCase();
  return (
    msg.includes("chunkloaderror") ||
    msg.includes("loading chunk") ||
    msg.includes("loading css chunk") ||
    msg.includes("dynamically imported module") ||
    msg.includes("importing a module script failed")
  );
}

export function MaintenanceFallback({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const isBuild = isChunkBuildError(error);
  const [countdown, setCountdown] = useState<number | null>(null);

  useEffect(() => {
    if (!isBuild || typeof window === "undefined") return;
    try {
      const last = Number(sessionStorage.getItem("pkd_chunk_reload_at") || "0");
      if (Date.now() - last < 15000) return;
      setCountdown(6);
      const timer = window.setInterval(() => {
        setCountdown((prev) => {
          if (prev === null) return null;
          if (prev <= 1) {
            window.clearInterval(timer);
            sessionStorage.setItem("pkd_chunk_reload_at", String(Date.now()));
            window.location.reload();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => window.clearInterval(timer);
    } catch {
      return;
    }
  }, [isBuild]);

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
        background: "#0b0b0e",
        color: "#f4f4f5",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <section
        style={{
          width: "100%",
          maxWidth: "460px",
          borderRadius: "16px",
          border: "1px solid #27272a",
          background: "#141418",
          padding: "28px",
          textAlign: "center",
          boxShadow: "0 20px 50px rgba(0,0,0,0.45)",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "6px 12px",
            borderRadius: "999px",
            background: "rgba(224, 192, 112, 0.14)",
            color: "#e0c070",
            fontSize: "13px",
            fontWeight: 600,
            marginBottom: "16px",
          }}
        >
          {isBuild ? "Đang cập nhật phiên bản mới" : "Hệ thống đang bảo trì"}
        </div>
        <h1 style={{ fontSize: "20px", fontWeight: 700, margin: "0 0 10px" }}>
          Hệ thống đang bảo trì trong giây lát
        </h1>
        <p style={{ fontSize: "15px", lineHeight: 1.6, color: "#a1a1aa", margin: "0 0 22px" }}>
          Trang đang được cập nhật dữ liệu mới. Vui lòng đợi vài giây rồi làm mới lại trang để tiếp tục.
          {countdown !== null && countdown > 0 ? ` Tự động tải lại sau ${countdown}s.` : ""}
        </p>
        <div style={{ display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              minHeight: "44px",
              padding: "10px 20px",
              borderRadius: "12px",
              border: "none",
              background: "#e0c070",
              color: "#111113",
              fontSize: "15px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Làm mới trang
          </button>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              minHeight: "44px",
              padding: "10px 18px",
              borderRadius: "12px",
              border: "1px solid #3f3f46",
              background: "transparent",
              color: "#f4f4f5",
              fontSize: "15px",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Thử lại
          </button>
        </div>
      </section>
    </main>
  );
}
