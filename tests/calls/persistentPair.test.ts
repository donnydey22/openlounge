import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { CallService, type CallLinkRow } from "../../server/calls/service";
import type { CallMediaBackend } from "../../server/calls/mediaBackend";
import type { OlcallEvent, OlcallEventMeta, OlcallFireResult } from "../../server/calls/olcallToken";

type Hook = (event: OlcallEvent, id: string, meta?: OlcallEventMeta) => Promise<OlcallFireResult>;
const copy = <T extends object>(x: T): T => ({ ...x });
function reply(event: OlcallEvent, id: string): OlcallFireResult {
  const state = event === "call:start" ? "ringing" : event === "call:accept" ? "answering" : event === "call:link" ? "idle" : "terminal";
  return { status: 200, legs: { caller: { callId: id, leg: "caller", state, seq: 1 }, callee: { callId: id, leg: "callee", state, seq: 1 } } };
}

function harness() {
  const rows = new Map<string, CallLinkRow>();
  const events: { event: OlcallEvent; id: string; meta?: OlcallEventMeta }[] = [];
  const msgs: { id: string; callerId: string; outcome: string; invitationId?: string; durationSec: number }[] = [];
  const issued: { callId: string; userId: string; token: string }[] = [];
  const clock = { now: 1_700_000_000_000 }; let seq = 0; let hook: Hook = async (event, id) => reply(event, id);
  const canonical = (row: CallLinkRow) => row.canonicalId ? rows.get(row.canonicalId) : row;
  const backend = (): CallMediaBackend => ({
    provider: "p2p",
    issue: async ({ callId, userId }) => {
      const token = `${callId}:${userId}:${++seq}`; issued.push({ callId, userId, token });
      return { provider: "p2p", url: "wss://media", token };
    },
    close: () => {},
  });
  const s = new CallService({
    emitUser: () => {}, isConnected: () => true, isForeground: () => true,
    peer: (id) => ({ id, name: id, color: "#000", photoUrl: null }), policy: () => ({ ok: true }), inRoom: () => false,
    appendCallMessage: (m) => { msgs.push(m as (typeof msgs)[number]); }, selectMedia: backend, now: () => clock.now,
    olcallEvent: ((event: OlcallEvent, id: string, meta?: OlcallEventMeta) => { events.push({ event, id, meta }); return hook(event, id, meta); }) as never,
    linkStore: {
      save: async (row) => { rows.set(row.id, copy(row)); },
      resolve: async (creatorId, peerId, createdAt) => {
        const pairKey = [creatorId, peerId].sort().join(":");
        const old = [...rows.values()].find((row) => row.pairKey === pairKey && !row.canonicalId && !row.revokedAt);
        if (old) return copy(old);
        const row: CallLinkRow = { id: randomUUID(), callerId: creatorId, calleeId: peerId, createdAt, ownerId: creatorId, pairKey, canonicalId: null, revokedAt: null, revokedBy: null };
        rows.set(row.id, row); return copy(row);
      },
      load: async (id?: string) => {
        if (!id) return [...rows.values()].filter((row) => !row.canonicalId && !row.revokedAt).map(copy);
        const requested = rows.get(id); const found = requested ? canonical(requested) : undefined;
        return found ? [{ ...copy(found), ...(id !== found.id ? { requestedId: id } : {}) }] : [];
      },
      revoke: async (id, ownerId, revokedAt) => {
        const requested = rows.get(id); const found = requested ? canonical(requested) : undefined;
        if (!found || found.ownerId !== ownerId || found.revokedAt) return null;
        const next = { ...found, revokedAt, revokedBy: ownerId, revokeReason: "owner" }; rows.set(next.id, next); return copy(next);
      },
      terminate: async (id, userId, endedAt) => {
        const requested = rows.get(id); const found = requested ? canonical(requested) : undefined;
        if (!found || (found.callerId !== userId && found.calleeId !== userId) || found.revokedAt) return null;
        const next = { ...found, revokedAt: endedAt, revokedBy: userId, revokeReason: "ring_end" }; rows.set(next.id, next); return copy(next);
      },
    },
  });
  return { s, rows, events, msgs, issued, clock, setHook: (next: Hook) => { hook = next; } };
}

