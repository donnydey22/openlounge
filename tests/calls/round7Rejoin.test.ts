// Round 7 (Donny t6357u): an app whose own leg died rejoins the same link room — a refused re-join (the server still held
// the dead leg: server-error / slot taken) is retried, the rejoin reads "Reconnecting…" (never a first-join state), and a
// native minimize lets the page render the app under the native floating window.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CallEngine } from "../../src/lib/calls/engine";

const LINK = { id: "L1", callerId: "u_a", calleeId: "u_b", phase: "active", video: true, link: { expiresAt: Date.now() + 600_000 }, caller: { name: "Donny" }, callee: { name: "Keiko" } };

function engine() {
  const e = new CallEngine() as any;
  e.meId = "u_a";
  e.socket = { on() {}, off() {}, request: () => Promise.resolve({ ok: true }) };
  e.netLog = () => {};
  e.diag = () => {};
  e.connect = async () => {};
  return e;
}

test("R7-RJ1 native join refusals while the server holds the dead leg are retryable for a link room", () => {
  for (const r of ["network:olcall:server-error", "network:olcall:slot taken", "call full", "network:olcall:ws-closed", "network:olcall:ws-failure-before-media", "network:olcall:connect-timeout"]) {
    assert.equal(CallEngine.retryableNativeFailure(r), true, r);
  }
  for (const r of ["permission-denied", "audio:avaudiosession:-50", "unsupported-media", "native-create-failed"]) {
    assert.equal(CallEngine.retryableNativeFailure(r), false, r);
  }
});

test("R7-RJ2 a link retry after media was up is a rejoin: reconnecting, not a first join", () => {
  const e = engine();
  e.s = { ...e.s, call: LINK, ui: "active" };
  e.linkHadMedia = true;
  e.nativeConnected = false;
  e.scheduleLinkRetry("L1");
  assert.equal(e.s.ui, "connecting");
  assert.equal(e.s.reconnecting, true);
  e.clearLinkRetry?.();
  if (e.linkRetryTimer) clearTimeout(e.linkRetryTimer);
  const f = engine();
  f.s = { ...f.s, call: LINK, ui: "connecting" };
  f.linkHadMedia = false;
  f.scheduleLinkRetry("L1");
  assert.equal(f.s.reconnecting, false, "first join keeps its own words");
  if (f.linkRetryTimer) clearTimeout(f.linkRetryTimer);
});

test("R7-MIN1 native minimize: page steps aside (no web mini window, no transparent full-screen stage)", () => {
  const e = engine();
  e.s = { ...e.s, call: LINK, ui: "active", nativeVideo: true, camOn: true, remoteCam: true };
  e.minimize(true, true);
  assert.equal(e.s.minimized, true);
  assert.equal(e.s.miniNative, true);
  e.minimize(false, true);
  assert.equal(e.s.minimized, false);
  assert.equal(e.s.miniNative, false);
  const overlay = readFileSync(new URL("../../src/components/calls/CallOverlay.tsx", import.meta.url), "utf8");
  assert.match(overlay, /s\.minimized && s\.miniNative[^\n]*return null/);
  const provider = readFileSync(new URL("../../src/components/calls/CallProvider.tsx", import.meta.url), "utf8");
  assert.match(provider, /d\.type === "call:minimize"[^\n]*e_\.minimize\(d\.on, true\)/);
  // nativeFullscreen already requires !s.minimized: a minimized page renders the app shell
  assert.match(provider, /nativeFullscreen = s\.nativeVideo && !s\.minimized/);
});

test("R7-LINK1 a posted unique room card shows its link and a copy/share button; the post copies it", async () => {
  const { postedRoomLink } = await import("../../src/components/calls/CallMessageRow");
  assert.equal(postedRoomLink({ url: "https://openlounge.app/r/tau-txqe-gej", outcome: "pending" }), "openlounge.app/r/tau-txqe-gej");
  assert.equal(postedRoomLink({ url: "https://openlounge.app/r/tau-txqe-gej", outcome: "completed" }), null, "an ended room has no join link");
  assert.equal(postedRoomLink({ url: "https://openlounge.app/r/tau-txqe-gej", outcome: "pending", roomRevoked: true }), null);
  assert.equal(postedRoomLink({ url: "https://openlounge.app/call/5b0c7f3e-uuid", outcome: "pending" }), null, "the pair's canonical room card is unchanged");
  const row = readFileSync(new URL("../../src/components/calls/CallMessageRow.tsx", import.meta.url), "utf8");
  assert.match(row, /data-testid="call-msg-link"/);
  assert.match(row, /data-testid="call-msg-share"[\s\S]*|copyText\(u\)\.then\(\(\) => shareLink/);
  const dm = readFileSync(new URL("../../src/components/chat/DmThread.tsx", import.meta.url), "utf8");
  const post = dm.slice(dm.indexOf("const postCallLink"), dm.indexOf("const createCallLink"));
  assert.match(post, /copyNativeText\(r\.url\)/);
  assert.match(post, /Link posted/);
  assert.doesNotMatch(post, /openFromLink|joinLink|accept\(/, "posting still never joins");
});
