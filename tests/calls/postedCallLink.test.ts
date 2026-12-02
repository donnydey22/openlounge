// Donny t6366u: a middle-➕ unique room is a plain https://openlounge.app/r/<slug> text message (auto-linkified,
// long-press copy), never the "Open Lounge call" card. Header-ring /call/<id> bubbles stay cards. Already-posted
// unique-room cards must also render as the plain link (back-compat). Posting still never rings (header video only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { postedCallLinkUrl, isCallSlug } from "../../src/lib/calls/slug";
import { linkify } from "../../src/lib/linkify";

test("t6366u postedCallLinkUrl: unique /r/ slugs only, always the canonical full https URL", () => {
  assert.equal(postedCallLinkUrl("https://openlounge.app/r/ubb-lsqk-nge"), "https://openlounge.app/r/ubb-lsqk-nge");
  assert.equal(postedCallLinkUrl("https://www.openlounge.app/r/bca-defg-hij/"), "https://openlounge.app/r/bca-defg-hij");
  assert.equal(postedCallLinkUrl("/r/tau-txqe-gej"), "https://openlounge.app/r/tau-txqe-gej");
  assert.equal(postedCallLinkUrl("http://localhost:3000/r/abc-defg-hij"), "https://openlounge.app/r/abc-defg-hij");
  assert.equal(postedCallLinkUrl("https://openlounge.app/r/ubb-lsqk-nge?x=1"), "https://openlounge.app/r/ubb-lsqk-nge");
  assert.equal(postedCallLinkUrl("https://openlounge.app/call/5b0c7f3e-uuid"), null);
  assert.equal(postedCallLinkUrl("https://openlounge.app/r/not-a-slug"), null);
  assert.equal(postedCallLinkUrl(""), null);
  assert.equal(postedCallLinkUrl(undefined), null);
  assert.ok(isCallSlug("ubb-lsqk-nge"));
});

test("t6366u the full URL autolinks as an in-app /r/<slug> path (join page, no confirm sheet)", () => {
  const toks = linkify("https://openlounge.app/r/ubb-lsqk-nge");
  const link = toks.find((t) => t.type === "link");
  assert.ok(link && link.type === "link");
  if (!link || link.type !== "link") return;
  assert.equal(link.kind, "internal");
  assert.equal(link.path, "/r/ubb-lsqk-nge");
  assert.equal(link.href, "https://openlounge.app/r/ubb-lsqk-nge");
});

test("t6366u renderer: unique-room call messages use MessageRow with the full URL; header-ring still uses the card", () => {
  const thread = readFileSync("src/components/chat/DmThread.tsx", "utf8");
  assert.match(thread, /postedCallLinkUrl\(m\.call\.url\)/);
  assert.match(thread, /m=\{\{ \.\.\.m, text: postedCallLinkUrl\(m\.call\.url\)! \}\}/);
  assert.match(thread, /m\.kind === "call" && m\.call \? \(\s*<CallMessageRow/);
  // posting still never joins or rings
  const post = thread.slice(thread.indexOf("const postCallLink"), thread.indexOf("const createCallLink"));
  assert.match(post, /"call:link", \{ peerId: peer\.id, join: false, post: true \}/);
  assert.doesNotMatch(post, /openPairRoom|openPeerLink|joinCreatedLink|call:join|shareLink/);
});

test("t6366u store: unique-room appends keep the plain URL as the message text (including later in-place updates)", () => {
  const store = readFileSync("server/store.ts", "utf8");
  const fn = store.slice(store.indexOf("appendCallMessage("), store.indexOf("callHistory("));
  assert.match(fn, /postedCallLinkUrl\(meta\.url\)/);
  assert.match(fn, /const text = posted \? posted/);
});
