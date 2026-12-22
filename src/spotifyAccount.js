// Who is signed in to Spotify, and may that account use Connect mode?
// Pure helpers — no DOM, no Vite globals — so they run under `node --test`
// (tests/spotify_account.test.mjs).
//
// The Spotify app behind Atlas is in Development Mode: only the accounts
// listed in the dashboard's User Management (max 5) may call the Web API.
// Any other account still completes the OAuth login, but every API call then
// answers 403 — Premium or not. GET /me needs no Premium and no device, so a
// 403 there means exactly "this account is not on the allowlist".

// Classify the outcome of GET /me. `err` is apiCall's thrown { status, ... }.
// Returns null when the answer says nothing about the account (network
// trouble, 5xx): the caller just tries again later.
export function classifyAccount(me, err) {
  if (err) return err.status === 403 ? { kind: "unregistered" } : null;
  if (!me || !me.id) return null;
  // `product` comes only with the user-read-private scope, which Atlas does
  // not ask for: without it the plan is "unknown" and Connect just tries.
  const kind = !me.product ? "unknown" : me.product === "premium" ? "premium" : "free";
  return {
    kind,
    id: me.id,
    name: me.display_name || me.id,
  };
}

// Any other endpoint can also 403 for an unlisted account; Spotify says so
// in the error text (sometimes plain text, not JSON).
export function isUnregisteredError(e) {
  return !!e && e.status === 403 && /regist/i.test(String(e.message || ""));
}

// Error body → message. Spotify answers JSON ({ error: { message, reason } })
// on most errors, but the Development Mode refusal can be plain text.
export function parseErrorBody(text) {
  if (!text) return { reason: undefined, message: undefined };
  try {
    const j = JSON.parse(text);
    const e = j && j.error;
    if (e && typeof e === "object") return { reason: e.reason, message: e.message };
    return { reason: undefined, message: typeof e === "string" ? e : undefined };
  } catch (err) {
    return { reason: undefined, message: String(text).slice(0, 300) };
  }
}
