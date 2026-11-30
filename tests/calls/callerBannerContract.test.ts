// R6-CALLERBANNER contract: the REAL CallService's relayed call:state frames (no server change) carry what the page's
// caller-banner logic needs: a header ring join gives the inviter a frame with the new invitationId + inviterId, and
// decline / ring timeout give it invitationOutcome. Fed into the real CallEngine, the app gets call:ringOut and the
// caller is hung up on decline / no answer. ➕ (no ring) never produces call:ringOut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CallEngine } from "../../src/lib/calls/engine";
import { linkHarness } from "./linkRound4Harness";

function page(t: any) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, "window");
  const posted: any[] = [];
  Object.defineProperty(globalThis, "window", { configurable: true, value: { __olNativeCalls: 1, OpenLoungeNative: { postMessage: (s: string) => posted.push(JSON.parse(s)) }, addEventListener() {}, removeEventListener() {} } });
  t.after(() => { if (prev) Object.defineProperty(globalThis, "window", prev); else delete (globalThis as any).window; });
  return posted;
}

async function run(t: any, end: "decline" | "timeout" | "accept" | "none") {
  const posted = page(t);
  const h = linkHarness();
  t.after(() => h.service.dispose());
  const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return null as never;
  const e = new CallEngine() as any;
  e.meId = "a"; e.netLog = () => {}; e.diag = () => {}; e.connect = async () => {}; e.ensureCamPreview = async () => {};
  const hangups: string[] = [];
  e.req = async (ev: string, a: any) => {
    if (ev === "call:join") return h.service.joinLink(a.callId, "a", "ca", "web", true, a.ring === true);
    if (ev === "call:hangup") { hangups.push(a.callId); return h.service.hangup(a.callId, "a"); }
    return { ok: true };
  };
  const feed = async () => { await h.flush(); for (const x of h.emitted.splice(0)) if (x.userId === "a" && x.event === "call:state") e.onState(x.data); else if (x.userId === "a" && x.event === "call:peer") e.onPeer(x.data); };
  await e.joinCreatedLink(room.call, end !== "none");
  await feed();
  const inv = h.record(room.call.id).invitation;
  if (end === "decline") await h.service.decline(room.call.id, "b", inv.id);
  if (end === "timeout") { h.clock.now += 31_000; (h.service as any).timeout(room.call.id, inv.id); }
  if (end === "accept") await h.service.joinLink(room.call.id, "b", "cb", "ios", true, false);
  await feed();
  e.teardownMedia();
  return { posted, hangups, inv, e };
}

const states = (p: any[]) => p.filter((m) => m.type === "call:ringOut").map((m) => m.state);

test("real service: header ring -> ringing -> decline -> caller hung up ('Bea declined' words)", async (t) => {
  const r = await run(t, "decline");
  assert.equal(r.posted.find((m) => m.type === "call:answering").ring, true);
  assert.deepEqual(states(r.posted), ["ringing", "declined"]);
  assert.equal(r.hangups.length, 1);
  assert.equal(r.posted.filter((m) => m.type === "call:ended").at(-1).reason, "declined");
});

test("real service: header ring -> ring timeout -> caller hung up ('No answer')", async (t) => {
  const r = await run(t, "timeout");
  assert.deepEqual(states(r.posted), ["ringing", "missed"]);
  assert.equal(r.hangups.length, 1);
  assert.equal(r.e.s.endedText, "No answer");
});

test("real service: header ring -> accept -> accepted, caller stays in the room", async (t) => {
  const r = await run(t, "accept");
  assert.deepEqual(states(r.posted), ["ringing", "accepted"]);
  assert.equal(r.hangups.length, 0);
});

test("real service: ➕ middle-link join (no ring) never posts call:ringOut", async (t) => {
  const r = await run(t, "none");
  assert.equal(r.posted.find((m) => m.type === "call:answering").ring, undefined);
  assert.deepEqual(states(r.posted), []);
});
