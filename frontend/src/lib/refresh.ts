import { RefreshToken } from "@/services/auth.service";

const LOCK = "session-renewal";
const RENEWED_AT = "session-renewed-at"; // localStorage, so that every tab reads it

// The backend rotates the refresh token on every call, so two parallel
// refreshes make the second one fail with 400. Everyone in this tab shares one promise.
let inflight: Promise<void> | null = null;

export function refreshAccessToken(): Promise<void> {
  inflight ??= renewOnceForAllTabs().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function renewOnceForAllTabs(): Promise<void> {
  // Web Locks exist only on https and localhost. Elsewhere two tabs can still collide.
  if (!navigator.locks) {
    await RefreshToken();
    return;
  }
  const askedAt = Date.now();
  await navigator.locks.request(LOCK, async () => {
    // The tabs share the cookies: a renewal that ended while this one waited is enough.
    // A time in the future comes from a clock that has been set right since: it proves nothing.
    const renewedAt = Number(localStorage.getItem(RENEWED_AT));
    if (renewedAt >= askedAt && renewedAt <= Date.now()) return;
    await RefreshToken();
    localStorage.setItem(RENEWED_AT, String(Date.now()));
  });
}
