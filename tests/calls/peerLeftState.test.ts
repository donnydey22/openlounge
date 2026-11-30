// Donny t6350u (Nov 30 2026, 7:53 AM MST): Keiko ended, but Donny's iPhone kept the full in-call screen (timer counting,
// no sign she had left). Gates R6-PL1..PL6: the remaining side shows "<name> left · waiting" (or "disconnected ·
// waiting") within 2 s for an explicit End AND for an app kill / network loss (server presence, not ICE), stays in the
// live room, flips back on rejoin, and the room closes with no call UI once both have left.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { linkHarness } from "./linkRound4Harness";
import { CallStageStatus, peerGone, statusText } from "../../src/components/calls/stageStatus";
import type { CallSnapshot } from "../../src/lib/calls/engine";
import { CALL_SILENT_MS } from "../../server/calls/service";

const tick = () => new Promise<void>((r) => setTimeout(r, 5));
type H = ReturnType<typeof linkHarness>;
const svc = (h: H) => h.service as unknown as { d: Record<string, unknown>; presenceTick(): void };
async function room(post: boolean) {
  const h = linkHarness();
  const l = await h.service.createLink("a", "b", true, post ? { post: true } : {});
  assert.ok(l.ok); if (!l.ok) throw new Error("no room");
  const id = l.call.id;
  assert.ok((await h.service.joinLink(id, "a", "ca")).ok); assert.ok((await h.service.joinLink(id, "b", "cb")).ok);
  assert.equal(h.record(id).phase, "active");
  return { h, id };
}
const peerTo = (h: H, from: number, user: string) => h.emitted.slice(from).filter((e) => e.userId === user && e.event === "call:peer");

for (const post of [true, false]) {
  const kind = post ? "posted /r/ room" : "pair ring room";
  test(`R6-PL1 ${kind}: explicit End -> the other side gets call:peer left within 2 s and stays in the live room`, async () => {
    const { h, id } = await room(post);
    try {
      const mark = h.emitted.length, t0 = Date.now();
      await h.service.hangup(id, "b"); await h.flush();
      const left = peerTo(h, mark, "a").find((e) => e.data.left === true && e.data.online === false);
      assert.ok(left, "A told B left");
      assert.ok(Date.now() - t0 < 2000, "within 2 s");
      assert.ok(h.record(id).link.joined.has("a"), "A still in the live room");
      assert.ok(!h.emitted.slice(mark).some((e) => e.userId === "a" && e.event === "call:state" && e.data.call?.phase === "ended"));
      // rejoin flips A back to connected
      const m2 = h.emitted.length;
      assert.ok((await h.service.joinLink(id, "b", "cb2")).ok); await h.flush();
      assert.ok(peerTo(h, m2, "a").some((e) => e.data.online === true), "A told B is back");
    } finally { h.service.dispose(); }
  });

  test(`R6-PL2 ${kind}: app kill (every socket closed) -> offline notice to the other side within 2 s (no sweep wait)`, async () => {
    const { h, id } = await room(post);
    try {
      const mark = h.emitted.length, t0 = Date.now();
      h.connected.delete("b"); h.service.connClosed("cb", "b");
      await tick();
      const off = peerTo(h, mark, "a").find((e) => e.data.online === false && e.data.userId === "b");
      assert.ok(off, "A told B is gone");
      assert.ok(Date.now() - t0 < 2000, "within 2 s");
      assert.ok(h.record(id).link.joined.has("a"), "A still in the room");
      // B relaunches: socket back + joins -> A told online
      h.connected.add("b");
      const m2 = h.emitted.length;
      assert.ok((await h.service.joinLink(id, "b", "cb3")).ok); svc(h).presenceTick(); await h.flush();
      assert.ok(peerTo(h, m2, "a").some((e) => e.data.online === true), "A sees B back");
    } finally { h.service.dispose(); }
  });
}

