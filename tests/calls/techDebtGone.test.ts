// Donny t6346u (Nov 30 2026): "no conflicts with any technical debt or old code". Round 6 deleted the old / duplicate
// paths that touched the post-link, ringback and remote-video behaviour (listed in CALL_MATRIX_SOURCE_OF_TRUTH.md
// "Removed tech debt"). These static gates fail if any deleted path or symbol comes back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(p, "utf8");
const code = (p: string) => src(p).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n"); // comments may name history

test("TD-1 tones: one ringback (the marimba file); the synthesized 440+480 Hz pattern is gone", () => {
  const t = code("src/lib/calls/tones.ts");
  assert.doesNotMatch(t, /\[440, 480\]|outgoing: \{ period/);
  assert.doesNotMatch(t, /\bPATTERNS\b|renderWav\(|wavCache/);
  assert.match(t, /RINGBACK_URL = "\/sounds\/ol_ringback_marimba\.mp3"/);
  assert.match(t, /renderIncomingWav\(\)/);
});

test("TD-2 engine: the dead native-connect deferral and the ring-first caller ui 'outgoing' are gone", () => {
  const e = code("src/lib/calls/engine.ts");
  assert.doesNotMatch(e, /deferNativeConnect/);
  assert.doesNotMatch(e, /ui: "outgoing"|ui === "outgoing"/);
  assert.doesNotMatch(e, /export type CallUi = [^;]*"outgoing"/);
  for (const f of ["src/components/calls/CallOverlay.tsx", "src/components/calls/stageStatus.tsx", "src/components/calls/CallProvider.tsx"])
    assert.doesNotMatch(code(f), /ui === "outgoing"/, f);
});

test("TD-3 server: posts never reach the canonical pair path; one foreground decision for call_joined", () => {
  const s = code("server/calls/service.ts");
  assert.equal((s.match(/opts\.post\s*===\s*true/g) || []).length, 1, "only the createPostLink dispatch reads opts.post");
  assert.doesNotMatch(s, /postRoom\([^)]*opts\.post/);
  const n = src("server/push/notifier.ts");
  const joined = n.slice(n.indexOf("async callJoined("), n.indexOf("}", n.indexOf("async callJoined(")));
  assert.doesNotMatch(joined, /isForeground/, "the service decides foreground once before push.joined");
});

test("TD-4 one page path per call room: /r/<code> for posts everywhere (no /call/<slug> second form)", () => {
  assert.match(src("src/lib/calls/slug.ts"), /export const callPagePath/);
  assert.match(code("src/components/calls/CallLinkView.tsx"), /callPagePath\(callId\)/);
  assert.match(code("src/components/calls/CallLinkLanding.tsx"), /callPagePath\(callId\)/);
  assert.doesNotMatch(code("src/components/calls/CallLinkView.tsx"), /router\.replace\(`\/call\/\$\{callId\}/);
});
