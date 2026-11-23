// Durable Open Lounge rooms have no waiting room, host approval, or link-level prejoin. Resolving a room posts its
// canonical bubble without ringing; entering it rings the other participant and goes straight to Connecting.
// The durable identity never expires or gets reaped: invitations end, and leaving releases only that occupant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CallService } from "../../server/calls/service";
import { olcallMediaFor, signOlcallToken } from "../../server/calls/olcallToken";
import type { CallMediaBackend } from "../../server/calls/mediaBackend";

const backend = (): CallMediaBackend => ({ provider: "p2p" as const, issue: async ({ callId, userId }) => ({ provider: "p2p" as const, url: "x", token: `${callId}-${userId}` }), close: () => {} });
function svc(o: { hook?: (e: string, id: string) => unknown; clock?: { t: number }; emits?: string[]; pushed?: string[]; msgs?: unknown[] } = {}) {
  const peer = (id: string) => ({ id, name: id, color: "#000", photoUrl: null });
  const reply = (e: string, id: string) => {
    const state = e === "call:link" ? "idle" : e === "call:start" ? "ringing" : e === "call:accept" ? "answering" : "terminal";
    return { status: 200, legs: { caller: { callId: id, leg: "caller", state, seq: 1 }, callee: { callId: id, leg: "callee", state, seq: 1 } } };
  };
  return new CallService({
    emitUser: (u: string, ev: string) => { o.emits?.push(`${u}:${ev}`); }, isConnected: () => false, isForeground: () => true, peer,
    policy: () => ({ ok: true }), inRoom: () => false, appendCallMessage: (m: unknown) => { o.msgs?.push(m); }, selectMedia: backend,
    olcallEvent: (o.hook ?? ((e: string, id: string) => Promise.resolve(reply(e, id)))) as never,
    push: { incoming: (u: string) => o.pushed?.push(u), repush: (u: string) => o.pushed?.push(u), cancel: () => {} } as never,
    ...(o.clock ? { now: () => o.clock!.t } : {}),
  });
}

test("create resolves and posts one durable room; ringing starts only when someone enters", async () => {
  const seen: string[] = []; const emits: string[] = []; const pushed: string[] = []; const msgs: Array<{ outcome: string; url?: string }> = [];
  const s = svc({ hook: (e, id) => { seen.push(e); const state = e === "call:start" ? "ringing" : "idle"; return Promise.resolve({ status: 200, legs: { caller: { callId: id, leg: "caller", state, seq: 0 }, callee: { callId: id, leg: "callee", state, seq: 0 } } }); }, emits, pushed, msgs: msgs as unknown[] });
  try {
    const r = await s.createLink("a", "b"); assert.ok(r.ok); if (!r.ok) return;
    assert.deepEqual(seen, ["call:link"]);
    assert.equal(r.url, `https://openlounge.app/call/${r.call.id}`);
    assert.equal(r.call.link, true);
    assert.equal(r.call.expiresAt, 0); // no deadline: links never expire
    assert.equal(pushed.length, 0); assert.equal(emits.length, 0); // resolution itself does not ring
    assert.equal(msgs.length, 1); assert.equal(msgs[0].outcome, "pending"); assert.equal(msgs[0].url, r.url);
    assert.equal(s.isBusy("a"), false); assert.equal(s.isBusy("b"), false);
    // a normal call to either of them still goes through while the link sits unjoined
    const n = await s.start("c", "b", false, "cc"); assert.ok(n.ok);
    assert.deepEqual(seen, ["call:link", "call:link", "call:link", "call:start"]); assert.equal(s.isBusy("c"), true);
    assert.equal(s.isBusy("b"), false); // ringing does not occupy the invitee before Accept
    assert.ok(emits.includes("b:call:incoming"));
  } finally { s.dispose?.(); }
});

for (const [name, hook] of [
  ["unreachable", () => Promise.resolve({ status: 0, legs: {} })],
  ["409", () => Promise.resolve({ status: 409, legs: {} })],
  ["throws", () => { throw new Error("down"); }],
] as [string, () => unknown][]) {
  test(`create fails closed when the call server does not accept call:link (${name})`, async () => {
    const msgs: unknown[] = [];
    const s = svc({ hook, msgs });
    try {
      const r = await s.createLink("a", "b");
      assert.equal(r.ok, false);
      assert.deepEqual(msgs, []); // no history line for a link that never existed
      assert.equal(s.isBusy("a"), false);
    } finally { s.dispose?.(); }
  });
}

