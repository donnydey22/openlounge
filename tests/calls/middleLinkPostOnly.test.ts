// Donny t6333u-t6335u (Nov 29 2026, IPA 150 phone test): the middle ➕ option must ONLY put a joinable link card in the
// chat. No ring, no call screen / auto-join / "Waiting for…" bar for the poster. Tapping the card (either side) joins.
// Round 6 (Donny t6339u-t6341u, Nov 30): every post is a NEW unique room (/r/abc-defg-hij) and alerts the other member
// exactly once (call_invite: in-app / push, never a ring). Must-pass gates G21-G25 (+ postLinkUnique R6-A1..A7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { linkHarness } from "./linkRound4Harness";
import { callCardToUpdate } from "../../server/callCard";
import { shouldReload } from "../../src/lib/staleReload";

const src = (p: string) => readFileSync(p, "utf8");

test("G21 middle post: 0 ring, exactly 1 invite each, nobody joined, one fresh card per post in its own NEW room", async () => {
  const h = linkHarness();
  try {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await h.service.createLink("a", "b", true, { post: true });
      assert.ok(r.ok); if (r.ok) ids.push(r.call.id);
    }
    assert.equal(new Set(ids).size, 3, "a new room per post");
    assert.deepEqual(h.pushes, ids.map((id) => `invite:b:${id}`), "exactly one invite per post, no ring push");
    assert.deepEqual(h.emitted.filter((e) => /^call:(incoming|joined|ringing|ringOut|peer)$/.test(e.event)), []);
    assert.equal(h.events.filter((e) => e.event === "call:start" || e.event === "call:accept").length, 0);
    assert.deepEqual(h.posts, [true, true, true], "each middle post asks for exactly one fresh card");
    assert.deepEqual(h.messages.map((m) => m.id), ids);
    assert.ok(h.messages.every((m) => m.outcome === "pending"), "joinable cards");
    for (const id of ids) {
      const rec = (h.service as unknown as { calls: Map<string, { link: { joined: Set<string> } }> }).calls.get(id)!;
      assert.equal(rec.link.joined.size, 0, "posting never joins anyone");
    }
    // bottom Create link (no post) keeps updating the canonical card in place
    await h.service.createLink("a", "b");
    assert.equal(h.posts.at(-1), false);
  } finally { h.service.dispose(); }
});

test("G21 card placement: fresh appends one card at the end unless the newest message already is that card", () => {
  type M = { kind?: string; call?: { id: string }; text?: string };
  const card: M = { kind: "call", call: { id: "r1" } };
  assert.equal(callCardToUpdate<M>([card, { text: "hi" }], "r1", true), undefined, "card buried under chat -> append new");
  assert.equal(callCardToUpdate<M>([{ text: "hi" }, card], "r1", true), card, "newest message is the card -> no duplicate");
  assert.equal(callCardToUpdate<M>([card, { text: "hi" }], "r1", false), card, "non-post updates in place");
  const newer: M = { kind: "call", call: { id: "r1" } };
  assert.equal(callCardToUpdate<M>([card, { text: "x" }, newer, { text: "y" }], "r1", false), newer, "updates go to the newest card");
  assert.equal(callCardToUpdate<M>(undefined, "r1", true), undefined);
});

test("G22 the posted card joins the live room for either member, room stays live through join/leave/rejoin", async () => {
  const h = linkHarness();
  try {
    const r = await h.service.createLink("a", "b", true, { post: true });assert.ok(r.ok);if (!r.ok) return;
    for (let i = 0; i < 5; i++) {
      assert.ok((await h.service.joinLink(r.call.id, "b", `b${i}`, "ios", true, false)).ok, "callee taps card");
      assert.ok((await h.service.joinLink(r.call.id, "a", `a${i}`, "web", true, false)).ok, "poster taps card");
      h.service.connClosed(`a${i}`, "a");
      const g = await h.service.get_(r.call.id, "b", `gb${i}`);
      assert.ok(g.ok && g.call && g.call.phase !== "ended" && !g.call.roomRevoked, "room alive with one member left");
      h.service.connClosed(`b${i}`, "b");
      const empty = await h.service.get_(r.call.id, "a", `ga${i}`);
      assert.ok(empty.ok && empty.call && empty.call.phase !== "ended", "room alive when empty");
    }
    assert.deepEqual(h.pushes.filter((p) => !p.startsWith("invite:") && !p.startsWith("joined:")), [], "never a ring push");
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming").length, 0);
  } finally { h.service.dispose(); }
});

test("G22 page: card tap opens the room by its URL; middle ➕ never joins", () => {
  const thread = src("src/components/chat/DmThread.tsx");
  const bubble = thread.slice(thread.indexOf("const openCallBubble"), thread.indexOf("const autoCalled"));
  assert.match(bubble, /callEngine\.openFromLink\(id, false\)/);
  const post = thread.slice(thread.indexOf("const postCallLink"), thread.indexOf("const createCallLink"));
  assert.match(post, /"call:link", \{ peerId: peer\.id, join: false, post: true \}/);
  assert.doesNotMatch(post, /openPairRoom|openPeerLink|joinLink|call:join|ring: ?true/);
});

test("G23 (updated t6349u) the deleted green in-call bar never returns: bans only the old pill text and symbols", () => {
  const overlay = src("src/components/calls/CallOverlay.tsx");
  const mini = src("src/components/calls/CallMiniWindow.tsx");
  for (const f of [overlay, mini]) assert.doesNotMatch(f, /Tap to return|function MiniBar|<MiniBar|call-minibar|Waiting for [^"]*· Tap/);
  assert.doesNotMatch(src("src/lib/calls/engine.ts"), /setMinimized\(/, "old minimize API (the green bar's) stays deleted");
  // the new minimize is the floating mini window
  assert.match(overlay, /<CallMiniWindow s=\{s\} \/>/);
});

test("G24 stale page guard: reload only onto a changed build, never in a call, once per build", () => {
  assert.equal(shouldReload("d1", "d2", false, null), true);
  assert.equal(shouldReload("d1", "d2", true, null), false, "never during a call");
  assert.equal(shouldReload("d1", "d1", false, null), false);
  assert.equal(shouldReload(null, "d2", false, null), false);
  assert.equal(shouldReload("d1", null, false, null), false);
  assert.equal(shouldReload("d1", "d2", false, "d2"), false, "no reload loop");
  assert.match(src("server/http.ts"), /url === "\/api\/version"[\s\S]{0,200}RAILWAY_DEPLOYMENT_ID/);
  assert.match(src("src/components/calls/CallProvider.tsx"), /installStaleReload\(/);
});
