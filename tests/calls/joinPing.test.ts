// G20 (Donny t6333u-t6335u, Nov 29 2026): entering the always-live pair room NEVER notifies the other person.
// The Meet-style "<name> joined your Open Lounge call — tap to join" socket ping (call:joined) and its push were
// deleted: only the DM header video icon rings. A posted link card is the only invitation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { linkHarness } from "./linkRound4Harness";

const notices = (h: ReturnType<typeof linkHarness>) =>
  h.emitted.filter((e) => e.event === "call:joined" || e.event === "call:incoming" || e.event === "call:ringing");

test("G20 non-ring joins (middle card tap, bottom share, either member, foreground or background, reconnect) send 0 pings, 0 pushes, 0 rings", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b", true, { post: true });assert.ok(room.ok);if (!room.ok) return;
    for (const bg of [false, true]) {
      if (bg) { h.connected.delete("b"); h.foreground.delete("b"); h.foreground.delete("a"); }
      assert.ok((await h.service.joinLink(room.call.id, "a", `a-${bg}`, "web", true, false)).ok);
      assert.ok((await h.service.joinLink(room.call.id, "b", `b-${bg}`, "ios", true, false)).ok);
      h.service.connClosed(`a-${bg}`, "a"); h.service.connClosed(`b-${bg}`, "b");
      assert.ok((await h.service.joinLink(room.call.id, "a", `a2-${bg}`, "android", true, false)).ok);
      h.service.connClosed(`a2-${bg}`, "a");
    }
    assert.deepEqual(notices(h), []);
    assert.deepEqual(h.pushes, []);
    assert.equal(h.events.filter((e) => e.event === "call:start").length, 0);
  } finally { h.service.dispose(); }
});

test("G20 header ring still rings exactly once and its Accept never emits a join ping", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.start("a", "b", true, "a1");assert.ok(room.ok);if (!room.ok) return;
    assert.ok((await h.service.joinLink(room.call.id, "b", "b1", "web", true, false)).ok);
    assert.equal(h.emitted.filter((e) => e.event === "call:joined").length, 0);
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming").length, 1);
  } finally { h.service.dispose(); }
});

test("G20 source: no call:joined emitter, push, or page banner remains", () => {
  const svc = readFileSync("server/calls/service.ts", "utf8");
  assert.doesNotMatch(svc, /emitUser\([^)]*"call:joined"/);
  assert.doesNotMatch(svc, /push\?\.joined/);
  assert.doesNotMatch(readFileSync("server/push/notifier.ts", "utf8"), /callJoined|call_joined/);
  assert.doesNotMatch(readFileSync("src/components/Notifier.tsx", "utf8"), /call:joined|joined your Open Lounge call/);
});
