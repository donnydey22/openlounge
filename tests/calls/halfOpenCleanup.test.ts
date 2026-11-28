import test from "node:test";
import assert from "node:assert/strict";
import { CallService, CALL_CALLER_GONE_MS } from "../../server/calls/service";
import type { CallMediaBackend } from "../../server/calls/mediaBackend";

const backend = (): CallMediaBackend => ({ provider: "p2p" as const, issue: async ({ callId, userId }) => ({ provider: "p2p" as const, url: "x", token: `${callId}-${userId}` }), close: () => {} });
function svc(clock: { now: number }, connected: Set<string> = new Set(["a", "b"])) {
  const peer = (id: string) => ({ id, name: id, color: "#000", photoUrl: null });
  const logs: string[] = [];
  const s = new CallService({ emitUser: () => {}, isConnected: (u) => connected.has(u), isForeground: () => true, peer, policy: () => ({ ok: true }), inRoom: () => false, appendCallMessage: () => {}, selectMedia: backend, now: () => clock.now, log: (m) => void logs.push(m) });
  return { s, logs };
}
const phase = (s: CallService, id: string) => (s as any).calls.get(id).phase;

test("half-open ring: a vanished inviter cancels only the ring and preserves its durable link", async () => {
  const clock = { now: 1_700_000_000_000 };
  const { s, logs } = svc(clock);
  try {
    const st = await s.start("a", "b", false, "ca");
    assert.ok(st.ok); if (!st.ok) return;
    s.ack(st.call.id, "b");
    s.connClosed("ca", "a");
    s._sweep();
    clock.now += CALL_CALLER_GONE_MS - 1_000; s._sweep();
    assert.notEqual(phase(s, st.call.id), "ended", "short blips (WebView reload) are tolerated");
    assert.equal((s as any).calls.get(st.call.id).invitation.outcome, null);
    clock.now += 2_000; s._sweep();
    assert.notEqual(phase(s, st.call.id), "ended", "caller cancellation leaves the durable room joinable");
    assert.equal((s as any).calls.get(st.call.id).outcome, "cancelled");
    assert.equal((s as any).calls.get(st.call.id).invitation.outcome, "cancelled");
    assert.ok(logs.includes("call caller detached"));
    assert.equal(s.isBusy("b"), false, "callee is free again");
    assert.equal((await s.get_(st.call.id, "a")).ok, true);
  } finally { s.dispose(); }
});

test("half-open ring: a reloaded caller page that re-binds (call:get) keeps ringing", async () => {
  const clock = { now: 1_700_000_000_000 };
  const { s } = svc(clock);
  try {
    const st = await s.start("a", "b", false, "ca");
    assert.ok(st.ok); if (!st.ok) return;
    s.connClosed("ca", "a");
    s._sweep();
    clock.now += 2_000;
    await s.get_(st.call.id, "a", "ca2");
    clock.now += CALL_CALLER_GONE_MS + 5_000; s._sweep();
    assert.notEqual(phase(s, st.call.id), "ended");
  } finally { s.dispose(); }
});

test("half-open ring: calls started without a connection id (legacy path) are unaffected", async () => {
  const clock = { now: 1_700_000_000_000 };
  const { s } = svc(clock);
  try {
    const st = await s.start("a", "b", false);
    assert.ok(st.ok); if (!st.ok) return;
    clock.now += CALL_CALLER_GONE_MS + 5_000; s._sweep();
    assert.notEqual(phase(s, st.call.id), "ended");
  } finally { s.dispose(); }
});

test("half-open ring: an inviter with no socket cancels only the ring and preserves its durable link", async () => {
  const clock = { now: 1_700_000_000_000 };
  const connected = new Set(["b"]);
  const { s } = svc(clock, connected);
  try {
    const st = await s.start("a", "b", false, "ca");
    assert.ok(st.ok); if (!st.ok) return;
    s._sweep();
    clock.now += CALL_CALLER_GONE_MS + 1_000; s._sweep();
    assert.notEqual(phase(s, st.call.id), "ended");
    assert.equal((s as any).calls.get(st.call.id).invitation.outcome, "cancelled");
    assert.equal((await s.get_(st.call.id, "a")).ok, true);
  } finally { s.dispose(); }
});

