import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth-constants";

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const host = req.headers.get("host") ?? "";
  const hasSessionCookie = Boolean(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  const isDashboard = pathname === "/dashboard" || pathname.startsWith("/dashboard/");

  if ((host.startsWith("admin.") || host.startsWith("duyet.")) && pathname === "/") {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  const isProtected = pathname.startsWith("/dashboard") || pathname.startsWith("/portal");
  if (isProtected && !hasSessionCookie) {
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("next", isDashboard ? "/dashboard/content" : pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Full document loads (including F5) start at approval. Next.js client-side
  // navigation and prefetch requests can still open the other dashboard tabs.
  if (
    isDashboard &&
    pathname !== "/dashboard/content" &&
    req.headers.get("sec-fetch-dest") === "document"
  ) {
    const approvalUrl = req.nextUrl.clone();
    approvalUrl.pathname = "/dashboard/content";
    approvalUrl.search = "";
    return NextResponse.redirect(approvalUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/dashboard/:path*", "/portal/:path*"],
};
