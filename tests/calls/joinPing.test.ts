// G20 (Donny t6333u-t6335u, Nov 29 2026): entering the always-live pair room NEVER notifies the other person.
// Round 6 (Donny t6339u-t6341u, Nov 30): posted UNIQUE rooms (/r/abc-defg-hij) are the one exception: the other member
// gets "<name> joined your Open Lounge call — tap to join" (call:joined + push when backgrounded, never a ring). The
// canonical pair room (header ring, bottom share, its cards) stays silent on entry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { linkHarness } from "./linkRound4Harness";

const notices = (h: ReturnType<typeof linkHarness>) =>
  h.emitted.filter((e) => e.event === "call:joined" || e.event === "call:incoming" || e.event === "call:ringing");

test("G20 non-ring joins (middle card tap, bottom share, either member, foreground or background, reconnect) send 0 pings, 0 pushes, 0 rings", async () => {
  const h = linkHarness();
  try {
    const room = await h.service.createLink("a", "b", true);assert.ok(room.ok);if (!room.ok) return; // canonical pair room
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

test("G20 source: call:joined / push.joined only for posted unique rooms; the pair room path never emits them", () => {
  const svc = readFileSync("server/calls/service.ts", "utf8");
  const emits = [...svc.matchAll(/emitUser\([^)]*"call:joined"/g)];
  assert.equal(emits.length, 1, "one emitter");
  const at = svc.lastIndexOf("if(this.isPost(c)&&!wasJoined", emits[0].index!);
  assert.ok(at > 0 && emits[0].index! - at < 400, "guarded by isPost (slug rooms only)");
  assert.match(svc, /private isPost\(c:CallRec\)\{return isCallSlug\(c\.id\);\}/);
  const n = readFileSync("src/components/Notifier.tsx", "utf8");
  assert.match(n, /isCallSlug\(n\.callId\)/, "the page banner ignores any non-slug room");
});
