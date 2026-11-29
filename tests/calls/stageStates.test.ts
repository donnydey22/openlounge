import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CallStageStatus } from "../../src/components/calls/stageStatus";
import type { CallSnapshot } from "../../src/lib/calls/engine";

const base = (patch: Partial<CallSnapshot>): CallSnapshot => ({
  call: { id: "L1", callerId: "a", calleeId: "b", video: true, phase: "active", link: true,
    createdAt: 0, answeredAt: 1, endedAt: null, outcome: null, expiresAt: 0,
    caller: { id: "a", name: "Alex", color: "#000", photoUrl: null },
    callee: { id: "b", name: "Sam Rivera", color: "#000", photoUrl: null } },
  role: "caller", ui: "active", minimized: false, muted: false, camOn: true, facing: "user",
  remoteCam: true, remoteMuted: false, speaker: true, speakerSupported: true, route: null, routes: [],
  routeSwitchable: true, routeNotice: null, quality: "excellent", reconnecting: false,
  peerReconnecting: false, peerPresent: false, peerLeft: false, remoteFrame: false,
  connectedAt: Date.now() - 5000, endedText: null, canRetry: false, endedVideo: false,
  error: null, needsGesture: false, videoInvite: false, nativeAudio: false, nativeVideo: false,
  elsewhere: null, v: 0, ...patch,
});
const render = (s: CallSnapshot) => renderToStaticMarkup(React.createElement(CallStageStatus, { s }));

test("ACTIVE + peer absent renders Waiting for Sam…, independent of room phase", () => {
  assert.match(render(base({})), /Waiting for Sam…/);
});
test("ACTIVE + explicit peer left renders Sam left", () => {
  assert.match(render(base({ peerLeft: true })), /Sam left/);
});
test("ACTIVE + peer present without a rendered frame renders Connecting video…", () => {
  assert.match(render(base({ peerPresent: true })), /Connecting video…/);
});
test("the first remote frame returns the stage to the call timer", () => {
  const html = render(base({ peerPresent: true, remoteFrame: true }));
  assert.doesNotMatch(html, /Connecting video|Waiting for|left/);
  assert.match(html, /0:0[45]/);
});

// Must-pass (Donny 12:54 MST Nov 29): no standalone "Connecting…" screen on any of the three entry paths — the DM header
// video call (caller ringing, then the accepted ring), the ➕ middle link and the shared link — and each lands in the
// in-room UI (self-view, room controls). Display only: the engine FSM is unchanged.
import { inRoomUi, ringPulse, statusText } from "../../src/components/calls/stageStatus";
test("no Connecting… screen on any entry path; every live state is the in-room UI", () => {
  const header = (p: Partial<CallSnapshot>) => base({ call: { ...base({}).call!, link: false }, ...p });
  for (const s of [
    header({ ui: "outgoing", connectedAt: null }), header({ ui: "connecting", connectedAt: null }), header({ ui: "active", connectedAt: null }),
    base({ ui: "connecting", connectedAt: null }), base({ ui: "connecting", connectedAt: null, peerPresent: true }), base({ ui: "active", connectedAt: null }),
  ]) {
    assert.notEqual(statusText(s), "Connecting…", `${s.ui} link=${s.call!.link}`);
    assert.ok(inRoomUi(s.ui), String(s.ui));
  }
  assert.equal(statusText(header({ ui: "outgoing", connectedAt: null })), "Ringing Sam…");
  assert.equal(statusText(header({ ui: "connecting", connectedAt: null })), "Waiting for Sam…");
  assert.equal(statusText(base({ ui: "connecting", connectedAt: null })), "Waiting for Sam…");
  assert.ok(!ringPulse("connecting") && !ringPulse("active") && ringPulse("outgoing"));
  assert.ok(!inRoomUi("ended") && !inRoomUi("incoming"));
});