test("join: the tap is the consent; nobody gets media before joining; both joined -> active", async () => {
  const s = svc();
  try {
    const r = await s.createLink("a", "b"); assert.ok(r.ok); if (!r.ok) return;
    const before = await s.get_(r.call.id, "b"); assert.ok(before.ok); assert.equal(before.ok && before.media, null);
    const creatorBefore = await s.get_(r.call.id, "a"); assert.equal(creatorBefore.ok && creatorBefore.media, null);
    const jb = await s.joinLink(r.call.id, "b", "cb", "android"); assert.ok(jb.ok);
    assert.ok(jb.ok && jb.media); assert.equal(jb.ok && jb.call.phase, "calling");
    assert.equal(s.isBusy("b"), true); assert.equal(s.isBusy("a"), false);
    const ja = await s.joinLink(r.call.id, "a", "ca", "ios"); assert.ok(ja.ok && ja.media);
    assert.equal(ja.ok && ja.call.phase, "active");
    assert.ok(ja.ok && ja.call.answeredAt);
    assert.equal(await s.joinLink(r.call.id, "z", "cz").then((x) => x.ok), false); // not a participant
  } finally { s.dispose?.(); }
});

test("an invited participant enters the same room; a different room cannot stack on a busy user", async () => {
  const s = svc({ hook: (e, id) => Promise.resolve(e === "call:start" ? { status: 200, legs: { caller: { callId: id, leg: "caller", state: "ringing", seq: 1 }, callee: { callId: id, leg: "callee", state: "ringing", seq: 1 } } } : { status: 200, legs: {} }) });
  try {
    const ring = await s.start("a", "b", false, "ca"); assert.ok(ring.ok); if (!ring.ok) return;
    assert.equal((await s.joinLink(ring.call.id, "b", "cb")).ok, true);
    const l = await s.createLink("c", "a"); assert.ok(l.ok); if (!l.ok) return;
    const j = await s.joinLink(l.call.id, "a", "ca2");
    assert.equal(j.ok, false); assert.equal(!j.ok && j.reason, "self_busy");
  } finally { s.dispose?.(); }
});

test("durable identity survives every clock; disconnected occupancy alone is released after grace", async () => {
  const clock = { t: 1_000_000 }; const msgs: Array<{ id: string; outcome: string }> = [];
  const s = svc({ clock, msgs: msgs as unknown[] });
  try {
    const r = await s.createLink("a", "b"); assert.ok(r.ok); if (!r.ok) return;
    await s.joinLink(r.call.id, "a", "ca"); await s.joinLink(r.call.id, "b", "cb");
    (s as unknown as { sweep(): void }).sweep(); // start the offline reconnect-grace clock
    clock.t += 60_000;
    (s as unknown as { sweep(): void }).sweep();
    assert.equal(s.isBusy("a"), false); // offline occupancy is released, identity is not
    assert.equal((await s.get_(r.call.id, "a")).ok, true);
    clock.t = r.call.createdAt + 6_000_000;
    const late = await s.joinLink(r.call.id, "b", "cb");
    assert.ok(late.ok && late.media); assert.equal(late.ok && late.call.id, r.call.id);
    assert.ok((await s.joinLink(r.call.id, "a", "ca2")).ok); // do not leave a ring pending across the final clock advance
    clock.t += 24 * 3_600_000; (s as unknown as { sweep(): void }).sweep();
    assert.ok(msgs.length > 0); assert.ok(msgs.every((m) => m.id === r.call.id));
    assert.equal((await s.get_(r.call.id, "a")).ok, true);
    assert.equal(s.rtcCall(r.call.id)?.link, true);
  } finally { s.dispose?.(); }
});