test("Start, Create Link, and reverse Create Link resolve one canonical pair room under concurrency", async () => {
  const { s, rows, events, msgs } = harness();
  try {
    const [start, forward, reverse] = await Promise.all([
      s.start("a", "b", true, "ca", undefined, "web"), s.createLink("a", "b"), s.createLink("b", "a"),
    ]);
    assert.ok(start.ok && forward.ok && reverse.ok);
    const id = start.ok ? start.call.id : ""; assert.ok(id);
    assert.equal(forward.ok && forward.call.id, id); assert.equal(reverse.ok && reverse.call.id, id);
    assert.equal(rows.size, 1); assert.equal(events.filter((x) => x.event === "call:start").length, 1);
    assert.ok(msgs.length >= 3); assert.ok(msgs.every((m) => m.id === id));
  } finally { s.dispose(); }
});

test("simultaneous opposite-direction header entries share one room and exactly one invitation generation", async () => {
  const { s, events } = harness();
  try {
    const room = await s.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    const [a, b] = await Promise.all([s.joinLink(room.call.id, "a", "ca", "ios", true, true), s.joinLink(room.call.id, "b", "cb", "android", true, true)]);
    assert.ok(a.ok && b.ok); assert.equal(a.ok && a.call.id, room.call.id); assert.equal(b.ok && b.call.id, room.call.id);
    const starts = events.filter((x) => x.event === "call:start"); const accepts = events.filter((x) => x.event === "call:accept");
    assert.equal(starts.length, 1); assert.equal(accepts.length, 1);
    assert.equal(starts[0].meta?.invitationId, accepts[0].meta?.invitationId);
    assert.equal(starts[0].meta?.ringTo, accepts[0].meta?.ringTo);
    assert.ok(starts[0].meta?.ringTo === "caller" || starts[0].meta?.ringTo === "callee");
    assert.deepEqual(s.room(room.call.id, "a"), { ok: true, here: ["a", "b"] });
  } finally { s.dispose(); }
});

test("all native/web platform pairs enter the same room with fresh media on both sides", async (t) => {
  for (const producer of ["web", "ios", "android"] as const) for (const joiner of ["web", "ios", "android"] as const) {
    await t.test(`${producer} producer -> ${joiner} joiner`, async () => {
      const { s, issued } = harness();
      try {
        const started = await s.start("a", "b", true, "ca", undefined, producer); assert.ok(started.ok); if (!started.ok) return;
        const joined = await s.joinLink(started.call.id, "b", "cb", joiner); assert.ok(joined.ok);
        assert.equal(joined.ok && joined.call.id, started.call.id);
        assert.ok(started.media && joined.ok && joined.media); assert.notEqual(started.media.token, joined.ok && joined.media?.token);
        assert.equal(issued.filter((x) => x.callId === started.call.id).length, 2);
      } finally { s.dispose(); }
    });
  }
});

test("after owner revoke, the URL and its aliases are denied to pair members and outside holders; the header path mints one replacement", async () => {
  const { s, rows } = harness();
  try {
    const first = await s.createLink("a", "b"); assert.ok(first.ok); if (!first.ok) return;
    const alias: CallLinkRow = { id: "historical-alias", callerId: "a", calleeId: "b", createdAt: 1, ownerId: "a", pairKey: "a:b", canonicalId: first.call.id };
    rows.set(alias.id, alias);
    const viaAlias = await s.joinLink(alias.id, "b", "cb"); assert.ok(viaAlias.ok); assert.equal(viaAlias.ok && viaAlias.call.id, first.call.id);
    assert.equal((await s.revoke(alias.id, "b")).ok, false, "non-owner cannot revoke");
    const revoked = await s.revoke(alias.id, "a"); assert.ok(revoked.ok);
    const owner = await s.joinLink(first.call.id, "a", "ca2"); assert.equal(owner.ok, false); assert.equal(!owner.ok && owner.reason, "revoked");
    const oldAlias = await s.joinLink(alias.id, "b", "cb3"); assert.equal(oldAlias.ok, false); assert.equal(!oldAlias.ok && oldAlias.reason, "revoked");
    const replacement = await s.createLink("a", "b"); assert.ok(replacement.ok); assert.notEqual(replacement.ok && replacement.call.id, first.call.id);
    const outside = await s.joinLink(alias.id, "c", "cc"); assert.equal(outside.ok, false); assert.equal(!outside.ok && outside.reason, "revoked");
    assert.equal([...rows.values()].filter((r) => r.pairKey === "a:b" && !r.canonicalId && !r.revokedAt).length, 1);
  } finally { s.dispose(); }
});

