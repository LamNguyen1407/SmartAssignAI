import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtDecode } from 'jwt-decode'
import { isProtectedPath } from "@/lib/routes";

// The cookie is not verified here: the backend decides, this only picks the page.
function readToken(token: string | undefined) {
  if (!token) return null;
  try {
    return jwtDecode<{ exp?: number; role?: string } | null>(token);
  } catch {
    return null; // unreadable: as good as no token
  }
}

export function middleware(req: NextRequest) {
  const decode = readToken(req.cookies.get("accessToken")?.value);
  const refreshToken = req.cookies.get("refreshToken")?.value || null;

  const pathname = req.nextUrl.pathname;

  const publicRoutes = ["/login", "/register"];
  const adminRoutes = ["/dashboard"];

  // A link on another site must not sign anyone out.
  const crossSite = req.headers.get("sec-fetch-site") === "cross-site";
  if (pathname === "/login" && req.nextUrl.searchParams.has("ended") && !crossSite) {
    const res = NextResponse.next();
    res.cookies.delete("accessToken");
    return res;
  }

  if (publicRoutes.some((path) => pathname.startsWith(path))) {
    // Not with an expired token: the session may be over, and /login is the way back in.
    if (decode?.exp && decode.exp * 1000 > Date.now()) {
      const url = new URL("/", req.url);
      return NextResponse.redirect(url);
    }
  }

  if (isProtectedPath(pathname)) {
    if (!refreshToken && !decode) {
      const loginUrl = new URL("/login", req.url);
      return NextResponse.redirect(loginUrl);
    }
  }

  if (adminRoutes.some((path) => pathname.startsWith(path))) {
    // Without a readable token the session is renewed first, then the dashboard layout looks at the role.
    if (decode && decode.role !== 'admin' && decode.role !== 'lecture') {
      const errorUrl = new URL("/403", req.url);
      return NextResponse.redirect(errorUrl);
    }
  }

  return NextResponse.next();
}
