// Spotify Connect — login OAuth (Authorization Code + PKCE, 100% client-side,
// nessun secret) e controllo della riproduzione sul device Spotify dell'utente
// via Web API. Serve a riprodurre i brani INTERI (Premium) anche su mobile:
// la nostra app fa da telecomando, l'audio esce dall'app Spotify.

import {
  fetchWithTimeout, withRetry, createQueue, waitFor, sleep,
  REQUEST_TIMEOUT_MS, COMMAND_TIMEOUT_MS,
} from "./connectTransport.js";
import {
  ROUTE_PLAYLIST_NAME, ROUTE_PLAYLIST_DESCRIPTION, ROUTE_PLAYLIST_SCOPE,
  hasScope, chunk, findRoutePlaylist,
} from "./routePlaylist.js";
import { classifyAccount, parseErrorBody } from "./spotifyAccount.js";

const CLIENT_ID = "90be0fb998cf44b3b3b6560cfd52c5d5";
// playlist-*: the route plays from a private playlist the app keeps up to
// date ("Atlas · now playing", see routePlaylist.js for why).
const SCOPES = `user-modify-playback-state user-read-playback-state ${ROUTE_PLAYLIST_SCOPE} playlist-read-private`;
const REDIRECT_URI =
  typeof window !== "undefined" ? window.location.origin + import.meta.env.BASE_URL : "";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const AUTH_URL = "https://accounts.spotify.com/authorize";
const API = "https://api.spotify.com/v1";

const LS_TOKENS = "sp_tokens";
const LS_VERIFIER = "sp_pkce_verifier";
const LS_STATE = "sp_oauth_state";
const LS_PENDING = "sp_pending_play"; // percorso da riprendere dopo il redirect
const LS_ROUTE_PLAYLIST = "sp_route_playlist"; // id della playlist del percorso

let _account = null; // cached spotifyAccount() promise, reset by logoutSpotify

// ---- util PKCE ----
function randomString(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => ("0" + b.toString(16)).slice(-2)).join("");
}
function b64url(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
async function challenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(digest);
}

// ---- token storage ----
function readTokens() {
  try {
    return JSON.parse(localStorage.getItem(LS_TOKENS) || "null");
  } catch (e) {
    return null;
  }
}
function writeTokens(t) {
  localStorage.setItem(LS_TOKENS, JSON.stringify(t));
}
export function isSpotifyLoggedIn() {
  const t = readTokens();
  return !!(t && t.refresh_token);
}

// ---- pending play (sopravvive al redirect di login) ----
export function setPendingPlay(ids) {
  try {
    localStorage.setItem(LS_PENDING, JSON.stringify(ids || []));
  } catch (e) { /* noop */ }
}
export function takePendingPlay() {
  try {
    const v = localStorage.getItem(LS_PENDING);
    localStorage.removeItem(LS_PENDING);
    return v ? JSON.parse(v) : null;
  } catch (e) {
    return null;
  }
}

// ---- login ----
// chooseAccount: ask Spotify to show its consent page again even when the
// browser already has a Spotify session — that page has "Not you?", so a
// second person can sign in with their own account ("Switch account").
export async function loginSpotify({ chooseAccount = false } = {}) {
  const verifier = randomString(48); // 96 hex chars (range valido 43-128)
  const state = randomString(8);
  localStorage.setItem(LS_VERIFIER, verifier);
  localStorage.setItem(LS_STATE, state);
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    code_challenge_method: "S256",
    code_challenge: await challenge(verifier),
    scope: SCOPES,
    state,
  });
  if (chooseAccount) params.set("show_dialog", "true");
  window.location.href = `${AUTH_URL}?${params.toString()}`;
}

// Da chiamare all'avvio: se torniamo dal redirect con ?code, scambia il token.
// Restituisce true se ha appena completato il login.
export async function completeSpotifyAuthIfNeeded() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code) return false;
  const expected = localStorage.getItem(LS_STATE);
  const verifier = localStorage.getItem(LS_VERIFIER);
  // pulisci sempre la query, anche in caso di errore
  const clean = () => {
    url.searchParams.delete("code");
    url.searchParams.delete("state");
    window.history.replaceState({}, "", url.toString());
  };
  if (!verifier || (expected && state !== expected)) {
    clean();
    return false;
  }
  try {
    const body = new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    });
    const r = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const j = await r.json();
    if (!r.ok || !j.access_token) {
      clean();
      return false;
    }
    writeTokens({
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: Date.now() + (j.expires_in || 3600) * 1000,
      scope: j.scope || "",
    });
    localStorage.removeItem(LS_VERIFIER);
    localStorage.removeItem(LS_STATE);
    clean();
    return true;
  } catch (e) {
    clean();
    return false;
  }
}

