// Olcall authentication: participants only, consent before callee media, scoped short-lived join tokens, no P2P path.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import "./env";
import { setTestEnv, startApp, wipeDb, phoneLogin, wsClient, type App } from "../unified-auth/harness";

process.env.OLCALL_TURN_SECRET = "turn-media-test-secret-not-production-0123456789";
setTestEnv({ providers: false });
let app: App;
type L = Awaited<ReturnType<typeof phoneLogin>>;
let A: L, B: L, C: L;
const uniq = () => randomBytes(3).toString("hex");
const phone = () => `+1555${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const id = (x: L) => x.res.user.id as string;
const claims = (t: string) => JSON.parse(Buffer.from(t.split(".")[0], "base64url").toString());
const now = () => Math.floor(Date.now() / 1000);

async function device(x: L) {
  const c = wsClient(app.wsUrl); await c.open;
  assert.ok((await c.req("session:resume", { token: x.res.access ?? x.res.token ?? x.res.refresh })).ok);
  return c;
}

before(async () => {
  await wipeDb();
  app = await startApp();
  A = await phoneLogin(app.wsUrl, phone(), { firstName: "Ana", username: `ana_${uniq()}` });
  B = await phoneLogin(app.wsUrl, phone(), { firstName: "Ben", username: `ben_${uniq()}` });
  C = await phoneLogin(app.wsUrl, phone(), { firstName: "Cy", username: `cy_${uniq()}` });
  assert.ok((await B.client.req("dm:send", { to: id(A), text: "call me" })).ok);
  assert.ok((await A.client.req("dm:send", { to: id(B), text: "ok" })).ok);
});
after(async () => {
  for (const x of [A, B, C]) x?.client.close();
  await app?.close();
});

test("olcall credentials: participant/role scoped, consent gated, fresh on rejoin, and withheld after leaving", async () => {
  const r = await A.client.req("call:start", { peerId: id(B) });
  assert.ok(r.ok, JSON.stringify(r));
  const callId = r.call.id as string;
  assert.equal(r.media.provider, "olcall");
  assert.equal(r.media.callId, callId);
  assert.ok(r.media.token);
  assert.ok(r.media.expiresAt - now() <= 300);
  assert.deepEqual(claims(r.media.token), { callId, userId: id(A), role: "caller", exp: r.media.expiresAt, link: true });
  assert.equal(JSON.stringify(r.media).includes(process.env.OLCALL_TOKEN_SECRET!), false);
  assert.equal(JSON.stringify(r.media).includes(process.env.OLCALL_TURN_SECRET!), false);
  const holder = await C.client.req("call:get", { callId });
  assert.ok(holder.ok, "an authorized signed-in holder may resolve the durable link");
  assert.equal(holder.ok ? holder.media : null, null, "link resolution does not admit the holder or issue media");
  assert.equal((await C.client.req("rtc:iceConfig", { callId })).reason, "p2p_removed");
  const ringing = await B.client.req("call:get", { callId });
  assert.ok(ringing.ok);
  assert.equal(ringing.media, null, "the callee gets no media before Accept");
  const acc = await B.client.req("call:accept", { callId });
  assert.ok(acc.ok, JSON.stringify(acc));
  assert.equal(acc.media.provider, "olcall");
  assert.notEqual(acc.media.token, r.media.token, "credential is bound to the callee");
  assert.deepEqual(claims(acc.media.token), { callId, userId: id(B), role: "callee", exp: acc.media.expiresAt, link: true });

  await sleep(1100); // token expiry has one-second resolution
  const rejoined = await device(A);
  const refreshed = await rejoined.req("call:get", { callId });
  assert.ok(refreshed.ok);
  assert.equal(refreshed.media.provider, "olcall");
  assert.notEqual(refreshed.media.token, r.media.token, "a full rejoin mints a fresh credential");
  assert.ok(refreshed.media.expiresAt > r.media.expiresAt);
  assert.equal((await rejoined.req("rtc:iceConfig", { callId })).reason, "p2p_removed");
  assert.equal((await rejoined.req("rc:keys:fetch", { callId })).reason, "p2p_removed");
  rejoined.close();

  assert.ok((await A.client.req("call:hangup", { callId })).ok);
  assert.ok((await B.client.req("call:hangup", { callId })).ok);
  const ended = await A.client.req("call:get", { callId });
  assert.ok(ended.ok);
  assert.equal(ended.call.id, callId, "leaving does not delete the durable pair room");
  assert.notEqual(ended.call.phase, "active");
  assert.equal(ended.media, null, "a participant outside the live session gets no media");
});

test("missing TURN secret keeps olcall join credentials and never re-enables P2P", async () => {
  // Restart the fixture to discard prior live-call media caches before changing the TURN configuration.
  for (const x of [A, B, C]) x?.client.close();
  await app.close();
  const saved = process.env.OLCALL_TURN_SECRET;
  delete process.env.OLCALL_TURN_SECRET;
  try {
    app = await startApp();
    A = await phoneLogin(app.wsUrl, phone(), { firstName: "Ana", username: `ana_${uniq()}` });
    B = await phoneLogin(app.wsUrl, phone(), { firstName: "Ben", username: `ben_${uniq()}` });
    C = await phoneLogin(app.wsUrl, phone(), { firstName: "Cy", username: `cy_${uniq()}` });
    assert.ok((await B.client.req("dm:send", { to: id(A), text: "call me" })).ok);
    const r = await A.client.req("call:start", { peerId: id(B) });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.media.provider, "olcall");
    assert.equal(r.media.iceServers, undefined);
    assert.ok(r.media.token);
    assert.equal(claims(r.media.token).role, "caller");
    assert.equal((await A.client.req("rtc:iceConfig", { callId: r.call.id })).reason, "p2p_removed");
    assert.ok((await A.client.req("call:hangup", { callId: r.call.id })).ok);
  } finally { process.env.OLCALL_TURN_SECRET = saved; }
});
