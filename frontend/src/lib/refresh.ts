import { RefreshToken } from "@/services/auth.service";

// The backend rotates the refresh token on every call, so two parallel
// refreshes make the second one fail with 400. Everyone shares one promise.
let inflight: Promise<void> | null = null;

export function refreshAccessToken(): Promise<void> {
  inflight ??= RefreshToken()
    .then(() => undefined)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
