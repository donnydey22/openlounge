// Donny t6315u/t6316u/t6317u (Nov 29 2026, IPA 149 real-phone test): the DM header VIDEO caller gets the same
// FaceTime-style drop-down banner the callee gets, over the chat, while its leg waits silently in the pre-seeded room;
// no call screen until the other person accepts and both are in the room; decline / no answer ends the call.
// Page side: call:answering carries ring:true only for the header video tap, call:ringOut reports the ring outcome,
// and a declined / unanswered header ring hangs this caller up. ➕ / shared-link joins never carry ring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CallEngine } from "../../src/lib/calls/engine";

const NOW = Date.now();
const room = (over: Record<string, unknown> = {}) => ({
  id: "L1", callerId: "a", calleeId: "b", video: true, phase: "calling", link: true, createdAt: NOW - 1000,
  answeredAt: null, endedAt: null, outcome: null, expiresAt: 0, sessionSeq: 1,
  invitationId: "old", inviterId: "b", inviteeId: "a", invitationOutcome: "completed",
  caller: { id: "a", name: "Donny Dey", color: "#000", photoUrl: null }, callee: { id: "b", name: "Keiko Tanaka", color: "#000", photoUrl: null },
  ...over,
});

function harness(t: any, join: (args: any) => any) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const posted: any[] = [];
  const reqs: { ev: string; args: any }[] = [];
  const window = { __olNativeCalls: 1, OpenLoungeNative: { postMessage: (s: string) => posted.push(JSON.parse(s)) }, addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  t.after(() => { if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow); else delete (globalThis as any).window; });
  const e = new CallEngine() as any;
  e.meId = "a"; e.netLog = () => {}; e.diag = () => {};
  e.connect = async () => {}; e.ensureCamPreview = async () => {};
  e.req = async (ev: string, args: any) => { reqs.push({ ev, args }); return ev === "call:join" ? join(args) : { ok: true }; };
  return { e, posted, reqs, msgs: (type: string) => posted.filter((m) => m.type === type) };
}

const media = { provider: "p2p", url: "wss://m", token: "t" };
const ringing = room({ invitationId: "i9", inviterId: "a", inviteeId: "b", invitationOutcome: null });

test("header video: call:answering carries ring:true and the server-confirmed ring is reported as ringing", async (t) => {
  const { e, msgs, reqs } = harness(t, () => ({ ok: true, call: ringing, media }));
  assert.equal(await e.joinCreatedLink(room(), true), true);
  assert.equal(reqs.find((r) => r.ev === "call:join")!.args.ring, true);
  assert.equal(msgs("call:answering")[0].ring, true);
  assert.deepEqual(msgs("call:ringOut").map((m) => [m.state, m.invitationId]), [["ringing", "i9"]]);
  e.teardownMedia();
});

test("➕ middle / shared link joins never carry ring and never post call:ringOut", async (t) => {
  const { e, msgs } = harness(t, () => ({ ok: true, call: room(), media }));
  assert.equal(await e.joinCreatedLink(room(), false), true);
  assert.equal(msgs("call:answering")[0].ring, undefined);
  e.onState({ call: ringing }); // even a ring started by someone else later is not this tap's
  assert.equal(msgs("call:ringOut").length, 0);
  e.teardownMedia();
});

test("no ring started (peer already in the room / ring not delivered): the app is told 'none' and shows the room", async (t) => {
  for (const reply of [{ ok: true, call: room(), media }, { ok: true, call: ringing, media, ringFailed: true }]) {
    const { e, msgs } = harness(t, () => reply);
    await e.joinCreatedLink(room(), true);
    assert.deepEqual(msgs("call:ringOut").map((m) => m.state), ["none"]);
    e.teardownMedia();
  }
});

test("accept: ringOut accepted, the call stays up (the room UI follows the server's in_room frame)", async (t) => {
  const { e, msgs, reqs } = harness(t, () => ({ ok: true, call: ringing, media }));
  await e.joinCreatedLink(room(), true);
  e.onState({ call: { ...ringing, invitationOutcome: "completed" } });
  assert.deepEqual(msgs("call:ringOut").map((m) => m.state), ["ringing", "accepted"]);
  assert.equal(reqs.filter((r) => r.ev === "call:hangup").length, 0);
  assert.equal(msgs("call:ended").length, 0);
  assert.equal(e.s.ui, "connecting");
  e.teardownMedia();
});

