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
    },
  );

  // The page renews the session itself; the role of a token that cannot be read is known only then.
  describe.each(["/dashboard", "/dashboard/assignment/a1"])("%s", (path) => {
    const LOGIN = "http://localhost:3000/login";
    const FORBIDDEN = "http://localhost:3000/403";
    const REFRESH = "refreshToken=x";
    it.each([
      ["no token", "", LOGIN],
      ["a refresh token only", REFRESH, null],
      ["an unreadable token", "accessToken=rubbish", LOGIN],
      ["an unreadable token and a refresh token", `accessToken=rubbish; ${REFRESH}`, null],
      ...["lecture", "admin"].flatMap((role) => [
        [`a valid token of ${role}`, `accessToken=${token(60, role)}`, null],
        [`an expired token of ${role}`, `accessToken=${token(-60, role)}; ${REFRESH}`, null],
      ]),
      ["a valid token of a student", `accessToken=${token(60)}; ${REFRESH}`, FORBIDDEN],
      ["an expired token of a student", `accessToken=${token(-60)}; ${REFRESH}`, FORBIDDEN],
    ] as [string, string, string | null][])("with %s", (_, cookie, target) => {
      expect(visit(path, cookie)).toBe(target);
    });
  });

  it.each(["", `accessToken=${token(60)}`, "refreshToken=x"])("keeps /403 open: %s", (cookie) => {
    expect(visit("/403", cookie)).toBeNull();
  });

  it("does not sign out for a link on another site", () => {
    const url = new URL("/login?ended", "http://localhost:3000");
    const headers = { cookie: `accessToken=${token(60)}`, "sec-fetch-site": "cross-site" };
    const res = middleware(new NextRequest(url, { headers }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  // The server refused a token that has not expired. Kept, it would lead back to / and round again.
  it("drops the access token of a session that has ended", () => {
    const url = new URL("/login?ended", "http://localhost:3000");
    const headers = { cookie: `accessToken=${token(60)}` };
    const res = middleware(new NextRequest(url, { headers }));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toMatch(/^accessToken=;.*Expires=Thu, 01 Jan 1970/);
  });

  it("lets a signed-in user open /self-check", () => {
    const req = new NextRequest(new URL("/self-check", "http://localhost:3000"), {
      headers: { cookie: "refreshToken=x" },
    });
    expect(middleware(req).headers.get("location")).toBeNull();
  });
});
