import test from "node:test";
import assert from "node:assert/strict";
import { linkHarness } from "./linkRound4Harness";

test("a signed-in non-pair holder borrows the free callee slot and gets a user-scoped token", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    const joined = await h.service.joinLink(room.call.id, "c", "cc"); assert.ok(joined.ok, JSON.stringify(joined));
    assert.ok(joined.ok && joined.media); assert.equal(h.issued.at(-1)?.role, "callee"); assert.equal(h.issued.at(-1)?.userId, "c");
    assert.deepEqual(h.service.room(room.call.id, "c"), { ok: true, here: ["c"] });
    assert.equal((await h.service.get_(room.call.id, "c", "cc")).ok, true);
  } finally { h.service.dispose(); }
});

test("two occupied slots refuse a third holder; pair owners cannot take each other's fixed slot", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) return;
    assert.ok((await h.service.joinLink(room.call.id, "b", "cb")).ok);
    const full = await h.service.joinLink(room.call.id, "c", "cc");
    assert.equal(full.ok, false); assert.equal(!full.ok && full.reason, "room_full");
    assert.equal(!full.ok && full.error, "This call is full (2 people max right now)");
    await h.service.hangup(room.call.id, "b");
    assert.ok((await h.service.joinLink(room.call.id, "c", "cc2")).ok, "c borrows b's slot only after b leaves");
    const wrongSlot = await h.service.joinLink(room.call.id, "b", "cb2");
    assert.equal(wrongSlot.ok, false); assert.equal(!wrongSlot.ok && wrongSlot.reason, "room_full");
  } finally { h.service.dispose(); }
});

test("an alias authorizes the same holder and resolves the canonical room", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    h.rows.set("alias", { id: "alias", callerId: "a", calleeId: "b", createdAt: 1, ownerId: "a", pairKey: "a:b", canonicalId: room.call.id });
    const joined = await h.service.joinLink("alias", "c", "cc"); assert.ok(joined.ok);
    assert.equal(joined.ok && joined.call.id, room.call.id);
  } finally { h.service.dispose(); }
});

test("existing pair-member blocks apply to call:get, call:room and call:join", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    h.blocked.add("a>c");
    for (const result of [await h.service.get_(room.call.id, "c"), await h.service.joinLink(room.call.id, "c", "cc")]) {
      assert.equal(result.ok, false); assert.equal(!result.ok && result.reason, "blocked");
    }
    assert.deepEqual(h.service.room(room.call.id, "c"), { ok: false, error: "Unavailable", reason: "blocked" });
  } finally { h.service.dispose(); }
});

test("unknown and owner-revoked ids remain fail-closed", async () => {
  const h = linkHarness();
  try {
    const unknown = await h.service.joinLink("unknown", "c", "cc");
    assert.equal(unknown.ok, false); assert.equal(!unknown.ok && unknown.reason, "unknown");
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    assert.ok((await h.service.revoke(room.call.id, "a")).ok);
    const revoked = await h.service.joinLink(room.call.id, "c", "cc");
    assert.equal(revoked.ok, false); assert.equal(!revoked.ok && revoked.reason, "revoked");
  } finally { h.service.dispose(); }
});
