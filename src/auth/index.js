// Auth domain entry: fail-closed admin auth + revocable sessions.
// Implementations live in src/sessions.js and src/limitations.js;
// the Worker entrypoint imports them through here.
export { sha256Hex, sha256Hex as sessionHash, checkAdminToken, adminConfigured,
  newSessionToken, isSessionToken, clampTtlDays, loginRateCheck,
  loginRateFail, loginRateClear, bearerOf, cookieOf, sessionCookie,
  clearSessionCookie, publicSession } from "../sessions.js";
export { adminAuth } from "../limitations.js";
