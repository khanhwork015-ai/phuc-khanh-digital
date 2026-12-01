/** Self-hosted worker: retry Discord outbox, without creating another reporting schedule. */
export function startContentRequestWorker({ origin, key }) {
  if (!key) {
    console.warn("[content-requests] Chưa có JAVIS_SYNC_API_KEY; worker thử lại Discord chưa bật.");
    return () => {};
  }
  let busy = false;
  const controller = new AbortController();
  async function dispatch() {
    if (busy || controller.signal.aborted) return;
    busy = true;
    try {
      const response = await fetch(new URL("/api/integrations/javis/content-requests", origin), {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({ action: "dispatch" }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(50000)]), redirect: "error",
      });
      if (!response.ok && !controller.signal.aborted) console.warn("[content-requests] Worker nhận HTTP " + response.status + "; sẽ thử lại.");
    } catch { /* Startup and network failures are retried on the next tick; never print credentials. */ }
    finally { busy = false; }
  }
  const initial = setTimeout(() => void dispatch(), 5000), timer = setInterval(() => void dispatch(), 60000);
  return () => { clearTimeout(initial); clearInterval(timer); controller.abort(); };
}
