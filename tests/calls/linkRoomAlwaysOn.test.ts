// Must-pass G17–G19 (Donny t6332u, Nov 29 2026): "the pre-seeded link room should always work and be active when it's
// alive … like Daily and Google Meet". One door (the durable pair room); join / leave / rejoin never kill it; each
// participant toggles their own audio / video; the room is active while anyone is in it; ring outcomes never end it.
import test from "node:test";
import assert from "node:assert/strict";
import { linkHarness } from "./linkRound4Harness";
import { CallEngine } from "../../src/lib/calls/engine";

test("G17: the room survives 10 join / leave / rejoin cycles by either participant (same id, never ended or revoked)", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) return;
    const id = room.call.id;
    for (let i = 0; i < 10; i++) {
      const leaver = i % 2 ? "a" : "b";
      const j = await h.service.joinLink(id, "b", `cb${i}`); assert.ok(j.ok && j.media, `b join ${i}`);
      assert.equal(h.record(id).link.joined.size, 2);
      await h.service.hangup(id, leaver);
      const r = h.record(id);
      assert.notEqual(r.phase, "ended", `cycle ${i}`); assert.ok(!r.revokedAt, `cycle ${i}: never revoked`);
      assert.equal(r.link.joined.size, 1, `cycle ${i}: the other participant is still in the room`);
      const back = await h.service.joinLink(id, leaver, `re${leaver}${i}`); assert.ok(back.ok && back.media, `rejoin ${i}`);
      assert.equal(back.ok && back.call.id, id);
      if (leaver === "b") await h.service.hangup(id, "b"); // b leaves to rejoin at the top of the next cycle
      else { await h.service.hangup(id, "b"); }
    }
    assert.deepEqual(h.closed, [], "the media room is never closed by a leave");
  } finally { h.service.dispose(); }
});

test("G18: each participant toggles their own video at any time in the room; the other side is told", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) return;
    const id = room.call.id;
    assert.ok(h.service.setVideo(id, "a", false).ok, "alone in the room: camera off");
    assert.ok((await h.service.joinLink(id, "b", "cb")).ok);
    for (const [who, on] of [["a", true], ["b", false], ["b", true], ["a", false]] as const) {
      h.emitted.length = 0;
      assert.ok(h.service.setVideo(id, who, on).ok);
      const other = who === "a" ? "b" : "a";
      assert.ok(h.emitted.some((e) => e.userId === other && e.event === "call:video" && e.data.from === who && e.data.on === on));
    }
  } finally { h.service.dispose(); }
});

test("G19: ring timeout / decline / cancel never end, revoke or empty the room; it stays joinable", async () => {
  for (const outcome of ["missed", "declined", "cancelled"] as const) {
    const h = linkHarness();
    try {
      const room = await h.service.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) continue;
      const id = room.call.id; const inv = h.record(id).invitation?.id;
      if (outcome === "missed") (h.service as any).timeout(id, inv);
      else if (outcome === "declined") await h.service.decline(id, "b", inv);
      else await h.service.hangup(id, "a");
      await h.flush();
      const r = h.record(id);
      assert.notEqual(r.phase, "ended", outcome); assert.ok(!r.revokedAt, `${outcome}: never revoked`);
      const b = await h.service.joinLink(id, "b", "cb"); assert.ok(b.ok && b.media, `${outcome}: room still joinable`);
      const a = await h.service.joinLink(id, "a", "ca2"); assert.ok(a.ok && a.media);
      assert.equal(h.record(id).link.joined.size, 2);
    } finally { h.service.dispose(); }
  }
});

test("G17 client: one door — no ring-first start(); Leave always works in a link room; Call again re-rings via the room", async () => {
  const e = new CallEngine() as any;
  assert.equal(typeof e.start, "undefined", "the page's ring-first call path is removed");
  e.meId = "a"; e.netLog = () => {}; e.diag = () => {};
  e.set({ call: { id: "L1", link: true, callerId: "a", calleeId: "b", caller: { id: "a", name: "A" }, callee: { id: "b", name: "Keiko" } }, role: "caller", ui: "connecting" });
  e.connectingSince = Date.now();
  assert.equal(e.hangupAllowed(), true, "link room: Leave is never gated");
  const calls: any[] = [];
  e.openPeerLink = async (peer: string, ring: boolean) => { calls.push(["open", peer, ring]); return { ok: true }; };
  e.joinLink = async (c: any) => { calls.push(["join", c.id]); return true; };
  e.retryRings = true; e.set({ ui: "ended" }); e.retry();
  e.set({ call: { id: "L1", link: true, callerId: "a", calleeId: "b", caller: { id: "a" }, callee: { id: "b" } }, ui: "ended" }); e.retry();
  assert.deepEqual(calls, [["open", "b", true], ["join", "L1"]]);
});
