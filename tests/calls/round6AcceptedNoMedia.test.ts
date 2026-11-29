// FIX_ROUND6 P0-A (Donny t6288u): an Accept that never reached media is a dismissed ring. The next header press rings
// normally whether the invitee's app stayed connected or was killed and reopened; a real media join is never evicted.
import "./env";
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkHarness } from "./linkRound4Harness";
import { forwardOlcallEvent, olcallEventQueue } from "../../server/calls/olcallToken";
import { olcallStubMedia, olcallStubState } from "./olcallStub";

async function harness() {
  for (let n = 0; n < 50 && !process.env.OLCALL_EVENT_URL; n++) await new Promise((r) => setTimeout(r, 10));
  const send = olcallEventQueue((event, id, meta) => forwardOlcallEvent(event, id, process.env, Date.now(), fetch, meta));
  return linkHarness((event, id, meta) => send(event, id, meta));
}
type H = Awaited<ReturnType<typeof harness>>;

/** a rings b, b taps Accept but no media leg ever joins, a hangs up; returns the room and the dead invitation. */
async function acceptedThenCallerHangup(h: H) {
  const first = await h.service.start("a", "b", true, "a1");assert.ok(first.ok);if (!first.ok) throw new Error("start");
  const id = first.call.id;const previous = first.call.invitationId!;
  assert.ok((await h.service.accept(id, "b", "b1")).ok);
  assert.equal(olcallStubState(id)?.callee.state, "answering");
  assert.ok((await h.service.hangup(id, "a")).ok);
  assert.ok(h.record(id).link.joined.has("b"), "precondition: the Accept left b as a (never-present) occupant");
  return { id, previous };
}

async function headerRingsAgain(h: H, id: string, previous: string, bConn?: string) {
  const at = h.emitted.length;const messages = h.messages.length;
  const next = await h.service.start("a", "b", true, "a2");
  assert.ok(next.ok, JSON.stringify(next));if (!next.ok) return;
  assert.equal(next.ringFailed, undefined);
  const current = h.record(id).invitation.id as string;assert.notEqual(current, previous);
  const incoming = h.emitted.slice(at).filter((e) => e.userId === "b" && e.event === "call:incoming" && e.data.call.invitationId === current);
  assert.equal(incoming.length, 1, "the next header press must ring the invitee");
  assert.ok(h.events.some((e) => e.event === "call:hangup" && e.meta?.invitationId === previous), "the stale Accept is terminated in olcall");
  assert.equal(olcallStubState(id)?.invitationId, current);assert.equal(olcallStubState(id)?.callee.state, "ringing");
  assert.ok(!h.record(id).link.joined.has("b"), "the never-present occupant is not counted as present");
  assert.equal(h.messages.slice(messages).filter((m: any) => m.outcome === "completed" && m.durationSec > 0).length, 0, "no call duration for a call that never had media");
  if (bConn) assert.equal(h.record(id).invitation.inviteeId, "b");
}

test("accepted-no-media, invitee stays connected: the next header press rings normally", async () => {
  const h = await harness();
  try {
    const { id, previous } = await acceptedThenCallerHangup(h);
    h.clock.now += 2_000;
    await headerRingsAgain(h, id, previous, "b1");
  } finally { h.service.dispose(); }
});

test("accepted-no-media, invitee app killed and reopened: the next header press rings the reopened app", async () => {
  const h = await harness();
  try {
    const { id, previous } = await acceptedThenCallerHangup(h);
    h.service.connClosed("b1", "b"); // process killed: socket gone, no leave request
    h.clock.now += 3_000; // relaunched with a fresh socket (connected, foreground)
    await headerRingsAgain(h, id, previous);
  } finally { h.service.dispose(); }
});

test("accepted-no-media on the invitee's own header press: the old caller is rung (roles reverse)", async () => {
  const h = await harness();
  try {
    const { id } = await acceptedThenCallerHangup(h);
    h.clock.now += 2_000;
    const at = h.emitted.length;
    const next = await h.service.start("b", "a", true, "b9");assert.ok(next.ok);if (!next.ok) return;
    // b itself is the stale occupant; b pressing the header is b's own (re)join, so a is rung.
    assert.equal(h.emitted.slice(at).filter((e) => e.userId === "a" && e.event === "call:incoming").length, 1);
    assert.equal(h.record(id).link.joined.size, 1);
  } finally { h.service.dispose(); }
});