test("R6-PL3 network loss (socket open but no pongs past CALL_SILENT_MS) -> offline notice on the next presence tick", async () => {
  const { h, id } = await room(true);
  try {
    let silent = 0;
    svc(h).d.silentMs = (u: string) => (u === "b" ? silent : 0);
    const pinged: string[] = [];
    svc(h).d.pingUser = (u: string) => pinged.push(u);
    const mark = h.emitted.length;
    svc(h).presenceTick();
    assert.equal(peerTo(h, mark, "a").length, 0, "fresh pongs: nothing");
    silent = CALL_SILENT_MS + 1;
    svc(h).presenceTick();
    assert.equal(peerTo(h, mark, "a").length, 0, "a stale pong from before our first ping window never counts (no flicker at join)");
    assert.ok(pinged.includes("b"), "live-room occupants are pinged");
    h.clock.now += CALL_SILENT_MS + 1;
    svc(h).presenceTick();
    assert.ok(peerTo(h, mark, "a").some((e) => e.data.online === false), "A told B dropped");
    assert.ok(CALL_SILENT_MS <= 5000, "a few seconds, not the 10-20 s heartbeat reap");
    silent = 0;
    const m2 = h.emitted.length;
    svc(h).presenceTick();
    assert.ok(peerTo(h, m2, "a").some((e) => e.data.online === true), "pongs back -> A told B is back");
    assert.ok(h.record(id).link.joined.has("b") && h.record(id).link.joined.has("a"));
  } finally { h.service.dispose(); }
});

test("R6-PL4 both leave -> the room session closes (no occupant, one completed card)", async () => {
  const { h, id } = await room(true);
  try {
    const cards = h.messages.length;
    await h.service.hangup(id, "b"); await h.service.hangup(id, "a"); await h.flush();
    assert.equal(h.record(id)?.link?.joined.size ?? 0, 0);
    assert.equal(h.messages.slice(cards).filter((m) => m.id === id && m.outcome === "completed").length, 1);
  } finally { h.service.dispose(); }
});

const base = (patch: Partial<CallSnapshot>): CallSnapshot => ({
  call: { id: "L1", callerId: "a", calleeId: "b", video: true, phase: "active", link: true,
    createdAt: 0, answeredAt: 1, endedAt: null, outcome: null, expiresAt: 0,
    caller: { id: "a", name: "Donny Dey", color: "#000", photoUrl: null },
    callee: { id: "b", name: "Keiko 🦋", color: "#000", photoUrl: null } },
  role: "caller", ui: "active", minimized: false, muted: false, camOn: true, facing: "user",
  remoteCam: false, remoteMuted: false, speaker: true, speakerSupported: true, route: null, routes: [],
  routeSwitchable: true, routeNotice: null, quality: "excellent", reconnecting: false,
  peerReconnecting: false, peerPresent: true, peerLeft: false, peerDropped: false, remoteFrame: true,
  connectedAt: Date.now() - 190_000, endedText: null, canRetry: false, endedVideo: false,
  error: null, needsGesture: false, videoInvite: false, nativeAudio: false, nativeVideo: false,
  elsewhere: null, v: 0, ...patch,
} as CallSnapshot);

test("R6-PL5 UI: left / dropped = '<name> left · waiting' / 'disconnected · waiting', no timer, dimmed; rejoin = timer back", () => {
  assert.match(statusText(base({ remoteFrame: true, remoteCam: false })), /^\d+:\d\d$/, "in call: timer");
  const left = base({ peerPresent: false, peerLeft: true, remoteFrame: false });
  assert.equal(statusText(left), "Keiko left · waiting");
  assert.equal(peerGone(left), "left");
  const dropped = base({ peerPresent: false, peerDropped: true, remoteFrame: false });
  assert.equal(statusText(dropped), "Keiko disconnected · waiting");
  assert.equal(peerGone(dropped), "dropped");
  for (const s of [left, dropped]) assert.doesNotMatch(renderToStaticMarkup(React.createElement(CallStageStatus, { s })), /\d+:\d\d/, "timer stopped");
  assert.equal(peerGone(base({})), null, "rejoined: not gone");
  assert.match(statusText(base({ peerPresent: true, peerLeft: false, peerDropped: false, remoteFrame: true })), /^\d+:\d\d$/);
});

test("R6-PL6 static: engine maps call:peer offline->peerDropped, the overlay dims via peerGone, server runs a presence tick", () => {
  const root = path.resolve(__dirname, "../..");
  const eng = fs.readFileSync(path.join(root, "src/lib/calls/engine.ts"), "utf8");
  assert.match(eng, /peerDropped: d\.left !== true/);
  const ov = fs.readFileSync(path.join(root, "src/components/calls/CallOverlay.tsx"), "utf8");
  assert.match(ov, /peerGone\(s\) && "opacity-50 grayscale"/);
  const sv = fs.readFileSync(path.join(root, "server/calls/service.ts"), "utf8");
  assert.match(sv, /this\.presenceTimer = setInterval\(\(\) => this\.presenceTick\(\), CALL_PRESENCE_MS\)/);
  assert.match(sv, /connClosed[\s\S]{0,600}this\.linkPresence\(c, this\.now\(\)\)/);
});
