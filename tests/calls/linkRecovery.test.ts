import test from "node:test";
import assert from "node:assert/strict";
import type { CallLinkRow } from "../../server/calls/service";
import { linkHarness } from "./linkRound4Harness";

test("revoked DM link -> header video -> atomic replacement, ring delivery, and two-way connection", async () => {
  const h = linkHarness();
  try {
    const first = await h.service.createLink("a", "b"); assert.ok(first.ok); if (!first.ok) return;
    const revoked = await h.service.revoke(first.call.id, "a"); assert.ok(revoked.ok);
    const current = await h.service.createLink("a", "b"); assert.ok(current.ok); if (!current.ok) return;
    assert.notEqual(current.call.id, first.call.id);
    assert.equal(current.call.roomRevoked, undefined);
    assert.equal(h.rows.get(first.call.id)?.revokedBy, "a");
    assert.equal([...h.rows.values()].filter((r) => r.pairKey === "a:b" && !r.canonicalId && !r.revokedAt).length, 1);

    const caller = await h.service.joinLink(current.call.id, "a", "ca", "web", true, true);
    assert.ok(caller.ok && caller.media); if (!caller.ok) return;
    const invitationId = caller.call.invitationId; assert.ok(invitationId);
    assert.ok(h.events.some((e) => e.event === "call:start" && e.id === current.call.id && e.meta?.invitationId === invitationId));
    await h.flush();
    assert.ok(h.emitted.some((e) => e.userId === "b" && e.event === "call:incoming" && e.data.call.id === current.call.id && e.data.call.invitationId === invitationId));
    const callee = await h.service.joinLink(current.call.id, "b", "cb", "ios");
    assert.ok(callee.ok && callee.media); if (!callee.ok) return;
    assert.equal(callee.call.phase, "active");
    assert.equal(callee.call.invitationOutcome, "completed");
    assert.equal(h.record(current.call.id).link.joined.size, 2);
  } finally { h.service.dispose(); }
});

test("either pair member's revoked canonical URL or historical alias reaches the current room without ringing", async () => {
  const h = linkHarness();
  try {
    const first = await h.service.createLink("a", "b"); assert.ok(first.ok); if (!first.ok) return;
    const alias: CallLinkRow = { id: "revoked-chat-alias", callerId: "a", calleeId: "b", createdAt: 1,
      ownerId: "a", pairKey: "a:b", canonicalId: first.call.id, revokedAt: null, revokedBy: null };
    h.rows.set(alias.id, alias);
    assert.ok((await h.service.revoke(first.call.id, "a")).ok);
    const replacement = await h.service.createLink("b", "a"); assert.ok(replacement.ok); if (!replacement.ok) return;

    const aView = await h.service.get_(first.call.id, "a", "ga");
    const bView = await h.service.get_(alias.id, "b", "gb");
    assert.ok(aView.ok && bView.ok);
    assert.equal(aView.ok && aView.call.id, replacement.call.id);
    assert.equal(bView.ok && bView.call.id, replacement.call.id);
    const aJoin = await h.service.joinLink(alias.id, "a", "ca");
    const bJoin = await h.service.joinLink(first.call.id, "b", "cb");
    assert.ok(aJoin.ok && bJoin.ok);
    assert.equal(aJoin.ok && aJoin.call.id, replacement.call.id);
    assert.equal(bJoin.ok && bJoin.call.id, replacement.call.id);
    assert.equal(bJoin.ok && bJoin.call.phase, "active");
    assert.equal(h.events.filter((e) => e.event === "call:start").length, 0);
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming").length, 0);
  } finally { h.service.dispose(); }
});

test("concurrent member recovery mints one current pair link; revoked URLs remain denied to outside holders", async () => {
  const h = linkHarness();
  try {
    const first = await h.service.createLink("a", "b"); assert.ok(first.ok); if (!first.ok) return;
    assert.ok((await h.service.revoke(first.call.id, "a")).ok);
    const recovered = await Promise.all([
      h.service.joinLink(first.call.id, "a", "ca1"),
      h.service.joinLink(first.call.id, "b", "cb1"),
      h.service.get_(first.call.id, "a"),
      h.service.get_(first.call.id, "b"),
    ]);
    const ids = new Set(recovered.map((r) => r.ok ? r.call.id : "failed"));
    assert.equal(ids.size, 1); assert.ok(!ids.has("failed") && !ids.has(first.call.id));
    assert.equal([...h.rows.values()].filter((r) => r.pairKey === "a:b" && !r.canonicalId && !r.revokedAt).length, 1);
    const outsideGet = await h.service.get_(first.call.id, "c");
    const outsideJoin = await h.service.joinLink(first.call.id, "c", "cc");
    assert.equal(outsideGet.ok, false); assert.equal(!outsideGet.ok && outsideGet.reason, "revoked");
    assert.equal(outsideJoin.ok, false); assert.equal(!outsideJoin.ok && outsideJoin.reason, "revoked");
    assert.equal(h.record(first.call.id).link.joined.size, 0);
  } finally { h.service.dispose(); }
});

test("missing pair state is created by the same get-or-create header path", async () => {
  const h = linkHarness();
  try {
    const made = await h.service.createLink("a", "b"); assert.ok(made.ok); if (!made.ok) return;
    const joined = await h.service.joinLink(made.call.id, "a", "ca", "android", true, true);
    assert.ok(joined.ok && joined.media);
    assert.ok(joined.ok && joined.call.invitationId);
    await h.flush();
    assert.ok(h.emitted.some((e) => e.userId === "b" && e.event === "call:incoming"));
  } finally { h.service.dispose(); }
});
