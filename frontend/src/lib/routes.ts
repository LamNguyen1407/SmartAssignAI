// The middleware drops the access token here. A token that the server refuses but that has not
// expired would lead from /login back to / and round again.
export const ENDED_SESSION_LOGIN = "/login?ended";

export const PROTECTED_PREFIXES = [
  "/dashboard",
  "/files",
  "/chat",
  "/profile",
  "/self-check",
  "/assignment",
  "/submission",
];

export function isProtectedPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
  );
}
