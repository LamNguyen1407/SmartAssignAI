import { noteDeletion } from "@/lib/account-deletion";
import { ENDED_SESSION_LOGIN } from "@/lib/routes";

// A full load, so that nothing of the account stays in memory.
export function leaveForLogin() {
  if (window.location.pathname !== "/login") window.location.href = ENDED_SESSION_LOGIN;
}

// The server answered `account_gone`: the login page says so.
export function leaveDeletedAccount() {
  noteDeletion("erased");
  leaveForLogin();
}
