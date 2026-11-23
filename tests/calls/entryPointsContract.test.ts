import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const thread = readFileSync("src/components/chat/DmThread.tsx", "utf8");
const actions = readFileSync("src/components/rooms/DmRoomActions.tsx", "utf8");
const engine = readFileSync("src/lib/calls/engine.ts", "utf8");
const bubble = readFileSync("src/components/calls/CallMessageRow.tsx", "utf8");
const matches = (source: string, re: RegExp) => assert.ok(re.test(source), re.toString());
const misses = (source: string, re: RegExp) => assert.ok(!re.test(source), `unexpected ${re}`);

test("header, Talk Live Start, and Create Link share the same deduplicated resolved-room operation", () => {
  const flow = thread.slice(thread.indexOf("const openPairRoom"), thread.indexOf("const autoCalled"));
  matches(flow, /if \(roomFlow\.current\) return roomFlow\.current/);
  matches(flow, /"call:link", \{ peerId: peer\.id \}/);
  matches(flow, /await callEngine\.joinCreatedLink\(r\.call\)/);
  matches(flow, /const callPeer = .*openPairRoom/);
  matches(flow, /const startLinkCall = .*openPairRoom/);
  matches(flow, /const createCallLink = useCallback/);
  matches(flow, /const opened = await openPairRoom\(\)/);
  misses(flow, /"dm:send"|prejoinLink|joinFromPrejoin/);
  const share = flow.slice(flow.indexOf("const createCallLink"));
  assert.ok(share.indexOf("await openPairRoom()") < share.indexOf("navigator.share"), "Share is secondary to successful room entry");
});

test("the chat bubble opens its canonical URL directly instead of creating another room", () => {
  matches(thread, /const openCallBubble[\s\S]{0,350}callEngine\.openFromLink\(id, false\)/);
  matches(thread, /onCallBack=\{openCallBubble\}/);
  matches(bubble, /meta\.url/);
  matches(bubble, /Link revoked/);
});

test("ordinary durable URL entry joins immediately with camera + mic and no link-level prejoin", () => {
  const open = engine.slice(engine.indexOf("async openFromLink"), engine.indexOf("/** call:get for a tapped"));
  matches(open, /if \(c\.link\) \{\s*const ok = await this\.joinLink\(c\)/);
  misses(open, /prejoinLink|joinFromPrejoin/);
  const join = engine.slice(engine.indexOf("private async joinLink"), engine.indexOf("// ---------- outgoing"));
  matches(join, /camOn: opts\.camOn \?\? true/);
  matches(join, /muted: !!opts\.muted/);
});

test("Talk Live exposes both call actions with busy states and leaves the green drop-in action separate", () => {
  matches(actions, /data-testid="dm-call-start"[\s\S]{0,900}Start an Open Lounge call/);
  matches(actions, /data-testid="dm-call-link"[\s\S]{0,900}Create Open Lounge call link/);
  matches(actions, /const startCall =[\s\S]{0,250}await onCall\(\)/);
  matches(actions, /const createLink =[\s\S]{0,250}await onCreateLink\(\)/);
  const dropin = actions.slice(actions.indexOf("const dropIn"), actions.indexOf("const invite"));
  matches(dropin, /"dropin:start"/);
  misses(dropin, /onCall|onCreateLink|call:link/);
});
