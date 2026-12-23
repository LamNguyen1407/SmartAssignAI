import { describe, expect, it } from "vitest";
import { isProtectedPath } from "./routes";

describe("isProtectedPath", () => {
  it.each(["/", "/submission/x", "/assignment/x/assessment", "/self-check", "/chat"])(
    "protects %s",
    (pathname) => expect(isProtectedPath(pathname)).toBe(true),
  );

  it.each(["/login", "/register", "/dashboard", "/submissions-help"])(
    "leaves %s alone",
    (pathname) => expect(isProtectedPath(pathname)).toBe(false),
  );
});
