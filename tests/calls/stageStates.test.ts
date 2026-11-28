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
