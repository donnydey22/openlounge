import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const thread = readFileSync("src/components/chat/DmThread.tsx", "utf8");
const actions = readFileSync("src/components/rooms/DmRoomActions.tsx", "utf8");
const engine = readFileSync("src/lib/calls/engine.ts", "utf8");
const bubble = readFileSync("src/components/calls/CallMessageRow.tsx", "utf8");
const callsPage = readFileSync("src/app/calls/page.tsx", "utf8");
const provider = readFileSync("src/components/calls/CallProvider.tsx", "utf8");
const matches = (source: string, re: RegExp) => assert.ok(re.test(source), re.toString());
const misses = (source: string, re: RegExp) => assert.ok(!re.test(source), `unexpected ${re}`);

test("only the header video icon rings; middle ➕ only posts a link card (no join, no ring: Donny t6334u)", () => {
  const flow = thread.slice(thread.indexOf("const openPairRoom"), thread.indexOf("const createCallLink"));
  matches(flow, /if \(roomFlow\.current\) return roomFlow\.current/);
  matches(flow, /await callEngine\.openPeerLink\(peer\.id, ring\)/);
  matches(flow, /result\.offline\) toast\("You're offline"\)/);
  misses(flow, /Couldn't open the call room|"dm:send"|prejoinLink|joinFromPrejoin/);
  matches(engine, /async openPeerLink\(peerId: string, ring = false\)/);
  matches(engine, /"call:link", \{ peerId \}/);
  matches(engine, /await this\.joinCreatedLink\(r\.call, ring\)/);
  matches(engine, /policy\.delays\[attempt\]/);
  matches(thread, /const callPeer = .*openPairRoom\(true\)/);
  const post = thread.slice(thread.indexOf("const postCallLink"), thread.indexOf("const createCallLink"));
  matches(post, /request<[^>]*>\("call:link", \{ peerId: peer\.id, join: false, post: true \}\)/);
  // Round 7 (Donny t6357u): posting copies the unique link it made (and names it in the toast); still never joins,
  // rings or opens a share sheet by itself (the card's own Copy & Share button does that).
  misses(post, /openPairRoom|openPeerLink|joinCreatedLink|call:join|shareLink/);
  matches(post, /copyNativeText\(r\.url\)/);
  matches(thread, /onCall=\{canCall \? postCallLink : undefined\}/);
  matches(engine, /joinCreatedLink\(c: CallInfo, ring = false\)/);
  matches(engine, /"call:join", \{ callId: c\.id, platform: nativePlatform\(\) \?\? "web", ring: opts\.ring === true \}/);
});

test("Calls-tab video buttons also use silent durable-link admission, never the ringing API", () => {
  matches(callsPage, /data-testid="calls-tile-call"[\s\S]{0,500}joinCallLink\(p\.id\)/);
  matches(callsPage, /data-testid="calls-row-call"[\s\S]{0,700}joinCallLink\(p\.id\)/);
  misses(callsPage, /startCall|callEngine\.start/);
  matches(provider, /joinCallLink\(peerId: string\)[\s\S]{0,150}joinPeerLink\(peerId\)/);
  matches(engine, /async joinPeerLink\(peerId: string\)[\s\S]{0,150}openPeerLink\(peerId, false\)/);
});

test("Create Link resolves, copies, and invokes the native-first share bridge without entering the room", () => {
  const share = thread.slice(thread.indexOf("const createCallLink"), thread.indexOf("const openCallBubble"));
  matches(share, /"call:link", \{ peerId: peer\.id, join: false \}/);
  matches(share, /await copyNativeText\(r\.url\)/);
  matches(share, /toast\("Link copied"\)/);
  matches(share, /await shareLink\("Join my Open Lounge call", r\.url\)/);
  matches(share, /Couldn't create the link\. Try again\./);
  misses(share, /openPairRoom|joinCreatedLink|call:join|call:start/);
});

test("chat-bubble and missed-call URL entry never ring, with or without a canonical URL", () => {
  const open = thread.slice(thread.indexOf("const openCallBubble"), thread.indexOf("const autoCalled"));
  matches(open, /if \(!url\) \{ void openPairRoom\(false\); return; \}/);
  matches(open, /callEngine\.openFromLink\(id, false\)/);
  misses(open, /callPeer|openPairRoom\(true\)/);
  const automatic = thread.slice(thread.indexOf("const autoCalled"), thread.indexOf("const onCardSent"));
  matches(automatic, /openPairRoom\(false\)/);
  misses(automatic, /callPeer|openPairRoom\(true\)/);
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
  matches(actions, /data-testid="dm-call-start"[\s\S]{0,900}Post an Open Lounge call link/);
  matches(actions, /data-testid="dm-call-link"[\s\S]{0,900}Create Open Lounge call link/);
  matches(actions, /const startCall =[\s\S]{0,250}await onCall\(\)/);
  matches(actions, /const createLink =[\s\S]{0,250}await onCreateLink\(\)/);
  const dropin = actions.slice(actions.indexOf("const dropIn"), actions.indexOf("const invite"));
  matches(dropin, /"dropin:start"/);
  misses(dropin, /onCall|onCreateLink|call:link/);
});
