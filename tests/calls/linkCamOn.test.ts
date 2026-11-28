// Every durable-room entry starts camera + microphone on. Meet-style in-room controls still change them after entry;
// a denied or missing camera degrades to an avatar tile while the audio join continues.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CallEngine } from "../../src/lib/calls/engine";

const LINK = { id: "L1", callerId: "u_a", calleeId: "u_b", phase: "calling", video: true, link: { expiresAt: 0 }, caller: { name: "Sam" }, callee: { name: "Jordan" } };
const MEDIA = { url: "wss://x", token: "t" };

function engine(cam: "ok" | "denied" = "ok") {
  const e = new CallEngine() as any;
  e.meId = "u_b";
  e.socket = { on() {}, off() {}, request: (ev: string) => Promise.resolve(ev === "call:get" ? { ok: true, call: LINK } : { ok: true, call: LINK, media: MEDIA }) };
  e.netLog = () => {};
  e.diag = () => {};
  e.connect = async () => {};
  e.attachRawVideo = () => {};
  e.ensureCamPreview = async () => {
    if (cam === "ok") return (e.set({ camOn: true }), {});
    e.set({ camOn: false, error: "Camera unavailable. Continuing with audio." });
    return null;
  };
  return e;
}

test("opening a link joins immediately with camera + mic on and no prejoin", async () => {
  const e = engine();
  const r = await e.openFromLink("L1", false);
  assert.deepEqual(r, { peerId: "u_a", ended: false });
  assert.equal(e.s.ui, "connecting");
  assert.equal(e.s.camOn, true);
  assert.equal(e.s.muted, false);
});

test("Meet-style controls still mute and stop the camera after direct entry", async () => {
  const e = engine();
  await e.openFromLink("L1", false);
  await e.toggleMute();
  await e.toggleCam();
  assert.equal(e.s.camOn, false);
  assert.equal(e.s.muted, true);
  assert.equal(e.s.ui, "connecting", "local media toggles do not leave the durable room");
});

test("creator entry and canonical-link entry use the same camera + mic defaults", async () => {
  const e = engine();
  assert.equal(await e.joinCreatedLink(LINK), true);
  assert.equal(e.s.ui, "connecting");
  assert.equal(e.s.camOn, true);
  assert.equal(e.s.muted, false);
});

test("ordinary link joins send ring=false and only explicit header entry sends ring=true", async () => {
  const e = engine();
  const joins: any[] = [];
  e.socket.request = (ev: string, data: any) => {
    if (ev === "call:join") joins.push(data);
    return Promise.resolve(ev === "call:get" ? { ok: true, call: LINK } : { ok: true, call: LINK, media: MEDIA });
  };
  assert.equal(await e.joinCreatedLink(LINK), true);
  assert.equal((await e.openFromLink("L1", false)).ended, false);
  assert.equal(await e.joinPeerLink("u_a"), true);
  assert.equal(await e.joinCreatedLink(LINK, true), true);
  assert.deepEqual(joins.map((j) => j.ring), [false, false, false, true]);
});

test("camera denied during direct entry: audio join continues with the avatar fallback", async () => {
  const e = engine("denied");
  const r = await e.openFromLink("L1", false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(r.ended, false);
  assert.equal(e.s.ui, "connecting");
  assert.equal(e.s.camOn, false);
  assert.equal(e.s.muted, false);
  assert.equal(e.s.error, "Camera unavailable. Continuing with audio.");
});

test("browser camera opens once: direct entry and connect() share one getUserMedia", async () => {
  const e = new CallEngine() as any;
  let opens = 0;
  e.openCam = () => { opens++; return new Promise((r) => setTimeout(() => { e.camTrack = { id: "t" }; r(e.camTrack); }, 20)); };
  const [t1, t2] = await Promise.all([e.ensureCamPreview(), e.ensureCamPreview()]);
  assert.equal(opens, 1);
  assert.equal(t1, t2);
  assert.equal(await e.ensureCamPreview(), t1);
  assert.equal(opens, 1);
});
