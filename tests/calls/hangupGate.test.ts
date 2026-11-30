// Donny t6349u (Nov 30 2026): ending is instant on every platform — no gate, no delay, no leftover call UI.
// Replaces the Nov 19 hang-up gate (Connecting blocked End; CONNECTING_ESCAPE_MS) which is deleted.
// Registry gate R6-END: a person's End leaves 0 call UI within 500 ms (here: in the same tick), the UI goes before
// the media release, and the native shells get call:ended at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CallEngine } from "../../src/lib/calls/engine";

function engine(ui: string, link = true) {
  const e = new CallEngine() as any;
  const emitted: { ev: string; source?: string }[] = [];
  const reqs: string[] = [];
  const order: string[] = [];
  e.socket = { emit: (_n: string, d: { ev: string; source?: string }) => emitted.push(d), request: async (n: string) => { reqs.push(n); return { ok: true }; } };
  e.req = async (n: string) => { reqs.push(n); order.push(`req:${n}`); return { ok: true }; };
  e.netLog = () => {};
  e.teardownMedia = () => order.push(`media:${e.s.ui ?? "none"}`);
  e.set({ call: { id: "c1", link, callerId: "a", calleeId: "b", caller: { name: "a" }, callee: { name: "b" } }, role: "caller", ui });
  return { e, emitted, reqs, order };
}

for (const ui of ["connecting", "active"] as const) for (const source of ["button", "native"] as const) {
  test(`R6-END ${ui}/${source}: End is never blocked; 0 call UI immediately; UI cleared before media`, async () => {
    const { e, reqs, order } = engine(ui);
    assert.equal(e.hangupAllowed(), true);
    const t0 = Date.now();
    const p = e.hangup(source);
    // synchronously after the tap: no call, no ui, no minimized window
    assert.equal(e.snapshot().ui, null); assert.equal(e.snapshot().call, null); assert.equal(e.snapshot().minimized, false);
    await p;
    assert.ok(Date.now() - t0 < 500);
    assert.deepEqual(reqs, ["call:hangup"]);
    assert.equal(order.find((o) => o.startsWith("media:")), "media:none", "media released after the UI is gone");
    assert.equal(e.endTimer, null, "no lingering end card timer");
  });
}

test("R6-END minimized room: End from anywhere clears the mini window too", async () => {
  const { e } = engine("active");
  e.minimize(true); assert.equal(e.snapshot().minimized, true);
  await e.hangup("native");
  assert.equal(e.snapshot().ui, null); assert.equal(e.snapshot().minimized, false);
});

test("R6-END remote normal end (not a retry outcome): no 'Call ended' card, UI first", () => {
  const { e, order } = engine("active");
  e.endWith(e.s.call, "Call ended · 0:05", false, false);
  assert.equal(e.snapshot().ui, null);
  assert.equal(order[0], "media:none");
});

test("Failure paths still end the call with a short notice", async () => {
  const { e, reqs } = engine("connecting");
  await e.hangup("failure");
  assert.deepEqual(reqs, ["call:hangup"]);
  assert.equal(e.snapshot().ui, "ended");
  e.teardownMedia = () => {}; e.dismiss();
});

test("static: the deleted hang-up gate stays deleted; End button never disabled", () => {
  const src = readFileSync("src/lib/calls/engine.ts", "utf8");
  assert.doesNotMatch(src, /CONNECTING_ESCAPE_MS|hangup-blocked|connectingSince/);
  assert.doesNotMatch(readFileSync("src/components/calls/CallOverlay.tsx", "utf8"), /label="End call" danger disabled/);
});