// Forget this browser's Spotify login: tokens, the remembered route playlist
// (it belongs to that account) and the cached account check. The Spotify
// session in the browser itself is untouched — that is what "Switch account"
// (show_dialog) is for.
export function logoutSpotify() {
  for (const k of [LS_TOKENS, LS_VERIFIER, LS_STATE, LS_ROUTE_PLAYLIST]) {
    try { localStorage.removeItem(k); } catch (e) { /* noop */ }
  }
  _account = null;
}

async function getValidToken() {
  const t = readTokens();
  if (!t || !t.access_token) return null;
  if (Date.now() < (t.expires_at || 0) - 60000) return t.access_token;
  // refresh
  if (!t.refresh_token) return null;
  try {
    const body = new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: "refresh_token",
      refresh_token: t.refresh_token,
    });
    const r = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const j = await r.json();
    if (!r.ok || !j.access_token) return null;
    writeTokens({
      access_token: j.access_token,
      refresh_token: j.refresh_token || t.refresh_token,
      expires_at: Date.now() + (j.expires_in || 3600) * 1000,
      scope: j.scope || t.scope || "",
    });
    return j.access_token;
  } catch (e) {
    return null;
  }
}

// Optional console tracing of every Connect request — method, path, status,
// elapsed ms. Run `localStorage.nra_debug = "1"` in the browser console and
// reload; handy to see from the iMac which command the desktop app sits on.
function debugOn() {
  try { return localStorage.getItem("nra_debug") === "1"; } catch (e) { return false; }
}

// Generic Web API call. Throws { status, reason, message } on errors; a
// request that never completes throws status 0 with reason TIMEOUT or NETWORK
// instead of pending forever. Idempotent methods get ONE retry on a transient
// failure (502/503/504/429/timeout): a replayed PUT — play, pause, transfer,
// seek — is harmless, a replayed POST (next/previous) would skip two tracks.
async function apiCall(path, method = "GET", body, { timeoutMs = REQUEST_TIMEOUT_MS, retries } = {}) {
  const token = await getValidToken();
  if (!token) throw { status: 401, reason: "NO_AUTH" };
  const budget = retries != null ? retries : method === "POST" ? 0 : 1;
  return withRetry(async (attempt) => {
    const t0 = Date.now();
    const trace = (outcome) => {
      if (!debugOn()) return;
      console.debug(`[connect] ${method} ${path} → ${outcome} in ${Date.now() - t0} ms${attempt ? ` (retry ${attempt})` : ""}`);
    };
    let r;
    try {
      r = await fetchWithTimeout((u, init) => fetch(u, init), API + path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }, timeoutMs);
    } catch (e) {
      trace(e.reason);
      throw e;
    }
    trace(r.status);
    if (r.status === 204) return null;
    let text = "";
    try { text = await r.text(); } catch (e) { /* no body */ }
    if (!r.ok) {
      // parseErrorBody: the Development Mode refusal ("user may not be
      // registered") comes as plain text, not JSON.
      const err = { status: r.status, ...parseErrorBody(text) };
      // 429 carries the wait the backend asks for (seconds); cap it.
      if (r.status === 429) err.retryAfterMs = Math.min(5000, (Number(r.headers.get("Retry-After")) || 1) * 1000);
      throw err;
    }
    try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
  }, { retries: budget, delayMs: (e) => e.retryAfterMs || 1200 });
}

// ---- reads (bypass the command queue) ----

// Who is signed in, and may this account use Connect? (see spotifyAccount.js)
// Asked once per login: { kind: "premium" | "free" | "unknown", id, name } or
// { kind: "unregistered" } when the account is not on the app's allowlist.
// Resolves null when Spotify could not tell (network): asked again next time.
export function spotifyAccount() {
  if (!_account) {
    _account = apiCall("/me").then(
      (me) => classifyAccount(me, null),
      (e) => classifyAccount(null, e),
    ).then((acc) => { if (!acc) _account = null; return acc; });
  }
  return _account;
}

export async function spotifyDevices() {
  const d = await apiCall("/me/player/devices");
  return (d && d.devices) || [];
}

// Full player state: device, progress_ms, item (album.images, duration_ms),
// is_playing, shuffle_state, repeat_state. 204 (nothing active) -> null.
export async function spotifyState() {
  return apiCall("/me/player");
}

// ---- commands ----
// Every MUTATING command goes through ONE serial queue: the desktop client
// freezes when play / transfer / pause reach it while it is still switching
// context, so each command waits for the previous one to settle (or time
// out). Module-level, so it also orders commands across player remounts: the
// pause sent by a closing player cannot overtake the play of the next one.
const queue = createQueue();
export const connectBusy = () => queue.busy;

