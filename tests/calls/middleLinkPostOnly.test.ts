// Donny t6333u-t6335u (Nov 29 2026, IPA 150 phone test): the middle ➕ option must ONLY put a joinable link card in the
// chat. No ring, no push, no banner for the other person, no call screen / auto-join / "Waiting for…" bar for the poster.
// Tapping the card (either side) joins the always-live room. Must-pass gates G21-G25.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { linkHarness } from "./linkRound4Harness";
import { callCardToUpdate } from "../../server/callCard";
import { shouldReload } from "../../src/lib/staleReload";

const src = (p: string) => readFileSync(p, "utf8");

test("G21 middle post: 0 ring, 0 push, 0 notice, nobody joined, exactly one fresh card per post", async () => {
  const h = linkHarness();
  try {
    for (let i = 0; i < 3; i++) {
      const r = await h.service.createLink("a", "b", true, { post: true });
      assert.ok(r.ok);
    }
    assert.deepEqual(h.pushes, []);
    assert.deepEqual(h.emitted.filter((e) => /^call:(incoming|joined|ringing|ringOut|peer)$/.test(e.event)), []);
    assert.equal(h.events.filter((e) => e.event === "call:start" || e.event === "call:accept").length, 0);
    assert.deepEqual(h.posts, [true, true, true], "each middle post asks for exactly one fresh card");
    const id = h.messages[0].id;
    assert.ok(h.messages.every((m) => m.id === id && m.outcome === "pending"), "same always-live room, joinable card");
    const rec = (h.service as unknown as { calls: Map<string, { link: { joined: Set<string> } }> }).calls.get(id)!;
    assert.equal(rec.link.joined.size, 0, "posting never joins anyone");
    // bottom Create link (no post) keeps updating in place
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
    assert.deepEqual(h.pushes, []);
    assert.equal(h.emitted.filter((e) => e.event === "call:incoming" || e.event === "call:joined").length, 0);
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

test("G23 no green in-call bar / 'Tap to return' / minimize on web (iOS + Android gates live in their repos)", () => {
  const overlay = src("src/components/calls/CallOverlay.tsx");
  assert.doesNotMatch(overlay, /Tap to return|function MiniBar|call-minimize|setMinimized/);
  assert.doesNotMatch(src("src/lib/calls/engine.ts"), /setMinimized\(/);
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
