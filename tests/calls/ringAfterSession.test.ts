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

async function successor(h: Awaited<ReturnType<typeof harness>>, callId: string, previous: string) {
  const at = h.emitted.length;
  const next = await h.service.start("a", "b", true, `caller-${previous}`);
  assert.ok(next.ok, JSON.stringify(next));if (!next.ok) return;
  assert.equal(next.ringFailed, undefined);
  const current = h.record(callId).invitation.id as string;
  assert.notEqual(current, previous);
  const frames = h.emitted.slice(at);
  const incoming = frames.find((e) => e.userId === "b" && e.event === "call:incoming" && e.data.call.invitationId === current);
  assert.ok(incoming, "successor invitation must ring the invitee");
  const states = frames.filter((e) => e.userId === "b" && e.event === "call:state" && e.data.invitationId === current);
  assert.ok(states.length, "successor must relay its own generation");
  assert.equal(states[0].data.call.phase, "ringing");
  assert.equal(states[0].data.state.state, "ringing");
  assert.equal(states.filter((e) => e.data.call.phase === "ended").length, 0);
  assert.equal(olcallStubState(callId)?.callee.state, "ringing");
  assert.equal(olcallStubState(callId)?.callee.seq, 1);
  return current;
}

test("successor header ring after an accepted, in-room, hung-up session uses fresh seq 1 snapshots", async () => {
  const h = await harness();
  try {
    const first = await h.service.start("a", "b", true, "a1");assert.ok(first.ok);if (!first.ok) return;
    const id = first.call.id;const previous = first.call.invitationId!;
    assert.ok((await h.service.accept(id, "b", "b1")).ok);
    olcallStubMedia(id, "caller", true);olcallStubMedia(id, "callee", true);
    assert.equal(olcallStubState(id)?.done, true);
    assert.ok((await h.service.hangup(id, "a")).ok);
    assert.ok((await h.service.hangup(id, "b")).ok);
    olcallStubMedia(id, "caller", false);olcallStubMedia(id, "callee", false);
    await successor(h, id, previous);
  } finally { h.service.dispose(); }
});

test("successor header ring after Decline cannot inherit the declined terminal snapshot", async () => {
  const h = await harness();
  try {
    const first = await h.service.start("a", "b", true, "a1");assert.ok(first.ok);if (!first.ok) return;
    const previous = first.call.invitationId!;
    assert.ok((await h.service.decline(first.call.id, "b", previous)).ok);await h.flush();
    await successor(h, first.call.id, previous);
  } finally { h.service.dispose(); }
});

test("successor header ring after caller Cancel cannot inherit the cancelled terminal snapshot", async () => {
  const h = await harness();
  try {
    const first = await h.service.start("a", "b", true, "a1");assert.ok(first.ok);if (!first.ok) return;
    const previous = first.call.invitationId!;
    assert.ok((await h.service.hangup(first.call.id, "a")).ok);await h.flush();
    await successor(h, first.call.id, previous);
  } finally { h.service.dispose(); }
});

test("successor header ring after timeout cannot inherit the expired terminal snapshot", async () => {
  const h = await harness();
  try {
    const first = await h.service.start("a", "b", true, "a1");assert.ok(first.ok);if (!first.ok) return;
    const previous = first.call.invitationId!;
    h.clock.now += 1_600;(h.service as any).timeout(first.call.id, previous);await h.flush();
    await successor(h, first.call.id, previous);
  } finally { h.service.dispose(); }
});

test("Accept without media then invitee hangup terminates that invitation and the next header ring arrives within 1 s", async () => {
  const h = await harness();
  try {
    const first = await h.service.start("a", "b", true, "a1");assert.ok(first.ok);if (!first.ok) return;
    const id = first.call.id;const previous = first.call.invitationId!;
    assert.ok((await h.service.accept(id, "b", "b1")).ok);
    assert.equal(olcallStubState(id)?.callee.state, "answering");
    assert.equal(olcallStubState(id)?.done, false);
    assert.ok((await h.service.hangup(id, "b")).ok);
    const terminal = h.events.find((e) => e.event === "call:hangup" && e.meta?.invitationId === previous);
    assert.ok(terminal);assert.equal(terminal.meta?.ringTo, "callee");assert.equal(olcallStubState(id)?.done, true);
    const began = Date.now();const current = await successor(h, id, previous);
    assert.ok(current);assert.ok(Date.now() - began < 1_000, "successor ring exceeded one second");
  } finally { h.service.dispose(); }
});

test("a stale accepted invitation gets exactly one terminal plus one start retry, and persistent failure is reported", async () => {
  const h = await harness();
  try {
    const first = await h.service.start("a", "b", true, "a1");assert.ok(first.ok);if (!first.ok) return;
    const id = first.call.id;const previous = first.call.invitationId!;
    assert.ok((await h.service.accept(id, "b", "b1")).ok);
    // Reproduce a lost app process: occupancy disappears without its leave request reaching the service.
    const rec = h.record(id);rec.link.joined.delete("b");(h.service as any).live.delete("b");rec.conns.delete("b");
    const before = h.events.length;const current = await successor(h, id, previous);
    assert.ok(current);
    const recovery = h.events.slice(before).map((e) => `${e.event}:${e.meta?.invitationId ?? ""}`);
    assert.deepEqual(recovery, [`call:link:${""}`, `call:link:${""}`, `call:start:${current}`, `call:hangup:${previous}`, `call:start:${current}`]);

    // A second unfinished generation makes the one permitted retry fail; admission remains ok but the caller is told.
    assert.ok((await h.service.accept(id, "b", "b2")).ok);
    rec.link.joined.delete("b");(h.service as any).live.delete("b");rec.conns.delete("b");
    const send = olcallEventQueue((event, call, meta) => forwardOlcallEvent(event, call, process.env, Date.now(), fetch, meta));
    h.setHook(async (event, call, meta) => {
      if (event === "call:start" && meta?.invitationId !== current) return { status: 409, legs: {} };
      return send(event, call, meta);
    });
    const failed = await h.service.start("a", "b", true, "a3");
    assert.ok(failed.ok);assert.equal(failed.ringFailed, true);assert.equal(failed.reason, "ring_failed");
    assert.match(failed.error ?? "", /Couldn't ring/);
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming" && e.data.call.invitationId === h.record(id).invitation.id).length, 0);
  } finally { h.service.dispose(); }
});
