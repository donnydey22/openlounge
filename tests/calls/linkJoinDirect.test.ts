import test from "node:test";
import assert from "node:assert/strict";
import { linkHarness, linkReply } from "./linkRound4Harness";

test("persistent-link join with peer absent joins with media and never rings, even if ring delivery would fail", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    h.setHook(async (event, id) => event === "call:start" ? { status: 500, legs: {} } : linkReply(event, id));
    const joined = await h.service.joinLink(room.call.id, "a", "ca"); assert.ok(joined.ok, JSON.stringify(joined));
    assert.ok(joined.ok && joined.media); await h.flush();
    assert.deepEqual(h.service.room(room.call.id, "a"), { ok: true, here: ["a"] });
    assert.equal(h.record(room.call.id).invitation, null);
    assert.equal(h.events.filter((e) => e.id === room.call.id && e.event === "call:start").length, 0);
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming" && e.data.call.id === room.call.id).length, 0);
    assert.equal(h.pushes.length, 0);
    assert.equal(h.record(room.call.id).joined, undefined);
    assert.ok(h.record(room.call.id).link.joined.has("a"));
  } finally { h.service.dispose(); }
});

test("persistent-link join with peer busy still joins silently and posts no ring or busy notice", async () => {
  const h = linkHarness();
  try {
    const other = await h.service.start("x", "b", true, "cx"); assert.ok(other.ok); if (!other.ok) return;
    assert.ok((await h.service.accept(other.call.id, "b", "cb")).ok);
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    const pushes = h.pushes.length;
    const joined = await h.service.joinLink(room.call.id, "a", "ca"); assert.ok(joined.ok, JSON.stringify(joined));
    assert.ok(joined.ok && joined.media); await h.flush();
    assert.equal(h.events.filter((e) => e.id === room.call.id && e.event === "call:start").length, 0);
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming" && e.data.call.id === room.call.id).length, 0);
    assert.equal(h.pushes.length, pushes);
    assert.equal(h.messages.filter((m) => m.id === room.call.id && m.outcome === "busy").length, 0);
    assert.deepEqual(h.service.room(room.call.id, "a"), { ok: true, here: ["a"] });
  } finally { h.service.dispose(); }
});

test("header video-icon join rings the pair peer and emits the native incoming-banner event", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    h.foreground.delete("b");
    const joined = await h.service.joinLink(room.call.id, "a", "header", "web", true, true);
    assert.ok(joined.ok && joined.media); await h.flush();
    const starts = h.events.filter((e) => e.id === room.call.id && e.event === "call:start");
    assert.equal(starts.length, 1);
    assert.equal(starts[0].meta?.ringTo, "callee");
    const incoming = h.emitted.filter((e) => e.userId === "b" && e.event === "call:incoming" && e.data.call.id === room.call.id);
    assert.equal(incoming.length, 1);
    assert.equal(incoming[0].data.call.invitationId, h.record(room.call.id).invitation.id);
    assert.equal(incoming[0].data.call.link, true);
    assert.ok(h.pushes.some((p) => p === `incoming:${h.record(room.call.id).invitation.id}`));
  } finally { h.service.dispose(); }
});

test("invitee opening the link completes the invitation without a separate Accept", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) return;
    const joined = await h.service.joinLink(room.call.id, "b", "cb", "web"); assert.ok(joined.ok, JSON.stringify(joined));
    assert.equal(joined.ok && joined.call.invitationOutcome, "completed");
    assert.equal(h.events.filter((e) => e.event === "call:accept").length, 1);
    assert.equal(h.events.filter((e) => e.event === "call:start").length, 1, "Accept never starts another ring");
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming").length, 1);
    assert.equal(h.record(room.call.id).invitation.outcome, "completed");
    assert.deepEqual(h.service.room(room.call.id, "b"), { ok: true, here: ["a", "b"] });
  } finally { h.service.dispose(); }
});

test("10 consecutive rejoins mint fresh credentials and leave the peer connection untouched", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "ca0"); assert.ok(room.ok); if (!room.ok) return;
    assert.ok((await h.service.joinLink(room.call.id, "b", "cb")).ok);
    const peerConns = h.record(room.call.id).conns.get("b");
    const peerLeg = h.record(room.call.id).fsm.callee;
    const tokens = new Set<string>();
    for (let n = 1; n <= 10; n++) {
      const joined = await h.service.joinLink(room.call.id, "a", `ca${n}`);
      assert.ok(joined.ok && joined.media, `rejoin ${n}`); if (joined.ok && joined.media) tokens.add(joined.media.token);
    }
    assert.equal(tokens.size, 10); assert.equal(h.record(room.call.id).conns.get("b"), peerConns);
    assert.equal(h.record(room.call.id).fsm.callee, peerLeg); assert.ok(h.record(room.call.id).link.joined.has("b"));
  } finally { h.service.dispose(); }
});

test("rejoin does not start a second ring while an invitation to the same peer is live", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "ca0"); assert.ok(room.ok); if (!room.ok) return;
    for (let n = 1; n <= 5; n++) assert.ok((await h.service.joinLink(room.call.id, "a", `ca${n}`)).ok);
    assert.equal(h.events.filter((e) => e.event === "call:start").length, 1);
  } finally { h.service.dispose(); }
});
