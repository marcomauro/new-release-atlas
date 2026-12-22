import test from "node:test";
import assert from "node:assert/strict";
import { classifyAccount, isUnregisteredError, parseErrorBody } from "../src/spotifyAccount.js";

test("classifyAccount: a 403 on /me means the account is not on the allowlist", () => {
  assert.deepEqual(classifyAccount(null, { status: 403 }), { kind: "unregistered" });
});

test("classifyAccount: other errors say nothing about the account", () => {
  assert.equal(classifyAccount(null, { status: 0, reason: "TIMEOUT" }), null);
  assert.equal(classifyAccount(null, { status: 503 }), null);
  assert.equal(classifyAccount(null, { status: 401, reason: "NO_AUTH" }), null);
  assert.equal(classifyAccount(null, null), null);
});

test("classifyAccount: premium vs free, with a display name", () => {
  assert.deepEqual(
    classifyAccount({ id: "u1", display_name: "Ada", product: "premium" }),
    { kind: "premium", id: "u1", name: "Ada" },
  );
  assert.deepEqual(
    classifyAccount({ id: "u2", product: "free" }),
    { kind: "free", id: "u2", name: "u2" },
  );
  // No product field (no user-read-private scope): unknown, not "free".
  assert.equal(classifyAccount({ id: "u3" }).kind, "unknown");
});

test("isUnregisteredError matches the Development Mode refusal only", () => {
  const msg = "Check settings on developer.spotify.com/dashboard, the user may not be registered.";
  assert.equal(isUnregisteredError({ status: 403, message: msg }), true);
  assert.equal(isUnregisteredError({ status: 403, message: "Player command failed: Premium required", reason: "PREMIUM_REQUIRED" }), false);
  assert.equal(isUnregisteredError({ status: 401, message: msg }), false);
  assert.equal(isUnregisteredError(null), false);
});

test("parseErrorBody reads JSON errors and keeps plain text", () => {
  assert.deepEqual(
    parseErrorBody('{"error":{"status":403,"message":"Premium required","reason":"PREMIUM_REQUIRED"}}'),
    { reason: "PREMIUM_REQUIRED", message: "Premium required" },
  );
  assert.deepEqual(
    parseErrorBody("Check settings on developer.spotify.com/dashboard, the user may not be registered."),
    { reason: undefined, message: "Check settings on developer.spotify.com/dashboard, the user may not be registered." },
  );
  assert.deepEqual(parseErrorBody('{"error":"invalid_grant"}'), { reason: undefined, message: "invalid_grant" });
  assert.deepEqual(parseErrorBody(""), { reason: undefined, message: undefined });
});
