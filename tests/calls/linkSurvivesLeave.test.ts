import test from "node:test";
import assert from "node:assert/strict";
import { CALL_RECONNECT_GRACE_MS } from "../../server/calls/service";
import { linkHarness } from "./linkRound4Harness";

async function active(h: ReturnType<typeof linkHarness>) {
  const room = await h.service.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) throw new Error("start failed");
  assert.ok((await h.service.joinLink(room.call.id, "b", "cb")).ok);
  return room.call.id;
}

test("socket loss notifies the peer, then grace removes only the disconnected occupant", async () => {
  const h = linkHarness();
  try {
    const id = await active(h); const bLeg = h.record(id).fsm.callee;
    h.service.connClosed("ca", "a"); h.connected.delete("a"); h.service._sweep();
    assert.ok(h.emitted.some((e) => e.userId === "b" && e.event === "call:peer" && e.data.userId === "a" && e.data.online === false));
    h.clock.now += CALL_RECONNECT_GRACE_MS + 1; h.service._sweep();
    assert.equal(h.record(id).link.joined.has("a"), false); assert.equal(h.record(id).link.joined.has("b"), true);
    assert.equal(h.record(id).fsm.callee, bLeg); assert.deepEqual(h.closed, []);
    assert.ok(h.emitted.some((e) => e.userId === "b" && e.event === "call:peer" && e.data.userId === "a" && e.data.left === true));
    // t6349u room lifetime: B is still in -> no final duration yet; it is posted once B leaves too
    assert.ok(!h.messages.some((m) => m.id === id && m.outcome === "completed" && m.durationSec > 0));
    await h.service.hangup(id, "b"); await h.flush();
    assert.ok((h.messages.filter((m) => m.id === id && m.outcome === "completed").at(-1)?.durationSec ?? 0) >= 45);
  } finally { h.service.dispose(); }
});

test("rejoin within grace keeps the peer and its leg untouched and mints fresh media", async () => {
  const h = linkHarness();
  try {
    const id = await active(h); const before = h.issued.filter((x) => x.userId === "a").at(-1)?.token;
    const bConns = h.record(id).conns.get("b"); const bLeg = h.record(id).fsm.callee;
    h.service.connClosed("ca", "a"); h.connected.delete("a"); h.service._sweep();
    h.clock.now += 5_000; h.connected.add("a");
    const joined = await h.service.joinLink(id, "a", "ca2"); assert.ok(joined.ok && joined.media);
    assert.notEqual(joined.ok && joined.media?.token, before);
    assert.equal(h.record(id).conns.get("b"), bConns); assert.equal(h.record(id).fsm.callee, bLeg);
    assert.ok(h.emitted.some((e) => e.userId === "b" && e.event === "call:peer" && e.data.userId === "a" && e.data.online === true));
    assert.deepEqual(h.closed, []);
  } finally { h.service.dispose(); }
});

test("both participants can leave and rejoin the same durable id; duration posts once", async () => {
  const h = linkHarness();
  try {
    const id = await active(h); h.clock.now += 12_000;
    await h.service.hangup(id, "a"); await h.service.hangup(id, "b");
    assert.equal(h.record(id).link.joined.size, 0); assert.notEqual(h.record(id).phase, "ended");
    assert.equal(h.messages.filter((m) => m.id === id && m.outcome === "completed" && m.durationSec === 12).length, 1);
    const a = await h.service.joinLink(id, "a", "ca2"); const b = await h.service.joinLink(id, "b", "cb2");
    assert.ok(a.ok && b.ok); assert.equal(a.ok && a.call.id, id); assert.equal(b.ok && b.call.id, id);
  } finally { h.service.dispose(); }
});

test("link disconnects never call shared finish for stale_redial or peer_unreachable", async () => {
  const h = linkHarness();
  try {
    const id = await active(h); let finishes = 0;
    const original = (h.service as any).finish;
    (h.service as any).finish = (...args: any[]) => { finishes++; return original.apply(h.service, args); };
    h.service.connClosed("cb", "b"); h.connected.delete("b");
    h.clock.now += 120_000; h.service._sweep(); await h.service.joinLink(id, "a", "ca2");
    assert.equal(finishes, 0); assert.equal(h.record(id).link.joined.has("a"), true);
  } finally { h.service.dispose(); }
});
