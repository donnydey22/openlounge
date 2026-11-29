import { test } from "node:test";
import assert from "node:assert/strict";
import { linkHarness } from "./linkRound4Harness";

const incoming = (h: ReturnType<typeof linkHarness>) => h.pushes.filter((p) => p.startsWith("incoming:"));
const joinedEvents = (h: ReturnType<typeof linkHarness>) => h.emitted.filter((e) => e.event === "call:joined");

test("middle link join with the other member offline sends one ordinary join push and no ring, including reconnect", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b");assert.ok(room.ok);if (!room.ok) return;
    h.connected.delete("b");h.foreground.delete("b");
    assert.ok((await h.service.joinLink(room.call.id, "a", "a1", "web", true, false)).ok);
    assert.deepEqual(h.joinPushes.map((p) => [p.userId, p.callId, p.by]), [["b", room.call.id, "a"]]);
    assert.equal(incoming(h).length, 0);
    assert.equal(joinedEvents(h).length, 1);
    assert.equal(joinedEvents(h)[0].userId, "b");assert.equal(joinedEvents(h)[0].data.by, "a");
    h.service.connClosed("a1", "a");
    assert.ok((await h.service.joinLink(room.call.id, "a", "a2", "web", true, false)).ok);
    assert.equal(h.joinPushes.length, 1, "reconnect inside the occupancy session must not re-ping");
    assert.equal(joinedEvents(h).length, 1);
    assert.equal(incoming(h).length, 0);
  } finally { h.service.dispose(); }
});

test("bottom share followed by the other pair member joining pings the absent sharer once and never rings", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b");assert.ok(room.ok);if (!room.ok) return;
    h.connected.delete("a");h.foreground.delete("a");
    assert.ok((await h.service.joinLink(room.call.id, "b", "b1", "web", true, false)).ok);
    assert.deepEqual(h.joinPushes.map((p) => [p.userId, p.callId, p.by]), [["a", room.call.id, "b"]]);
    assert.equal(incoming(h).length, 0);assert.equal(joinedEvents(h).length, 1);
    assert.equal(joinedEvents(h)[0].userId, "a");assert.equal(joinedEvents(h)[0].data.by, "b");
  } finally { h.service.dispose(); }
});

test("a join while the other pair member is already in the room in the foreground sends no join ping", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b");assert.ok(room.ok);if (!room.ok) return;
    assert.ok((await h.service.joinLink(room.call.id, "a", "a1", "web", true, false)).ok);
    const pushes = h.joinPushes.length;const events = joinedEvents(h).length;
    assert.ok((await h.service.joinLink(room.call.id, "b", "b1", "web", true, false)).ok);
    assert.equal(h.joinPushes.length, pushes);assert.equal(joinedEvents(h).length, events);
    assert.equal(incoming(h).length, 0);
  } finally { h.service.dispose(); }
});

test("header ring and its Accept path never emit the link-join notification", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "a1");assert.ok(room.ok);if (!room.ok) return;
    assert.ok((await h.service.joinLink(room.call.id, "b", "b1", "web", true, false)).ok);
    assert.equal(h.joinPushes.length, 0);assert.equal(joinedEvents(h).length, 0);
    assert.equal(incoming(h).length, 0, "foreground ring uses a socket, not a push");
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming").length, 1);
  } finally { h.service.dispose(); }
});

test("Donny t6285u: a backgrounded link creator already in the room gets one ordinary join push when the other joins; never a ring", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b");assert.ok(room.ok);if (!room.ok) return;
    assert.ok((await h.service.joinLink(room.call.id, "a", "a1", "web", true, false)).ok);
    h.foreground.delete("a"); // waiter put the app in the background while waiting in the room
    const pushes = h.joinPushes.length;
    assert.ok((await h.service.joinLink(room.call.id, "b", "b1", "ios", true, false)).ok);
    assert.deepEqual(h.joinPushes.slice(pushes).map((p) => [p.userId, p.callId, p.by]), [["a", room.call.id, "b"]]);
    assert.equal(incoming(h).length, 0);assert.equal(h.emitted.filter((e) => e.event === "call:incoming").length, 0);
    assert.equal(h.events.filter((e) => e.event === "call:start").length, 0);
    assert.equal(joinedEvents(h).filter((e) => e.userId === "a").length, 0, "the in-room tile is the socket signal; no join banner");
    assert.ok(h.emitted.some((e) => e.userId === "a" && e.event === "call:peer" && e.data.userId === "b" && e.data.online));
    // Reconnect inside the same occupancy session never re-pings.
    h.service.connClosed("b1", "b");
    assert.ok((await h.service.joinLink(room.call.id, "b", "b2", "ios", true, false)).ok);
    assert.equal(h.joinPushes.length, pushes + 1);
  } finally { h.service.dispose(); }
});