test("a genuine media join is never evicted: the next header press joins the peer instead of ringing", async () => {
  const h = await harness();
  try {
    const first = await h.service.start("a", "b", true, "a1");assert.ok(first.ok);if (!first.ok) return;
    const id = first.call.id;
    assert.ok((await h.service.accept(id, "b", "b1")).ok);
    olcallStubMedia(id, "callee", true); // b's media socket joined (web cache still says Answering)
    assert.ok((await h.service.hangup(id, "a")).ok);
    h.clock.now += 5_000;
    const at = h.emitted.length;
    const again = await h.service.start("a", "b", true, "a2");assert.ok(again.ok);if (!again.ok) return;
    assert.equal(h.emitted.slice(at).filter((e) => e.event === "call:incoming").length, 0);
    assert.ok(h.record(id).link.joined.has("b"));assert.equal(again.call.phase, "active");
  } finally { h.service.dispose(); }
});

test("inside the accept-to-media grace an answering invitee is still treated as joining", async () => {
  const h = await harness();
  try {
    const { id } = await acceptedThenCallerHangup(h);
    const at = h.emitted.length;
    const again = await h.service.start("a", "b", true, "a2");assert.ok(again.ok);
    assert.equal(h.emitted.slice(at).filter((e) => e.event === "call:incoming").length, 0);
    assert.ok(h.record(id).link.joined.has("b"));
  } finally { h.service.dispose(); }
});

test("a middle-row join also clears a stale Accept and pings the absent member instead of counting it present", async () => {
  const h = await harness();
  try {
    const { id } = await acceptedThenCallerHangup(h);
    h.clock.now += 2_000;
    const pings = h.emitted.filter((e) => e.event === "call:joined").length;
    assert.ok((await h.service.joinLink(id, "a", "a3", "web", true, false)).ok);
    assert.ok(!h.record(id).link.joined.has("b"));
    assert.equal(h.emitted.filter((e) => e.event === "call:joined" && e.userId === "b").length, pings + 1);
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming" && e.data.call.invitationId !== undefined).length, 1, "only the original ring");
  } finally { h.service.dispose(); }
});

test("live revocation check: an owner revoke written by another instance is honored at resolution for pair members too", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b");assert.ok(room.ok);if (!room.ok) return;
    const row = h.rows.get(room.call.id)!;
    h.rows.set(row.id, { ...row, revokedAt: h.clock.now, revokedBy: "a", revokeReason: "owner" }); // not via this process
    for (const u of ["a", "b", "c"]) {
      const view = await h.service.get_(room.call.id, u, `g${u}`);assert.equal(view.ok, false);assert.equal(!view.ok && view.reason, "revoked");
      const join = await h.service.joinLink(room.call.id, u, `j${u}`);assert.equal(join.ok, false);assert.equal(!join.ok && join.reason, "revoked");
    }
    const fresh = await h.service.createLink("b", "a");assert.ok(fresh.ok);assert.notEqual(fresh.ok && fresh.call.id, room.call.id);
  } finally { h.service.dispose(); }
});

test("ring timeout, decline and cancel never revoke; the live row stays joinable for both members", async () => {
  for (const end of ["timeout", "decline", "cancel"] as const) {
    const h = linkHarness();
    try {
      const r = await h.service.start("a", "b", true, "a1");assert.ok(r.ok);if (!r.ok) return;
      if (end === "decline") await h.service.decline(r.call.id, "b", r.call.invitationId ?? undefined);
      else if (end === "cancel") await h.service.hangup(r.call.id, "a");
      else { h.clock.now += 31_000; await h.service.get_(r.call.id, "b", "gb"); await h.service.hangup(r.call.id, "a"); }
      assert.equal(h.rows.get(r.call.id)?.revokedAt ?? null, null, end);
      for (const u of ["b", "a"]) { const j = await h.service.joinLink(r.call.id, u, `${u}-${end}`);assert.ok(j.ok, `${end}/${u}`);assert.equal(j.ok && j.call.id, r.call.id); }
    } finally { h.service.dispose(); }
  }
});