for (const [outcome, text] of [["missed", "No answer"], ["declined", "Keiko declined"]] as const) {
  test(`ring ${outcome} before the other person is in the room ends the caller's call ("${text}")`, async (t) => {
    const { e, msgs, reqs } = harness(t, () => ({ ok: true, call: ringing, media }));
    await e.joinCreatedLink(room(), true);
    e.onState({ call: { ...ringing, invitationOutcome: outcome } });
    assert.deepEqual(msgs("call:ringOut").map((m) => m.state), ["ringing", outcome]);
    assert.equal(reqs.filter((r) => r.ev === "call:hangup").length, 1);
    const ended = msgs("call:ended");
    assert.equal(ended.length, 1);
    assert.equal(ended[0].reason, outcome);
    assert.equal(e.s.endedText, text);
    e.teardownMedia();
  });
}

test("a stale settled invitation (earlier generation) never ends or confirms this tap's ring", async (t) => {
  const { e, msgs, reqs } = harness(t, () => new Promise(() => {})); // join still in flight
  void e.joinCreatedLink(room(), true);
  await new Promise((r) => setImmediate(r));
  e.onState({ call: room({ invitationId: "old", inviterId: "a", invitationOutcome: "missed" }) });
  assert.equal(msgs("call:ringOut").length, 0);
  assert.equal(reqs.filter((r) => r.ev === "call:hangup").length, 0);
  e.onState({ call: ringing }); // the new ring's frame can beat the join reply
  e.onState({ call: { ...ringing, invitationId: "other", invitationOutcome: "missed" } });
  assert.deepEqual(msgs("call:ringOut").map((m) => m.state), ["ringing"]);
  e.teardownMedia();
});

test("caller cancel from the banner is the ordinary hangup: the server ends the invitation as cancelled", async (t) => {
  const { e, reqs, msgs } = harness(t, () => ({ ok: true, call: ringing, media }));
  await e.joinCreatedLink(room(), true);
  await e.hangup("native");
  assert.equal(reqs.filter((r) => r.ev === "call:hangup").length, 1);
  e.onState({ call: { ...ringing, invitationOutcome: "cancelled" } });
  assert.deepEqual(msgs("call:ringOut").map((m) => m.state), ["ringing"]);
  e.teardownMedia();
});

// Donny t6318u: the caller hears a ringback while the banner rings; accept / decline / no answer / cancel stop it.
import { ringing as toneRinging, stopTones } from "../../src/lib/calls/tones";
test("caller ringback rings with the banner and stops on accept / decline / no answer / cancel", async (t) => {
  t.after(() => stopTones());
  const ends: [string, (e: any) => unknown][] = [
    ["accepted", (e) => e.onState({ call: { ...ringing, invitationOutcome: "completed" } })],
    ["accepted (peer joined)", (e) => e.onPeer({ callId: "L1", userId: "b", online: true })],
    ["declined", (e) => e.onState({ call: { ...ringing, invitationOutcome: "declined" } })],
    ["missed", (e) => e.onState({ call: { ...ringing, invitationOutcome: "missed" } })],
    ["cancel", (e) => e.hangup("native")],
  ];
  for (const [name, end] of ends) {
    const { e } = harness(t, () => ({ ok: true, call: ringing, media }));
    await e.joinCreatedLink(room(), true);
    assert.equal(toneRinging(), "outgoing", `${name}: ringback while ringing`);
    await end(e);
    assert.notEqual(toneRinging(), "outgoing", `${name}: ringback stopped`);
    e.teardownMedia();
    stopTones();
  }
  // ➕ / shared link: no ring, no ringback
  const { e } = harness(t, () => ({ ok: true, call: room(), media }));
  await e.joinCreatedLink(room(), false);
  assert.equal(toneRinging(), null);
  e.teardownMedia();
});
