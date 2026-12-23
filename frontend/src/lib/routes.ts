export const PROTECTED_PREFIXES = [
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
