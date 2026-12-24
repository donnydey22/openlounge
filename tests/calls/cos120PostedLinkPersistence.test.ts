// COS-120 (Dec 24 2026) must-pass: a posted /r/ code survives a backend restart (restored at boot), and a non-revoked
// posted room whose session ended (phase "ended") is rejoinable. Pair rooms and ring flows stay unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkHarness } from "./linkRound4Harness";
import type { CallLinkRow } from "../../server/calls/service";

type H = ReturnType<typeof linkHarness>;


test("COS-120 posted /r/ room: non-revoked posted room with phase ended is rejoinable by both members", async () => {
  const h = linkHarness();
  try {
    const r = await h.service.createLink("a", "b", true, { post: true }); assert.ok(r.ok); if (!r.ok) return;
    const id = r.call.id;
    assert.ok((await h.service.joinLink(id, "a", "a1")).ok);
    assert.ok((await h.service.joinLink(id, "b", "b1")).ok);
    const rec = h.record(id);
    rec.phase = "ended"; rec.endedAt = Date.now(); rec.link.joined.clear();
    const ja = await h.service.joinLink(id, "a", "a2"); assert.ok(ja.ok, "poster rejoins ended posted room: " + JSON.stringify(ja));
    const jb = await h.service.joinLink(id, "b", "b2"); assert.ok(jb.ok, "other member rejoins ended posted room: " + JSON.stringify(jb));
    const g = await h.service.get_(id, "b", "g1"); assert.ok(g.ok, "posted room resolves after its session ended");
  } finally { h.service.dispose(); }
});

test("COS-120 posted /r/ room: a revoked posted room stays dead", async () => {
  const h = linkHarness();
  try {
    const r = await h.service.createLink("a", "b", true, { post: true }); assert.ok(r.ok); if (!r.ok) return;
    const id = r.call.id;
    const rec = h.record(id);
    rec.revokedAt = Date.now(); rec.revokedBy = "a"; rec.revokeReason = "owner"; rec.phase = "ended";
    const j = await h.service.joinLink(id, "b", "b1"); assert.equal(j.ok, false, "revoked posted room must stay refused");
  } finally { h.service.dispose(); }
});

test("COS-120 posted /r/ code: survives a backend restart (boot restore includes non-revoked posted codes)", async () => {
  const h1 = linkHarness();
  const r = await h1.service.createLink("a", "b", true, { post: true }); assert.ok(r.ok); if (!r.ok) return;
  const pair = await h1.service.createLink("a", "b"); assert.ok(pair.ok); if (!pair.ok) return;
  const id = r.call.id;
  // the rows the store holds, as the DB holds them after the restart
  const store = (h1.service as unknown as { d: { linkStore: { load(id?: string): Promise<CallLinkRow[]> } } }).d.linkStore;
  const boot = await store.load();
  h1.service.dispose();
  const h2 = linkHarness();
  try {
    const store2 = (h2.service as unknown as { d: { linkStore: { save(l: CallLinkRow): Promise<void> } } }).d.linkStore;
    for (const row of boot) await store2.save(row);
    const n = await h2.service.restoreLinks();
    assert.ok(boot.some((row) => row.id === id), "boot load returns the posted code");
    assert.ok(n >= 2, "posted code and pair room restored, got " + n);
    const g = await h2.service.get_(id, "b", "g2"); assert.ok(g.ok, "posted code resolves after restart");
    assert.ok((await h2.service.joinLink(id, "b", "b3")).ok, "posted code joinable after restart");
    assert.ok((await h2.service.joinLink(pair.call.id, "a", "a3")).ok, "pair room still joinable after restart");
  } finally { h2.service.dispose(); }

});
