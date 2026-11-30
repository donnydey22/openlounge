// Donny t6349u (Nov 30 2026) ROOM LIFETIME, Meet/Daily-style: when one participant leaves the room stays live and the
// remaining person stays connected; the leaver can rejoin from the link card while it is live; the room session only
// closes (completed card with the duration) once both members have ended or left. Registry gates R6-RL1..RL3.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkHarness } from "./linkRound4Harness";

for (const kind of ["posted /r/ room", "pair ring room"] as const) {
  test(`R6-RL1 ${kind}: one leaves -> the other stays connected (no end, no completed card); leaver rejoins`, async () => {
    const h = linkHarness();
    try {
      const l = await h.service.createLink("a", "b", true, kind === "posted /r/ room" ? { post: true } : {});
      assert.ok(l.ok); if (!l.ok) return; const id = l.call.id;
      assert.ok((await h.service.joinLink(id, "a", "ca")).ok); assert.ok((await h.service.joinLink(id, "b", "cb")).ok);
      assert.equal(h.record(id).link.joined.size, 2); assert.equal(h.record(id).phase, "active");
      const mark = h.emitted.length, cards = h.messages.length;
      assert.ok((await h.service.hangup(id, "a")).ok); await h.flush();
      const toB = h.emitted.slice(mark).filter((e) => e.userId === "b");
      assert.ok(h.record(id).link.joined.has("b"), "B is still in the room");
      assert.ok(toB.some((e) => e.event === "call:peer" && e.data.left === true), "B sees A left");
      assert.ok(!toB.some((e) => e.event === "call:state" && e.data.call?.phase === "ended"), "B's call is not ended");
      assert.ok(!h.messages.slice(cards).some((m) => m.id === id && m.outcome === "completed"), "no completed card while B is in");
      assert.ok(!h.closed.includes(id), "media room not closed");
      // A taps the card again (the card still says Join): back in, pair restored
      const re = await h.service.joinLink(id, "a", "ca2");
      assert.ok(re.ok && re.media, "leaver rejoins");
      assert.equal(h.record(id).link.joined.size, 2); assert.equal(h.record(id).phase, "active");
    } finally { h.service.dispose(); }
  });

  test(`R6-RL2 ${kind}: the session closes only after both left (exactly one completed card)`, async () => {
    const h = linkHarness();
    try {
      const l = await h.service.createLink("a", "b", true, kind === "posted /r/ room" ? { post: true } : {});
      assert.ok(l.ok); if (!l.ok) return; const id = l.call.id;
      await h.service.joinLink(id, "a", "ca"); await h.service.joinLink(id, "b", "cb");
      h.clock.now += 65_000; const cards = h.messages.length;
      await h.service.hangup(id, "b"); await h.flush();
      assert.equal(h.messages.slice(cards).filter((m) => m.id === id && m.outcome === "completed").length, 0);
      await h.service.hangup(id, "a"); await h.flush();
      const done = h.messages.slice(cards).filter((m) => m.id === id && m.outcome === "completed");
      assert.equal(done.length, 1, "one completed card once both left");
      assert.ok(done[0].durationSec >= 65);
      assert.equal(h.record(id)?.link?.joined.size ?? 0, 0);
    } finally { h.service.dispose(); }
  });
}

test("R6-RL3 a closed session's room is still joinable later (durable link / posted room)", async () => {
  const h = linkHarness();
  try {
    const l = await h.service.createLink("a", "b", true, { post: true }); assert.ok(l.ok); if (!l.ok) return;
    const id = l.call.id;
    await h.service.joinLink(id, "a", "ca"); await h.service.joinLink(id, "b", "cb");
    await h.service.hangup(id, "a"); await h.service.hangup(id, "b"); await h.flush();
    const again = await h.service.joinLink(id, "b", "cb2");
    assert.ok(again.ok, "room lives on after a closed session");
  } finally { h.service.dispose(); }
});
