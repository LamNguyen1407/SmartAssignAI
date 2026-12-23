// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { middleware } from "./middleware";

describe("middleware", () => {
  it.each(["/chat", "/self-check", "/assignment/a1/assessment", "/submission/s1"])("sends %s without a session to /login", (path) => {
    const res = middleware(new NextRequest(new URL(path, "http://localhost:3000")));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("lets a signed-in user open /self-check", () => {
    const req = new NextRequest(new URL("/self-check", "http://localhost:3000"), {
      headers: { cookie: "refreshToken=x" },
    });
    expect(middleware(req).headers.get("location")).toBeNull();
  });
});
