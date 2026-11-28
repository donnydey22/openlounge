import { test } from "node:test";
import assert from "node:assert/strict";
import { CallEngine } from "../../src/lib/calls/engine";

const LINK = { id: "L1", callerId: "a", calleeId: "b", phase: "calling", video: true, link: true,
  createdAt: 0, answeredAt: null, endedAt: null, outcome: null, expiresAt: 0,
  caller: { id: "a", name: "Alex", color: "#000", photoUrl: null },
  callee: { id: "b", name: "Sam", color: "#000", photoUrl: null } };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function rig(request: (data: any) => Promise<any>) {
  const e = new CallEngine() as any;
  e.meId = "a"; e.socket = { request: (_ev: string, data: any) => request(data), emit() {} };
  e.netLog = () => {}; e.diag = () => {};
  e.set({ ...e.s, call: LINK, role: "caller", ui: "connecting" });
  return e;
}

test("ws-closed-before-media retries with fresh call:get media and reaches media without Call ended", async (t) => {
  const previous = CallEngine.LINK_RETRY_DELAYS_MS;
  (CallEngine as any).LINK_RETRY_DELAYS_MS = [5, 10, 20];
  t.after(() => { (CallEngine as any).LINK_RETRY_DELAYS_MS = previous; });
  const gets: any[] = []; let connects = 0; let hangups = 0;
  const e = rig(async (data) => { gets.push(data); return { ok: true, call: LINK, media: { provider: "olcall", url: "wss://x", token: `fresh-${gets.length}` } }; });
  e.hangup = async () => { hangups++; };
  e.connect = async () => { connects++; e.rtc = { state: "media-running", close() {} }; };
  e.scheduleLinkRetry("L1"); // OlcallSignaling's pre-joined close callback enters here
  await sleep(30);
  assert.equal(gets.length, 1); assert.equal(gets[0].refreshMedia, true);
  assert.equal(connects, 1); assert.equal(hangups, 0);
  assert.equal(e.s.ui, "connecting");
  assert.notEqual(e.s.ui, "ended");
  assert.equal(e.media.token, "fresh-1");
  e.scheduleLinkRetry("L1"); // a close after media is not this retry path
  await sleep(30);
  assert.equal(gets.length, 1);
  e.teardownMedia();
});

test("fresh-media recovery is bounded at three silent retries", async (t) => {
  const previous = CallEngine.LINK_RETRY_DELAYS_MS;
  (CallEngine as any).LINK_RETRY_DELAYS_MS = [5, 10, 20];
  t.after(() => { (CallEngine as any).LINK_RETRY_DELAYS_MS = previous; });
  let gets = 0; let hangups = 0;
  const e = rig(async () => { gets++; return { ok: false, error: "No connection" }; });
  e.hangup = async () => { hangups++; e.set({ ui: "ended" }); };
  e.scheduleLinkRetry("L1");
  await sleep(80);
  assert.equal(gets, 3); assert.equal(hangups, 1);
  assert.equal(e.s.ui, "ended");
});
