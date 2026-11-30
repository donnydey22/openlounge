// Donny t6349u (Nov 30 2026) MINIMIZE: a live Open Lounge room (audio or video) minimizes into a floating, draggable
// mini window; tapping it restores the full room; media keeps flowing while minimized (display only). Registry gate
// R6-MIN (web; Android PiP + iOS mini window gates live in their repos).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CallEngine } from "../../src/lib/calls/engine";

function live(ui: "connecting" | "active" | "incoming" | "ended") {
  const e = new CallEngine() as any;
  const media: string[] = [];
  e.netLog = () => {}; e.diag = () => {};
  e.teardownMedia = () => media.push("teardown");
  e.req = async (n: string) => { media.push(`req:${n}`); return { ok: true }; };
  e.olSig = { hangup: () => media.push("olSig.hangup"), close: () => media.push("olSig.close") };
  const remote = { id: "remote-video", readyState: "live" };
  e.remoteVideo = remote;
  e.set({ call: { id: "r1", link: true, callerId: "a", calleeId: "b", caller: { id: "a", name: "A" }, callee: { id: "b", name: "Keiko" } }, role: "caller", ui, remoteCam: true });
  return { e, media, remote };
}

test("R6-MIN minimize / restore is display only: no media call, the remote track stays, the call stays live", () => {
  for (const ui of ["connecting", "active"] as const) {
    const { e, media, remote } = live(ui);
    e.minimize(true);
    assert.equal(e.snapshot().minimized, true); assert.equal(e.snapshot().ui, ui); assert.equal(e.snapshot().call.id, "r1");
    e.minimize(false);
    assert.equal(e.snapshot().minimized, false);
    assert.deepEqual(media, [], "minimize/restore never touches media or the server");
    assert.equal(e.remoteVideo, remote, "remote video track kept");
  }
});

test("R6-MIN only a live room minimizes (ring / end card do not)", () => {
  for (const ui of ["incoming", "ended"] as const) { const { e } = live(ui); e.minimize(true); assert.equal(e.snapshot().minimized, false); }
});

test("R6-MIN the mini window borrows the remote video feed and restores on tap; full screen gives it back", () => {
  const mini = readFileSync("src/components/calls/CallMiniWindow.tsx", "utf8");
  assert.match(mini, /callEngine\.attachVideo\("remote", el\)/);
  assert.match(mini, /callEngine\.minimize\(false\)/);
  assert.match(mini, /data-testid="call-mini-window"/);
  const overlay = readFileSync("src/components/calls/CallOverlay.tsx", "utf8");
  assert.match(overlay, /if \(s\.minimized && \(s\.ui === "connecting" \|\| s\.ui === "active"\)\) return <CallMiniWindow s=\{s\} \/>/);
  assert.match(overlay, /onClick=\{\(\) => callEngine\.minimize\(true\)\}/);
  // attachVideo keeps one element set per feed: the mini tile and the big tile hand the same remote track over
  const e = new CallEngine() as any; const t = { kind: "video" };
  e.remoteVideo = t; e.attachRawVideo = (els: any[], tr: any) => els.forEach((el) => (el.srcObject = tr));
  const big = { srcObject: null as any }, small = { srcObject: null as any };
  e.attachVideo("remote", big); e.attachVideo("remote", null); e.attachVideo("remote", small);
  assert.equal(small.srcObject, t); assert.equal(big.srcObject, null);
});
