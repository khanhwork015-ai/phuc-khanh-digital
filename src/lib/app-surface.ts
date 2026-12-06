import type { UserRole } from "../db/types.ts";

export type AppSurface = "approval" | "dashboard" | "combined";
export function appSurface(host = "", configured = process.env.APP_SURFACE): AppSurface {
  if (configured === "approval" || configured === "dashboard") return configured;
  const hostname = host.toLowerCase().split(":")[0];
  if (hostname === "duyet.phuckhanh.digital") return "approval";
  if (hostname === "dashboard.phuckhanh.digital") return "dashboard";
  return "combined";
}
export function approvalUrl() { return process.env.APPROVAL_PUBLIC_URL || "https://duyet.phuckhanh.digital/review"; }
export function loginDestination(role: UserRole, surface: AppSurface): string {
  if (surface === "approval") return "/review";
  if (role === "CUSTOMER") return surface === "dashboard" ? approvalUrl() : "/review";
  return "/dashboard";
}
export function removedDashboardPage(pathname: string, studioEnabled = false) {
  const routes = studioEnabled ? ["/dashboard/content", "/dashboard/demo"] : ["/dashboard/content", "/dashboard/demo", "/dashboard/brand-kit"];
  return routes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
}
export function allowedSurfaceApi(surface: AppSurface, pathname: string, method: string) {
  if(surface==="dashboard"&&pathname.startsWith("/api/review/studio"))return false;
  if (surface === "dashboard" && (pathname.startsWith("/api/portal/") || pathname.startsWith("/api/review/") || pathname === "/api/admin/content/schedule-all" ||
      (method === "PATCH" && /^\/api\/admin\/content\/[^/]+$/.test(pathname)) ||
      /^\/api\/admin\/content\/[^/]+\/(decision|schedule)$/.test(pathname))) return false;
  if (surface !== "approval") return true;
  if (pathname.startsWith("/api/auth/") || pathname === "/api/local-media" || pathname.startsWith("/api/review/")) return true;
  if (pathname.startsWith("/api/portal/")) return true;
  if (pathname === "/api/admin/content" && method === "GET") return true;
  if (pathname === "/api/admin/content/schedule-all" && method === "POST") return true;
  if (/^\/api\/admin\/content\/[^/]+$/.test(pathname) && method === "PATCH" && pathname !== "/api/admin/content/schedule-all") return true;
  return /^\/api\/admin\/content\/[^/]+\/(decision|schedule)$/.test(pathname) && method === "POST";
}
