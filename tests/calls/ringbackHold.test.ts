// Round 6 B (Donny t6339u, Nov 30 2026): the iPhone caller of a header ring heard NO ringback ("Keiko 🦋 Ringing…"
// silent). 05:43 MST call log: page ring-start 02.266 -> native VoiceChat session active 02.886 -> voice engine 03.442 ->
// her answer 13.2: the app's call audio session silenced the page tone for the whole ring. Fix: on the iPhone app the
// page joins the room at the tap (banner + server ring unchanged) but starts native media only when the ring settles;
// the app plays the marimba itself (window.__olNativeRingback = 2). Android / browsers unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CallEngine } from "../../src/lib/calls/engine";

const NOW = Date.now();
const room = (over: Record<string, unknown> = {}) => ({
  id: "L1", callerId: "a", calleeId: "b", video: true, phase: "calling", link: true, createdAt: NOW - 1000,
  answeredAt: null, endedAt: null, outcome: null, expiresAt: 0, sessionSeq: 1,
  invitationId: "old", inviterId: "b", inviteeId: "a", invitationOutcome: "completed",
  caller: { id: "a", name: "Donny Dey", color: "#000", photoUrl: null }, callee: { id: "b", name: "Keiko Tanaka", color: "#000", photoUrl: null },
  ...over,
});
const media = { provider: "p2p", url: "wss://m", token: "t" };
const ringing = room({ invitationId: "i9", inviterId: "a", inviteeId: "b", invitationOutcome: null });

function harness(t: any, platform: "ios" | "android" | null, join: () => any) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, "window");
  const posted: any[] = [];
  const bridge = platform
    ? { getPlatform: () => platform, platform, capabilities: ["nativeMedia", "rtcP2P", "ol-rc-v1"], nativeMedia: async () => ({}), msReply() {}, postMessage: (s: string) => { posted.push(JSON.parse(s)); return true; } }
    : undefined;
  const window = { __olNativeCalls: platform ? 1 : undefined, OpenLoungeNative: bridge, addEventListener() {}, removeEventListener() {}, location: { href: "https://openlounge.app/" } };
  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  t.after(() => { if (prev) Object.defineProperty(globalThis, "window", prev); else delete (globalThis as any).window; });
  const e = new CallEngine() as any;
  e.meId = "a"; e.netLog = () => {}; e.diag = () => {};
  let connects = 0;
  e.connect = async () => { connects++; }; e.ensureCamPreview = async () => {};
  e.req = async (ev: string) => (ev === "call:join" ? join() : { ok: true });
  return { e, posted, connects: () => connects };
}
const tick = () => new Promise((r) => setImmediate(r));

test("R6-B1 iPhone header ring: media held while it rings, started the moment she accepts", async (t) => {
  const { e, connects } = harness(t, "ios", () => ({ ok: true, call: ringing, media }));
  assert.equal(await e.joinCreatedLink(room(), true), true);
  await tick();
  assert.equal(connects(), 0, "no native media (no VoiceChat session) while the ringback plays");
  assert.ok(e.ringConnectHold);
  e.onState({ call: { ...ringing, invitationOutcome: "completed", phase: "active" } });
  await tick();
  assert.equal(connects(), 1, "accept -> media starts");
  assert.equal(e.ringConnectHold, null);
  e.teardownMedia();
});

test("R6-B2 iPhone: cancel / decline / no answer clear the hold without starting media; the ring window releases it", async (t) => {
  for (const outcome of ["declined", "missed"]) {
    const { e, connects } = harness(t, "ios", () => ({ ok: true, call: ringing, media }));
    await e.joinCreatedLink(room(), true);
    e.onState({ call: { ...ringing, invitationOutcome: outcome } });
    await tick();
    assert.equal(connects(), 0, outcome + ": the caller is hung up, no media");
    assert.equal(e.ringConnectHold, null);
  }
  const { e, connects } = harness(t, "ios", () => ({ ok: true, call: ringing, media }));
  await e.joinCreatedLink(room(), true);
  e.teardownMedia(); // End on the banner
  await tick();
  assert.equal(connects(), 0); assert.equal(e.ringConnectHold, null);
  const w = harness(t, "ios", () => ({ ok: true, call: ringing, media }));
  await w.e.joinCreatedLink(room(), true);
  w.e.releaseRingConnect("L1", "window");
  await tick();
  assert.equal(w.connects(), 1, "the ring window bound releases a hold no outcome frame ended");
  w.e.teardownMedia();
});

test("R6-B3 no hold when no ring started (peer already here), for Android, browsers and every non-ring join", async (t) => {
  const cases: [("ios" | "android" | null), boolean, any][] = [
    ["ios", true, { ok: true, call: room(), media }], // 'none': she is already in the room
    ["ios", false, { ok: true, call: room(), media }], // card / ➕ / shared link
    ["android", true, { ok: true, call: ringing, media }],
    [null, true, { ok: true, call: ringing, media }],
  ];
  for (const [p, ring, reply] of cases) {
    const { e, connects } = harness(t, p, () => reply);
    await e.joinCreatedLink(room(), ring);
    await tick();
    assert.equal(connects(), 1, `${p} ring=${ring}: media at the tap (unchanged)`);
    e.teardownMedia();
  }
});

test("R6-B4 caller ringback is Open Lounge's marimba everywhere (web file from the app ringer; iOS + Android native)", () => {
  const t = readFileSync("src/lib/calls/tones.ts", "utf8");
  assert.match(t, /RINGBACK_URL = "\/sounds\/ol_ringback_marimba\.mp3"/);
  assert.match(t, /kind === "outgoing" \? new URL\(RINGBACK_URL/);
  assert.ok(readFileSync("public/sounds/ol_ringback_marimba.mp3").length > 200_000, "40 s marimba");
});
