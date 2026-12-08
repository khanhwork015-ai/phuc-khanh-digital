import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth-constants";
import { allowedSurfaceApi, appSurface, approvalUrl, removedDashboardPage } from "@/lib/app-surface";
import { studioEnabledFor } from "@/lib/studio-flags";

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const host = req.headers.get("host") ?? "";
  const publicOrigin = new URL(req.url);
  if (host) publicOrigin.host = host;
  const forwardedProtocol = req.headers.get("x-forwarded-proto");
  if (forwardedProtocol === "https" || forwardedProtocol === "http") publicOrigin.protocol = `${forwardedProtocol}:`;
  const hasSessionCookie = Boolean(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  const isDashboard = pathname === "/dashboard" || pathname.startsWith("/dashboard/");
  const surface = appSurface(host);
  if (surface === "approval" && /^\/[a-zA-Z0-9_.-]+\/?$/.test(pathname)) {
    const username = pathname.replace(/^\/|\/$/g, "");
    const reserved = ["login", "review", "dashboard", "portal", "profile", "api", "_next", "favicon.ico", "robots.txt", "sitemap.xml", "icon.svg", "opengraph-image", "twitter-image"];
    if (!reserved.includes(username.toLowerCase())) {
      const loginUrl = new URL("/login", publicOrigin);
      loginUrl.search = req.nextUrl.search;
      loginUrl.searchParams.set("username", username);
      return NextResponse.redirect(loginUrl);
    }
  }
  if (pathname.startsWith("/api/") && !allowedSurfaceApi(surface, pathname, req.method)) {
    return NextResponse.json({ ok: false, message: "Chức năng không được phục vụ trên cổng này." }, { status: 404 });
  }
  if (surface === "approval" && (pathname === "/" || isDashboard || pathname === "/portal")) {
    return NextResponse.redirect(new URL("/review", publicOrigin));
  }
  if (surface === "dashboard" && (pathname === "/" || pathname === "/review" || pathname === "/portal" || removedDashboardPage(pathname, studioEnabledFor()))) {
    return NextResponse.redirect(new URL(pathname === "/" ? "/dashboard" : approvalUrl(), publicOrigin));
  }

  if ((host.startsWith("admin.") || host.startsWith("duyet.")) && pathname === "/") {
    return NextResponse.redirect(new URL("/login", publicOrigin));
  }

  const isProtected = isDashboard || pathname === "/review" || pathname.startsWith("/portal");
  if (isProtected && !hasSessionCookie) {
    const loginUrl = new URL("/login", publicOrigin);
    loginUrl.searchParams.set("next", isDashboard ? "/dashboard" : "/review");
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/:username", "/dashboard/:path*", "/portal/:path*", "/review", "/api/:path*"],
};
