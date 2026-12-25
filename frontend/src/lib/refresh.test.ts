import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RefreshToken } from "@/services/auth.service";

vi.mock("@/services/auth.service", () => ({ RefreshToken: vi.fn() }));
const renew = vi.mocked(RefreshToken);

// Every tab has its own copy of the module; storage and locks belong to the browser.
async function openTab() {
  vi.resetModules();
  return (await import("./refresh")).refreshAccessToken;
}

// One holder at a time, in the order of asking, as the Web Locks API does.
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  const request = vi.fn((_: string, work: () => Promise<unknown>) => {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  });
  return { request };
}

// A refresh token can be used once: a second renewal that overlaps the first one is refused.
let running: number;
beforeEach(() => {
  running = 0;
  renew.mockReset().mockImplementation(async () => {
    if (running > 0) throw new Error("400");
    running += 1;
    await new Promise((done) => setTimeout(done, 5));
    running -= 1;
    return {} as never;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("two and three tabs that renew at once", () => {
  it.each([2, 3])("%i tabs: the others use the session that the first one renewed", async (n) => {
    vi.stubGlobal("navigator", { locks: fakeLocks() });
    const tabs = [];
    for (let i = 0; i < n; i++) tabs.push(await openTab());
    await Promise.all(tabs.map((refresh) => refresh()));
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it("the next tab tries itself when the first one failed", async () => {
    vi.stubGlobal("navigator", { locks: fakeLocks() });
    const [first, second] = [await openTab(), await openTab()];
    renew.mockRejectedValueOnce(new Error("offline"));
    const results = await Promise.allSettled([first(), second()]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled"]);
    expect(renew).toHaveBeenCalledTimes(2);
  });

  it("a later 401 renews again", async () => {
    vi.stubGlobal("navigator", { locks: fakeLocks() });
    const [first, second] = [await openTab(), await openTab()];
    await first();
    await new Promise((done) => setTimeout(done, 5));
    await second();
    expect(renew).toHaveBeenCalledTimes(2);
  });

  // http on an address of the local network has no Web Locks.
  it("a clock that ran ahead at the last renewal and was set right does not stop renewals", async () => {
    vi.stubGlobal("navigator", { locks: fakeLocks() });
    localStorage.setItem("session-renewed-at", String(Date.now() + 2 * 3600_000));
    await (await openTab())();
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it("renews without locks as before", async () => {
    vi.stubGlobal("navigator", {});
    const refresh = await openTab();
    await Promise.all([refresh(), refresh()]);
    expect(renew).toHaveBeenCalledTimes(1);
  });
});