// ---- route playlist ----
// The playlist id is remembered per browser; a browser that has none finds
// the one this account already owns (the phone and the Mac share it) and
// only creates it when there is none.
async function routePlaylistId() {
  try {
    const id = localStorage.getItem(LS_ROUTE_PLAYLIST);
    if (id) return id;
  } catch (e) { /* noop */ }
  const me = await apiCall("/me");
  let found = null;
  let path = "/me/playlists?limit=50";
  for (let page = 0; path && !found && page < 20; page++) {
    const d = await apiCall(path);
    found = findRoutePlaylist(d && d.items, me && me.id);
    path = d && d.next ? d.next.replace(API, "") : null;
  }
  const pl = found || await apiCall("/me/playlists", "POST",
    { name: ROUTE_PLAYLIST_NAME, description: ROUTE_PLAYLIST_DESCRIPTION, public: false });
  try { localStorage.setItem(LS_ROUTE_PLAYLIST, pl.id); } catch (e) { /* noop */ }
  return pl.id;
}

// Rewrites the route playlist with `uris` (in order) and returns its id.
// Always written, never cached: another device may have put its own route
// in it since. A remembered playlist that is gone or no longer writable is
// forgotten and replaced, once.
async function writeRoutePlaylist(uris) {
  const t = readTokens();
  // A login from before the route playlist cannot write it: the player asks
  // for a reconnect (one click while the Spotify session is alive).
  if (!hasScope(t && t.scope, ROUTE_PLAYLIST_SCOPE)) throw { status: 403, reason: "PLAYLIST_SCOPE" };
  for (let attempt = 0; ; attempt++) {
    const id = await routePlaylistId();
    try {
      const [first = [], ...rest] = chunk(uris);
      await apiCall(`/playlists/${id}/items`, "PUT", { uris: first });
      for (const part of rest) await apiCall(`/playlists/${id}/items`, "POST", { uris: part });
      return id;
    } catch (e) {
      if (attempt > 0 || (e.status !== 403 && e.status !== 404)) throw e;
      try { localStorage.removeItem(LS_ROUTE_PLAYLIST); } catch (err) { /* noop */ }
    }
  }
}

// Raw (unqueued) commands, composed by spotifyStartOn below.
const putTransfer = (deviceId, play) =>
  apiCall("/me/player", "PUT", { device_ids: [deviceId], play }, { timeoutMs: COMMAND_TIMEOUT_MS });
const putPlayContext = (contextUri, trackUri, deviceId) =>
  apiCall("/me/player/play" + (deviceId ? `?device_id=${deviceId}` : ""), "PUT",
    { context_uri: contextUri, offset: { uri: trackUri } }, { timeoutMs: COMMAND_TIMEOUT_MS });

export function spotifyTransfer(deviceId, play = true) {
  return queue.run(() => putTransfer(deviceId, play));
}

// Start a route on `device` the way the clients tolerate it:
//   0. write the route into the route playlist — a play with a bare `uris`
//      list is acked but no longer loaded by the clients (routePlaylist.js);
//   1. if the device is not the active one, make it active with a transfer
//      WITHOUT autoplay and wait until /me/player actually reports it (the
//      backend acks the transfer before the client has finished switching);
//   2. only then play the playlist from track `offset`, with the explicit
//      device_id. Sent once: the client may swap a track for an equivalent
//      release with another id, so "is the requested uri playing?" is not a
//      reliable check, and a second play at a client still switching is
//      what freezes it.
// Firing play?device_id straight at an inactive client asks it to wake up,
// switch and load a whole queue in one shot — the sequence that hangs the
// desktop app on macOS. An already-active device (the phone in your hand)
// skips step 1: no added latency there.
export function spotifyStartOn(device, uris, offset = 0) {
  return queue.run(async () => {
    const playlistId = await writeRoutePlaylist(uris);
    if (!device.is_active) {
      await putTransfer(device.id, false);
      const seen = await waitFor(async () => {
        const c = await spotifyState();
        return c && c.device && c.device.id === device.id ? c : null;
      }, { timeoutMs: 4000, stepMs: 400 });
      // Short settle even once the switch is reported: the client is still
      // tearing down its previous context. If it never reported in time we
      // still try the explicit play — it is the best remaining shot.
      if (seen) await sleep(300);
    }
    await putPlayContext(`spotify:playlist:${playlistId}`, uris[offset] || uris[0], device.id);
  });
}

export function spotifyPause() {
  return queue.run(() => apiCall("/me/player/pause", "PUT"));
}
export function spotifyResume() {
  return queue.run(() => apiCall("/me/player/play", "PUT"));
}
export function spotifyNext() {
  return queue.run(() => apiCall("/me/player/next", "POST"));
}
export function spotifyPrevious() {
  return queue.run(() => apiCall("/me/player/previous", "POST"));
}
export function spotifySeek(ms) {
  return queue.run(() => apiCall(`/me/player/seek?position_ms=${Math.max(0, Math.round(ms))}`, "PUT"));
}
export function spotifyShuffle(state) {
  return queue.run(() => apiCall(`/me/player/shuffle?state=${state ? "true" : "false"}`, "PUT"));
}
// state: "off" | "context" | "track"
export function spotifyRepeat(state) {
  return queue.run(() => apiCall(`/me/player/repeat?state=${state}`, "PUT"));
}
