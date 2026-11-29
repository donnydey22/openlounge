import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CALL_CALLER_GONE_MS } from "../../server/calls/service";
import { linkHarness } from "./linkRound4Harness";

const timeout = (h: ReturnType<typeof linkHarness>, id: string) =>
  (h.service as any).timeout(id, h.record(id).invitation.id);

test("ring timeout ends the invitation, not the link", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    const joined = await h.service.joinLink(room.call.id, "a", "ca", "web", true, true); assert.ok(joined.ok);
    h.clock.now += 31_000; timeout(h, room.call.id); await h.flush();
    assert.equal(h.record(room.call.id).invitation.outcome, "missed");
    assert.equal(h.rows.get(room.call.id)?.revokedAt, null); assert.equal(h.terminations(), 0);
    const rejoined = await h.service.joinLink(room.call.id, "b", "cb"); assert.ok(rejoined.ok);
    assert.equal(rejoined.ok && rejoined.call.id, room.call.id);
    const same = await h.service.createLink("a", "b"); assert.ok(same.ok);
    assert.equal(same.ok && same.call.id, room.call.id); assert.equal(same.ok && same.url, room.url);
  } finally { h.service.dispose(); }
});

test("decline ends the invitation, not the link; the inviter remains in the room", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) return;
    assert.ok((await h.service.decline(room.call.id, "b", room.call.invitationId!)).ok);
    assert.equal(h.rows.get(room.call.id)?.revokedAt, null);
    const joined = await h.service.joinLink(room.call.id, "b", "cb"); assert.ok(joined.ok);
    assert.equal(joined.ok && joined.call.id, room.call.id);
    assert.deepEqual(h.service.room(room.call.id, "a"), { ok: true, here: ["a", "b"] });
  } finally { h.service.dispose(); }
});

test("caller cancel and caller-gone end only their invitation generation", async () => {
  for (const gone of [false, true]) {
    const h = linkHarness();
    try {
      const room = await h.service.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) return;
      if (gone) {
        h.service.connClosed("ca", "a"); h.connected.delete("a"); h.service._sweep();
        h.clock.now += CALL_CALLER_GONE_MS + 1_000; h.service._sweep();
      } else await h.service.hangup(room.call.id, "a");
      assert.equal(h.record(room.call.id).invitation.outcome, "cancelled");
      assert.notEqual(h.record(room.call.id).phase, "ended"); assert.equal(h.rows.get(room.call.id)?.revokedAt, null);
      const rejoined = await h.service.joinLink(room.call.id, "a", "ca2"); assert.ok(rejoined.ok);
      assert.equal(rejoined.ok && rejoined.call.id, room.call.id);
    } finally { h.service.dispose(); }
  }
});

test("only owner revoke revokes a durable room", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    assert.equal((await h.service.revoke(room.call.id, "b")).ok, false);
    assert.ok((await h.service.revoke(room.call.id, "a")).ok);
    // Donny t6288u: a deliberate owner revoke is final for everyone, pair members included.
    const joined = await h.service.joinLink(room.call.id, "b", "cb");
    assert.equal(joined.ok, false); assert.equal(!joined.ok && joined.reason, "revoked");
    assert.notEqual(h.rows.get(room.call.id)?.revokedAt, null);
    assert.equal(h.rows.get(room.call.id)?.revokeReason, "owner");
    const fresh = await h.service.createLink("b", "a"); assert.ok(fresh.ok);
    assert.notEqual(fresh.ok && fresh.call.id, room.call.id);
  } finally { h.service.dispose(); }
});

test("migration 039 is idempotent, aliases repaired rows to a live canonical, and preserves owner revocations", () => {
  const sql = readFileSync(new URL("../../server/migrations/039_unrevoke_ring_terminated_links.sql", import.meta.url), "utf8");
  assert.match(sql, /revoked_at IS NOT NULL AND revoked_by IS DISTINCT FROM owner_id/);
  assert.match(sql, /first_value\(c\.id\)/); assert.match(sql, /canonical_id = NULLIF\(chosen\.target_id, repaired\.id\)/);
  assert.doesNotMatch(sql, /DROP|TRUNCATE|DELETE/i);
});
