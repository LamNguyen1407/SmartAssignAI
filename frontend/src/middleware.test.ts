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

  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = (secondsLeft: number, role = "user") =>
    `${part({ alg: "none" })}.${part({ role, exp: Date.now() / 1000 + secondsLeft })}.x`;
  const visit = (path: string, cookie: string) =>
    middleware(
      new NextRequest(new URL(path, "http://localhost:3000"), { headers: { cookie } }),
    ).headers.get("location");

  it.each(["/login", "/register"])("sends only a valid session away from %s", (path) => {
    expect(visit(path, `accessToken=${token(60)}`)).toBe("http://localhost:3000/");
    expect(visit(path, `accessToken=${token(-60)}`)).toBeNull();
    expect(visit(path, `accessToken=${token(-60)}; refreshToken=x`)).toBeNull();
  });

  it.each(["rubbish", "a.b.c", `${part({})}.${Buffer.from("null").toString("base64url")}.x`])(
    "takes an unreadable access token for none: %s",
    (accessToken) => {
      const cookie = `accessToken=${accessToken}`;
      expect(visit("/login", cookie)).toBeNull();
      expect(visit("/chat", cookie)).toBe("http://localhost:3000/login");
      expect(visit("/chat", `${cookie}; refreshToken=x`)).toBeNull();
      expect(visit("/dashboard", cookie)).toBe("http://localhost:3000/403");
    },
  );

  // The page renews the session itself.
  it("opens the dashboard for a lecturer whose access token has expired", () => {
    const cookie = `accessToken=${token(-60, "lecture")}; refreshToken=x`;
    expect(visit("/dashboard", cookie)).toBeNull();
  });

  it("lets a signed-in user open /self-check", () => {
    const req = new NextRequest(new URL("/self-check", "http://localhost:3000"), {
      headers: { cookie: "refreshToken=x" },
    });
    expect(middleware(req).headers.get("location")).toBeNull();
  });
});
