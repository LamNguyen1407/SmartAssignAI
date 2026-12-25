import { AxiosError } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetDeletion, noteDeletion, readDeletion } from "@/lib/account-deletion";
import { useAuthStore } from "@/stores/useAuthStore";
import axiosClient from "./axios.config";

const adapter = axiosClient.defaults.adapter;
const account = { userId: "u1", role: "lecture", name: "Giảng Viên Mẫu" };
const location = { href: "", pathname: "" };
let sent: string[];
let renewed: boolean;

// A server whose access token is refused until the session is renewed.
function serve({ renewal = 201, code }: { renewal?: number; code?: string } = {}) {
  axiosClient.defaults.adapter = async (config) => {
    const url = config.url!;
    sent.push(url);
    await new Promise((done) => setTimeout(done)); // so that parallel requests overlap
    if (url === "/auth/refresh") renewed = renewal < 400;
    const status = url === "/auth/refresh" ? renewal : renewed ? 200 : 401;
    const data = status === 401 ? { statusCode: 401, code } : { user: account };
    const response = { status, statusText: "", data, headers: {}, config };
    if (status >= 400) throw new AxiosError("no", undefined, config, null, response);
    return response;
  };
}

function openAt(pathname: string) {
  Object.assign(location, { href: pathname, pathname });
  vi.stubGlobal("location", location);
}

beforeEach(() => {
  sent = [];
  renewed = false;
  forgetDeletion();
  useAuthStore.setState({ user: null, role: "", name: "" });
});
afterEach(() => {
  axiosClient.defaults.adapter = adapter;
  vi.unstubAllGlobals();
});

const checkAuth = () => useAuthStore.getState().checkAuth();

describe("the account after a renewal", () => {
  it("is known although the access token had expired when the page opened", async () => {
    openAt("/dashboard");
    serve();
    await checkAuth();
    expect(useAuthStore.getState()).toMatchObject({
      user: "u1",
      role: "lecture",
      name: "Giảng Viên Mẫu",
    });
    expect(sent).toEqual(["/auth/profile", "/auth/refresh", "/auth/profile"]);
    await axiosClient.get("/assignments");
    expect(sent.slice(3)).toEqual(["/assignments"]); // the account is not asked for again
  });

  it("two parallel 401s renew once", async () => {
    openAt("/chat");
    serve();
    await Promise.all([checkAuth(), axiosClient.get("/notifications")]);
    expect(sent.filter((url) => url === "/auth/refresh")).toHaveLength(1);
  });
});

describe("a session that cannot be renewed", () => {
  it.each(["/login", "/register", "/forgot-password", "/reset-password", "/403"])(
    "leaves a visitor on %s",
    async (path) => {
      openAt(path);
      serve({ renewal: 400 });
      await checkAuth();
      expect(location.href).toBe(path);
      expect(useAuthStore.getState().user).toBeNull();
    },
  );

  it.each(["/", "/chat", "/dashboard", "/dashboard/assignment"])(
    "leads from %s to the login page",
    async (path) => {
      openAt(path);
      serve({ renewal: 400 });
      await checkAuth();
      expect(location.href).toBe("/login?ended");
    },
  );
});

describe("account_gone", () => {
  it.each(["/chat/sessions", "/auth/refresh"])("of %s signs out and says so", async (url) => {
    openAt("/chat");
    serve({ code: "account_gone" });
    if (url === "/auth/refresh") serve({ code: "account_gone", renewal: 401 });
    await expect(axiosClient.post(url)).rejects.toMatchObject({ response: { status: 401 } });
    expect(sent).toEqual([url]); // there is no session to renew
    expect(readDeletion()).toBe("erased");
    expect(location.href).toBe("/login?ended");
  });

  it("of a request in flight keeps the note that results are still being erased", async () => {
    openAt("/chat");
    noteDeletion("pending");
    serve({ code: "account_gone" });
    await expect(axiosClient.get("/notifications")).rejects.toBeInstanceOf(AxiosError);
    expect(readDeletion()).toBe("pending");
    expect(location.href).toBe("/login?ended");
  });

  it("of the deletion itself is left to its caller", async () => {
    openAt("/chat");
    serve({ code: "account_gone" });
    await expect(axiosClient.delete("/me/data")).rejects.toBeInstanceOf(AxiosError);
    expect(location.href).toBe("/chat");
    expect(readDeletion()).toBeNull();
  });
});
