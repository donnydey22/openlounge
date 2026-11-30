import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CallLinkLanding, callAppHref } from "../../src/components/calls/CallLinkLanding";

test("signed-out call landing renders all three actions and preserves the room in the custom scheme", () => {
  const html = renderToStaticMarkup(createElement(CallLinkLanding, { callId: "room_1", android: false, onSignIn: () => {} }));
  assert.match(html, /Join Open Lounge call/);
  assert.match(html, /Open in app/); assert.match(html, /Sign in to join on the web/); assert.match(html, /Get the app/);
  assert.match(html, /href="openlounge:\/\/call\/room_1"/);
  assert.match(html, /href="\/download"/);
  assert.equal(callAppHref("room_1", true), "intent://call/room_1#Intent;scheme=openlounge;package=com.donnydey.openlounge;S.browser_fallback_url=https%3A%2F%2Fopenlounge.app%2Fcall%2Froom_1;end");
});

test("sign-in keeps the exact call URL and signed-in page entry invokes openFromLink instead of the landing", () => {
  const page = readFileSync("src/components/calls/CallLinkView.tsx", "utf8") /* round 6: /call/[id] and /r/[slug] share CallLinkView */;
  const gate = readFileSync("src/components/AuthGate.tsx", "utf8");
  assert.match(page, /params\.set\("signin", "1"\)/);
  // round 6 (t6346u): the sign-in step stays on the room's one page path (/r/<code> for posts, /call/<id> otherwise)
  assert.match(page, /router\.replace\(`\$\{callPagePath\(callId\)\}\?\$\{params\.toString\(\)\}`\)/);
  // and AuthGate must mount AuthFlow there: a call room is never a public page while ?signin=1 (no landing loop)
  assert.match(gate, /if \(!callRoom && \/\^\\\/\(u\\\/\|r\\\//);
  assert.match(page, /if \(status === "signedOut"\)[\s\S]*<CallLinkLanding/);
  assert.match(page, /if \(done\.current \|\| !connected \|\| !me \|\| !id\) return/);
  assert.match(page, /callEngine\.openFromLink\(String\(id\), q\.get\("accept"\) === "1"\)/);
  assert.match(gate, /status === "signedOut"[\s\S]*signin !== "1"[\s\S]*return <>\{children\}<\/>/);
  assert.match(gate, /if \(status === "signedOut" \|\| \(status === "ready" && onboarding\)\) return <AuthFlow \/>/);
});