test("stale Ack, Decline, and timeout cannot terminate a successor invitation or the durable link", async () => {
  const { s, rows, clock } = harness();
  try {
    const first = await s.start("a", "b", true, "ca"); assert.ok(first.ok); if (!first.ok) return;
    const old = first.call.invitationId!;
    assert.equal(s.ack(first.call.id, "b", randomUUID()).ok, false);
    assert.equal((await s.decline(first.call.id, "b", randomUUID())).ok, false);
    await s.hangup(first.call.id, "a"); assert.equal(rows.get(first.call.id)?.revokedAt, null);
    const second = await s.start("a", "b", true, "ca2"); assert.ok(second.ok); if (!second.ok) return;
    assert.equal(second.call.id, first.call.id);
    const current = second.call.invitationId!; assert.notEqual(current, old);
    (s as unknown as { timeout(id: string, invitation: string): void }).timeout(second.call.id, old);
    assert.equal(s.ack(second.call.id, "b", old).ok, false); assert.equal((await s.decline(second.call.id, "b", old)).ok, false);
    const rec = (s as unknown as { calls: Map<string, { invitation: { id: string; outcome: string | null }; phase: string }> }).calls.get(second.call.id)!;
    assert.equal(rec.invitation.id, current); assert.equal(rec.invitation.outcome, null);
    clock.now += 31_000; (s as unknown as { timeout(id: string, invitation: string): void }).timeout(second.call.id, current);
    await new Promise(setImmediate);
    assert.equal(rec.invitation.outcome, "missed"); assert.notEqual(rec.phase, "ended"); assert.equal(rows.get(second.call.id)?.revokedAt, null);
    assert.equal((await s.get_(second.call.id, "a")).ok, true);
  } finally { s.dispose(); }
});

test("red-X Decline ends only the invitation and the same link remains joinable", async () => {
  const { s, rows } = harness();
  try {
    const room = await s.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) return;
    const declined = await s.decline(room.call.id, "b", room.call.invitationId!); assert.ok(declined.ok);
    assert.notEqual(declined.ok && declined.call.phase, "ended"); assert.equal(rows.get(room.call.id)?.revokedAt, null);
    const rejoin = await s.joinLink(room.call.id, "a", "ca2"); assert.ok(rejoin.ok);
    assert.equal(rejoin.ok && rejoin.call.id, room.call.id);
    const replacement = await s.start("a", "b", true, "ca3"); assert.ok(replacement.ok);
    assert.ok(replacement.ok && replacement.call.id === room.call.id);
  } finally { s.dispose(); }
});

test("registration fails closed; Accept notification failure does not block admission and every rejoin mints fresh credentials", async () => {
  const { s, issued, setHook } = harness();
  try {
    const room = await s.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    setHook(async (event, id) => event === "call:link" ? { status: 0, legs: {} } : reply(event, id));
    const refused = await s.joinLink(room.call.id, "a", "ca"); assert.equal(refused.ok, false); assert.equal(s.isBusy("a"), false);
    setHook(async (event, id) => reply(event, id));
    const producer = await s.joinLink(room.call.id, "a", "ca"); assert.ok(producer.ok && producer.media);
    setHook(async (event, id) => event === "call:accept" ? { status: 0, legs: {} } : reply(event, id));
    const answerFailed = await s.joinLink(room.call.id, "b", "cb"); assert.ok(answerFailed.ok && answerFailed.media); assert.equal(s.isBusy("b"), true);
    setHook(async (event, id) => reply(event, id));
    const answered = await s.joinLink(room.call.id, "b", "cb"); assert.ok(answered.ok && answered.media);
    const firstToken = producer.ok && producer.media?.token;
    await s.hangup(room.call.id, "a"); const rejoined = await s.joinLink(room.call.id, "a", "ca2"); assert.ok(rejoined.ok && rejoined.media);
    assert.notEqual(rejoined.ok && rejoined.media?.token, firstToken);
    assert.equal(issued.filter((x) => x.callId === room.call.id && x.userId === "a").length, 2);
  } finally { s.dispose(); }
});

