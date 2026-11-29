// A stand-in for olcall's POST /v1/call-event in integration tests. It mirrors the durable-room parts of events.go:
// directed rings, per-leg seq, fresh non-live successor legs, and 409 while a different invitation is unfinished.
// It does not verify HMAC (olcallEvent.test.ts pins the token byte-for-byte against the Go vector).
import { createServer } from "node:http";
import type { OlcallLegSnapshot } from "../../server/calls/olcallToken";

type LegName = "caller" | "callee";
type StubLeg = { state: OlcallLegSnapshot["state"]; seq: number; event: string; live: boolean };
type StubCall = { legs: Record<LegName, StubLeg>; invitationId: string; ringTo: LegName; done: boolean };
const calls = new Map<string, StubCall>();
const freshLeg = (): StubLeg => ({ state: "idle", seq: 0, event: "", live: false });
const freshCall = (): StubCall => ({ legs: { caller: freshLeg(), callee: freshLeg() }, invitationId: "", ringTo: "callee", done: false });
const snap = (callId: string, leg: LegName, value: StubLeg): OlcallLegSnapshot => ({ callId, leg, state: value.state, seq: value.seq, event: value.event });
const snapshots = (callId: string, call: StubCall) => ({ caller: snap(callId, "caller", call.legs.caller), callee: snap(callId, "callee", call.legs.callee) });
const transition = (call: StubCall, leg: LegName, state: StubLeg["state"], event: string) => {
  const target = call.legs[leg];target.state = state;target.event = event;target.seq += 1;
};

/** Test-only media-socket progress: this is what completes an accepted invitation in the real olcall server. */
export function olcallStubMedia(callId: string, leg: LegName, joined: boolean) {
  const call = calls.get(callId);if (!call) return;
  const target = call.legs[leg];target.live = joined;
  transition(call, leg, joined ? "in_room" : "terminal", joined ? "joined" : "hangup");
  if (joined && call.invitationId && call.ringTo === leg) call.done = true;
}

export function olcallStubState(callId: string) {
  const call = calls.get(callId);
  return call ? { invitationId: call.invitationId, done: call.done, ...snapshots(callId, call) } : null;
}

process.env.OLCALL_TOKEN_SECRET ||= "olcall-integration-test-secret-0123456789";
if (!process.env.OLCALL_EVENT_URL) {
  const srv = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      let callId = "", event = "", invitationId = "", ringTo: LegName = "callee";
      try {
        const token = String(JSON.parse(body).token ?? "");
        const claims = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));
        ({ callId, event, invitationId = "" } = claims);if (claims.ringTo === "caller" || claims.ringTo === "callee") ringTo = claims.ringTo;
      } catch { res.writeHead(400).end(); return; }
      res.setHeader("content-type", "application/json");
      let call = calls.get(callId);
      if (!call && (event === "call:start" || event === "call:link")) { call = freshCall();calls.set(callId, call); }
      if (!call) { res.writeHead(404).end("{}");return; }

      if (event === "call:start") {
        if (call.invitationId && call.invitationId !== invitationId && !call.done) {
          res.writeHead(409).end(JSON.stringify(snapshots(callId, call)));return;
        }
        if (call.invitationId === invitationId) { res.writeHead(200).end(JSON.stringify(snapshots(callId, call)));return; }
        // prepareLinkRingLocked: only non-live slots get a new LegMachine, whose seq restarts at zero.
        for (const leg of ["caller", "callee"] as const) if (!call.legs[leg].live) call.legs[leg] = freshLeg();
        call.invitationId = invitationId;call.ringTo = ringTo;call.done = false;
        // Keep the established request-event contract: each pre-join leg enters Ringing with its own seq 1.
        // ringTo directs invitation terminal handling; it must not leave the inviter with a stale Idle projection.
        for (const leg of ["caller", "callee"] as const) if (!call.legs[leg].live) transition(call, leg, "ringing", event);
      } else if (event === "call:accept") {
        if (call.invitationId && call.invitationId !== invitationId) {
          res.writeHead(409).end(JSON.stringify(snapshots(callId, call)));return;
        }
        if (!call.done) {
          if (call.legs[ringTo].live) call.done = true;
          else for (const leg of ["caller", "callee"] as const) if (!call.legs[leg].live) transition(call, leg, "answering", event);
        }
      } else if (event !== "call:link") {
        // Terminal events for another generation are idempotent no-ops. A matching terminal completes the invitation.
        if (!invitationId || call.invitationId === invitationId) {
          call.done = true;
          for (const leg of ["caller", "callee"] as const) {
            if (event === "call:end" || leg === ringTo) {
              call.legs[leg].live = false;transition(call, leg, "terminal", event);
            }
          }
        }
      }
      res.writeHead(200).end(JSON.stringify(snapshots(callId, call)));
    });
  });
  srv.listen(0, "127.0.0.1", () => {
    const a = srv.address();
    if (a && typeof a === "object") process.env.OLCALL_EVENT_URL = `http://127.0.0.1:${a.port}/v1/call-event`;
  });
  srv.unref();
}
