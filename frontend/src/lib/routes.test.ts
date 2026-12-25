import { describe, expect, it } from "vitest";
import { isProtectedPath } from "./routes";

describe("isProtectedPath", () => {
  it.each(["/", "/submission/x", "/assignment/x/assessment", "/self-check", "/chat", "/dashboard"])(
    "protects %s",
    (pathname) => expect(isProtectedPath(pathname)).toBe(true),
  );

  it.each(["/login", "/register", "/403", "/submissions-help"])(
    "leaves %s alone",
    (pathname) => expect(isProtectedPath(pathname)).toBe(false),
  );
});