test("a leaver releases only their occupancy; the same empty room remains joinable", async () => {
  const seen: string[] = []; const msgs: Array<{ id: string; outcome: string }> = [];
  const s = svc({ hook: (e, id) => {
    seen.push(e);
    const state = e === "call:start" ? "ringing" : e === "call:accept" ? "answering" : "idle";
    return Promise.resolve({ status: 200, legs: { caller: { callId: id, leg: "caller", state, seq: 0 }, callee: { callId: id, leg: "callee", state, seq: 0 } } });
  }, msgs: msgs as unknown[] });
  try {
    const r = await s.createLink("a", "b"); assert.ok(r.ok); if (!r.ok) return;
    await s.joinLink(r.call.id, "a", "ca"); await s.joinLink(r.call.id, "b", "cb");
    assert.deepEqual(s.room(r.call.id, "a"), { ok: true, here: ["a", "b"] });
    const h = await s.hangup(r.call.id, "b"); assert.ok(h.ok); assert.equal(h.ok && h.call.phase, "calling");
    assert.equal(s.isBusy("b"), false); assert.equal(s.isBusy("a"), true);
    assert.deepEqual(s.room(r.call.id, "a"), { ok: true, here: ["a"] });
    await s.hangup(r.call.id, "a"); // everyone left; the durable room itself did not end
    assert.deepEqual(s.room(r.call.id, "a"), { ok: true, here: [] });
    assert.ok(msgs.length > 0); assert.ok(msgs.every((m) => m.id === r.call.id));
    assert.equal(msgs.at(-1)?.outcome, "completed");
    assert.ok(!seen.includes("call:hangup") && !seen.includes("call:end")); // media teardown never ends durable identity
    const back = await s.joinLink(r.call.id, "b", "cb2"); assert.ok(back.ok && back.media);
    assert.equal(back.ok && back.call.id, r.call.id);
    assert.equal(seen.filter((e) => e === "call:link").length, 4); // created + registered on every full join
  } finally { s.dispose?.(); }
});

test("join token: link joins get the normal short per-join token (no link deadline exists)", () => {
  const env = { OLCALL_URL: "wss://turn.openlounge.app/v1/call", OLCALL_TOKEN_SECRET: "olcall-link-test-secret-0123456789abcdef" };
  const now = 1_900_000_000_000;
  const m = olcallMediaFor({ id: "link-1", callerId: "a", calleeId: "b", link: true }, "b", env, now)!;
  assert.equal(m.expiresAt, Math.floor(now / 1000) + 300);
  assert.equal(m.token, signOlcallToken(env.OLCALL_TOKEN_SECRET, { callId: "link-1", userId: "b", role: "callee", exp: Math.floor(now / 1000) + 300, link: true }));
  // a year later the same link still mints a fresh join token
  assert.ok(olcallMediaFor({ id: "link-1", callerId: "a", calleeId: "b", link: true }, "a", env, now + 365 * 86_400_000));
});

test("rtcCall never hands a link deadline to the token minter (links never expire; normal per-join tokens)", async () => {
  const s = svc();
  try {
    const r = await s.createLink("a", "b"); assert.ok(r.ok); if (!r.ok) return;
    assert.equal((s.rtcCall(r.call.id) as Record<string, unknown> | null)?.linkExpiresAt, undefined);
    await s.joinLink(r.call.id, "a", "ca"); await s.joinLink(r.call.id, "b", "cb");
    assert.equal((s.rtcCall(r.call.id) as Record<string, unknown> | null)?.linkExpiresAt, undefined);
  } finally { s.dispose?.(); }
});

test("creator-left cleanup releases a disconnected occupant but never deletes the durable room", async () => {
  const clock = { t: 1_000_000 };
  const msgs: Array<{ id: string; outcome: string }> = [];
  const s = svc({ clock, msgs: msgs as unknown[] });
  try {
    const r = await s.createLink("a", "b"); assert.ok(r.ok); if (!r.ok) return;
    const j = await s.joinLink(r.call.id, "b", "cb"); assert.ok(j.ok);
    assert.ok((await s.joinLink(r.call.id, "a", "ca")).ok); // established call: this test exercises occupancy, not ring expiry
    (s as unknown as { _sweep: () => void })._sweep();
    clock.t += 60_000; (s as unknown as { _sweep: () => void })._sweep();
    assert.equal(s.isBusy("b"), false); // offline past reconnect grace: occupancy and credentials are released
    assert.equal(s.isBusy("a"), false); // a has not entered
    assert.ok(msgs.length > 0); assert.ok(msgs.every((m) => m.id === r.call.id));
    const again = await s.joinLink(r.call.id, "b", "cb2");
    assert.ok(again.ok); assert.equal(again.ok && again.call.id, r.call.id);
    assert.equal(s.rtcCall(r.call.id)?.link, true);
  } finally { s.dispose?.(); }
});
