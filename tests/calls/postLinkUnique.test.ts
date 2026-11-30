// Round 6 A (Donny t6339u-t6341u, Nov 30 2026): the middle "Post an Open Lounge call link" option. Every tap = a NEW
// unique Meet-style room https://openlounge.app/r/abc-defg-hij posted as one fresh joinable card, exactly one invite
// notice to the other member (in-app / push, never a ring: 0 call:start, 0 incoming, 0 VoIP), the room stays live and
// joinable by both; the other member joining = "X joined" notice (+ push when backgrounded) and the join chime.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { linkHarness } from "./linkRound4Harness";
import { CALL_SLUG_RE, isCallSlug, newCallSlug } from "../../server/calls/slug";

const URL_RE = /^https:\/\/openlounge\.app\/r\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
const src = (p: string) => readFileSync(p, "utf8");

test("R6-A1 five posts -> five distinct /r/ URLs (regex), five fresh cards, five joinable rooms; ring room untouched", async () => {
  const h = linkHarness();
  try {
    const pair = await h.service.createLink("a", "b"); // the bottom option / ring room (canonical pair id)
    assert.ok(pair.ok && !isCallSlug(pair.call.id) && /\/call\//.test(pair.url));
    const urls: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await h.service.createLink("a", "b", true, { post: true });
      assert.ok(r.ok); if (!r.ok) return;
      assert.match(r.url, URL_RE);
      assert.equal(r.url, `https://openlounge.app/r/${r.call.id}`);
      urls.push(r.url);
    }
    assert.equal(new Set(urls).size, 5, "every post is a new room");
    const posted = h.messages.filter((m) => isCallSlug(m.id));
    assert.deepEqual(posted.map((m) => m.url), urls, "one card per post, in order, carrying its own URL");
    assert.ok(posted.every((m) => m.outcome === "pending"));
    assert.equal(h.posts.filter(Boolean).length, 5, "each card appended fresh at the bottom");
    for (const u of urls) {
      const id = u.split("/").pop()!;
      assert.ok((await h.service.joinLink(id, "b", `b-${id}`, "android", true, false)).ok, "peer joins " + id);
      assert.ok((await h.service.joinLink(id, "a", `a-${id}`, "ios", true, false)).ok, "poster joins " + id);
      await h.service.hangup(id, "a"); await h.service.hangup(id, "b"); // Leave (the room lives on)
      const g = await h.service.get_(id, "a", `g-${id}`);
      assert.ok(g.ok && g.call && g.call.phase !== "ended" && !g.call.roomRevoked, "room stays live empty");
    }
    const again = await h.service.createLink("a", "b");
    assert.ok(again.ok && again.call.id === pair.call.id, "the ring / bottom room is still the same canonical room");
  } finally { h.service.dispose(); }
});

test("R6-A2 each post = exactly ONE invite to the other member, 0 ring / incoming / VoIP", async () => {
  const h = linkHarness();
  try {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) { const r = await h.service.createLink("a", "b", true, { post: true }); assert.ok(r.ok); if (r.ok) ids.push(r.call.id); }
    assert.deepEqual(h.invites.map((x) => [x.userId, x.callId]), ids.map((id) => ["b", id]));
    assert.ok(h.invites.every((x) => URL_RE.test(x.url)));
    assert.equal(h.pushes.filter((p) => /^(incoming|repush):/.test(p)).length, 0, "no ring push / VoIP");
    assert.equal(h.events.filter((e) => e.event === "call:start" || e.event === "call:accept").length, 0, "no ring");
    assert.equal(h.emitted.filter((e) => /^call:(incoming|ringing|ringOut)$/.test(e.event)).length, 0);
  } finally { h.service.dispose(); }
});

test("R6-A3 the other member joining: 'X joined' notice to the poster (push only when backgrounded), once per entry", async () => {
  const h = linkHarness();
  try {
    const r = await h.service.createLink("a", "b", true, { post: true }); assert.ok(r.ok); if (!r.ok) return;
    assert.ok((await h.service.joinLink(r.call.id, "b", "b1", "android", true, false)).ok);
    const j = h.emitted.filter((e) => e.event === "call:joined");
    assert.equal(j.length, 1);
    assert.equal(j[0].userId, "a"); assert.equal(j[0].data.by, "b"); assert.equal(j[0].data.url, r.url);
    assert.equal(h.pushes.filter((p) => p.startsWith("joined:")).length, 0, "foreground poster: in-app only");
    // poster backgrounded: the joined push goes out (never a ring)
    await h.service.hangup(r.call.id, "b"); // she leaves
    h.foreground.delete("a");
    assert.ok((await h.service.joinLink(r.call.id, "b", "b2", "android", true, false)).ok);
    assert.deepEqual(h.pushes.filter((p) => p.startsWith("joined:")), [`joined:a:${r.call.id}:b`]);
    assert.equal(h.pushes.filter((p) => /^(incoming|repush):/.test(p)).length, 0);
    // poster enters too -> peer gets the notice (chime both sides)
    h.foreground.add("a");
    assert.ok((await h.service.joinLink(r.call.id, "a", "a1", "ios", true, false)).ok);
    const toB = h.emitted.filter((e) => e.event === "call:joined" && e.userId === "b");
    assert.equal(toB.length, 1); assert.equal(toB[0].data.inRoom, true);
  } finally { h.service.dispose(); }
});