test("simultaneous answering devices have one owner; reconnect is allowed only after that connection closes", async () => {
  const { s } = harness();
  try {
    const room = await s.start("a", "b", true, "ca"); assert.ok(room.ok); if (!room.ok) return;
    const results = await Promise.all([s.joinLink(room.call.id, "b", "cb1"), s.joinLink(room.call.id, "b", "cb2")]);
    assert.equal(results.filter((x) => x.ok).length, 1);
    const loser = results.find((x) => !x.ok); assert.ok(loser && !loser.ok); assert.equal(loser && !loser.ok && loser.reason, "answered_elsewhere");
    const winner = results[0].ok ? "cb1" : "cb2"; const other = winner === "cb1" ? "cb2" : "cb1";
    s.connClosed(winner, "b");
    const reconnected = await s.joinLink(room.call.id, "b", other); assert.ok(reconnected.ok && reconnected.media);
  } finally { s.dispose(); }
});

test("owner revoke linearizes with an in-flight join and leaves no occupant or reusable credential", async () => {
  const { s, setHook } = harness();
  try {
    const room = await s.createLink("a", "b"); assert.ok(room.ok); if (!room.ok) return;
    let release!: (value: OlcallFireResult) => void;
    setHook((event, id) => event === "call:link" ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(reply(event, id)));
    const joining = s.joinLink(room.call.id, "a", "ca");
    await new Promise((resolve) => setImmediate(resolve));
    const revoking = s.revoke(room.call.id, "a"); release(reply("call:link", room.call.id));
    const joined = await joining; const revoked = await revoking; assert.ok(revoked.ok);
    assert.equal(s.isBusy("a"), false, JSON.stringify({ joined, revoked })); assert.equal(s.rtcCall(room.call.id), null);
    assert.equal((s as any).calls.get(room.call.id).link.joined.size, 0);
    setHook(async (event, id) => reply(event, id));
    const after = await s.joinLink(room.call.id, "a", "ca2"); assert.equal(after.ok, false); assert.equal(!after.ok && after.reason, "revoked");
    const outside = await s.joinLink(room.call.id, "c", "cc"); assert.equal(outside.ok, false); assert.equal(!outside.ok && outside.reason, "revoked");
  } finally { s.dispose(); }
});

test("one server-derived bubble records pending, duration, and later missed generations in the same room", async () => {
  const { s, msgs, clock } = harness();
  try {
    const first = await s.start("a", "b", true, "ca"); assert.ok(first.ok); if (!first.ok) return;
    clock.now += 2_000; await s.accept(first.call.id, "b", "cb");
    clock.now += 12_000; await s.hangup(first.call.id, "a"); await s.hangup(first.call.id, "b");
    assert.equal(msgs.at(-1)?.outcome, "completed"); assert.equal(msgs.at(-1)?.durationSec, 12);
    const second = await s.start("a", "b", true, "ca2"); assert.ok(second.ok); if (!second.ok) return;
    assert.notEqual(second.call.invitationId, first.call.invitationId);
    clock.now += 31_000; (s as unknown as { timeout(id: string, invitation: string): void }).timeout(first.call.id, second.call.invitationId!);
    assert.equal(msgs.at(-1)?.outcome, "missed"); assert.ok(msgs.every((m) => m.id === first.call.id));
  } finally { s.dispose(); }
});
