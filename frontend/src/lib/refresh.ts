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
    if (Number(localStorage.getItem(RENEWED_AT)) >= askedAt) return;
    await RefreshToken();
    localStorage.setItem(RENEWED_AT, String(Date.now()));
  });
}