test("R6-A4 the canonical pair room never notifies on entry (unchanged t6333u rule)", async () => {
  const h = linkHarness();
  try {
    const r = await h.service.createLink("a", "b", true, { post: false }); assert.ok(r.ok); if (!r.ok) return;
    assert.ok((await h.service.joinLink(r.call.id, "b", "b1", "web", true, false)).ok);
    assert.equal(h.emitted.filter((e) => e.event === "call:joined").length, 0);
    assert.deepEqual(h.invites, []);
  } finally { h.service.dispose(); }
});

test("R6-A5 slug: 3-4-3 lowercase from crypto randomInt, fresh per call, never reused (collision redraws)", async () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) { const s = newCallSlug(); assert.match(s, CALL_SLUG_RE); seen.add(s); }
  assert.ok(seen.size >= 1999, "26^10 space: no repeats in 2000 draws");
  const code = src("server/calls/slug.ts");
  assert.match(code, /from "node:crypto"/); assert.match(code, /randomInt/);
  const svc = src("server/calls/service.ts");
  const post = svc.slice(svc.indexOf("private async createPostLink"), svc.indexOf("private adoptLink"));
  assert.match(post, /const id=newCallSlug\(\);/, "a new draw inside every createPostLink call (no cache / no pair lookup)");
  assert.match(post, /this\.calls\.has\(id\)\|\|this\.aliases\.has\(id\)/);
  assert.match(post, /linkStore\?\.load\(id\)/, "persisted ids are checked too (survives restarts)");
  assert.doesNotMatch(post, /resolvePair|pairRooms/);
  // forced collision: the first drawn code "already exists" in the store -> the service draws again, never reuses it
  const h = linkHarness();
  try {
    const store = (h.service as unknown as { d: { linkStore: { load: (id?: string) => Promise<unknown[]> } } }).d.linkStore;
    const load = store.load.bind(store);
    const asked: string[] = [];
    store.load = async (id?: string) => { if (id) asked.push(id); return asked.length === 1 && id ? [{ id }] : load(id); };
    const r = await h.service.createLink("a", "b", true, { post: true }); assert.ok(r.ok); if (!r.ok) return;
    assert.ok(asked.length >= 2, "redrew after the collision");
    assert.notEqual(r.call.id, asked[0], "the taken code is never handed out");
    assert.equal(r.call.id, asked[1]);
  } finally { h.service.dispose(); }
});

test("R6-A6 page wiring: /r/<slug> opens the call join flow, linkify keeps it in-app, Notifier restores call:joined + chime", () => {
  const r = src("src/app/r/[slug]/page.tsx");
  assert.match(r, /isCallSlug\(/); assert.match(r, /CallLinkView/);
  assert.match(src("src/lib/linkify.ts"), /r\\\/\[a-z\]\{3\}-\[a-z\]\{4\}-\[a-z\]\{3\}/);
  const n = src("src/components/Notifier.tsx");
  assert.match(n, /socket\.on\("call:joined", onCallJoined\)/);
  assert.match(n, /isCallSlug\(n\.callId\)/);
  assert.match(n, /joined your Open Lounge call — tap to join/);
  assert.match(n, /playJoinChime\(\)/);
  const e = src("src/lib/calls/engine.ts");
  assert.match(e, /private onPeerArrived\(\)[\s\S]{0,300}isCallSlug\(id\)[\s\S]{0,300}playJoinChime\(\)/);
  const notifier = src("server/push/notifier.ts");
  assert.match(notifier, /posted an Open Lounge call link — tap to join/);
  assert.doesNotMatch(notifier.slice(notifier.indexOf("callInvite("), notifier.indexOf("callInvite(") + 900), /voip|ring\(/i);
  const b = src("server/creator/service.ts");
  assert.match(b, /isCallSlug|CALL_SLUG_RE|\[a-z\]\{3\}-\[a-z\]\{4\}-\[a-z\]\{3\}/, "brand pages can't take a call-room code");
});

test("R6-A7 join chime asset: its own file, distinct from the marimba ringer and message sounds", () => {
  const chime = readFileSync("public/sounds/ol_join_chime.mp3");
  const ring = readFileSync("public/sounds/ol_ringback_marimba.mp3");
  assert.ok(chime.length > 4000 && chime.length < 60_000);
  assert.notDeepEqual(chime.subarray(0, 4096), ring.subarray(0, 4096));
  const t = src("src/lib/calls/tones.ts");
  assert.match(t, /JOIN_CHIME_URL = "\/sounds\/ol_join_chime\.mp3"/);
});
