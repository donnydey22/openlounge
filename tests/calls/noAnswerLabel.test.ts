// Donny t6287u/t6288u: the ~32 s ringback expiry reads "No answer"; "Call cancelled" only before the ring ran out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CallEngine, ringUntil } from "../../src/lib/calls/engine";

const CALL = { id: "L1", callerId: "a", calleeId: "b", video: true, phase: "ringing", link: true, createdAt: 1_000_000,
  answeredAt: null, endedAt: null, outcome: null, expiresAt: 1_030_000,
  caller: { id: "a", name: "Alex", color: "#000", photoUrl: null }, callee: { id: "b", name: "Sam Rivera", color: "#000", photoUrl: null } };

async function rung(t: any, afterMs: number) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  const e = new CallEngine() as any;
  e.meId = "a"; e.netLog = () => {}; e.diag = () => {}; e.req = async () => ({ ok: true });
  e.set({ call: { ...CALL }, role: "caller", ui: "connecting" });
  e.ringbackUntil = 0; e.ringback(true, ringUntil(CALL as never));
  t.mock.timers.tick(afterMs);
  await e.hangup("failure");
  return e;
}

test("ending before connect while the ring window is still running is 'Call cancelled'", async (t) => {
  const e = await rung(t, 31_999);
  try { assert.equal(e.s.endedText, "Call cancelled"); } finally { e.teardownMedia(); t.mock.timers.reset(); }
});

test("ending after the ~32 s ringback expired with nobody answering is 'No answer', never 'Call cancelled'", async (t) => {
  const e = await rung(t, 32_000);
  try { assert.equal(e.s.endedText, "No answer"); } finally { e.teardownMedia(); t.mock.timers.reset(); }
});

test("the next attempt starts a fresh window: a quick cancel after an earlier no-answer is 'Call cancelled' again", async (t) => {
  const e = await rung(t, 40_000);
  try {
    assert.equal(e.s.endedText, "No answer");
    e.set({ call: { ...CALL, id: "L2" }, role: "caller", ui: "connecting" });
    e.ringback(true, ringUntil(CALL as never));
    t.mock.timers.tick(1_000);
    await e.hangup("failure");
    assert.equal(e.s.endedText, "Call cancelled");
  } finally { e.teardownMedia(); t.mock.timers.reset(); }
});
