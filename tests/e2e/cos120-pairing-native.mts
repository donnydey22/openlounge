// COS-120 pairing matrix (native model legs): a "native" leg is the olcall tgcalls protocol client model (the protocol
// iOS and Android speak to the call server); a "web" leg is a real headless Chromium. Both join a posted /r/ link through
// the real local backend. App-level native behaviour (CallKit, app restart, UI) is NOT covered here.
import { phoneLogin, wsClient } from "../unified-auth/harness";
import { spawn, execSync } from "node:child_process";
import readline from "node:readline";
const pw = (await import("playwright")).default;
const BASE = process.env.BASE || "http://127.0.0.1:3350", WS = BASE.replace("http", "ws") + "/ws";
const sleep = (m: number) => new Promise((x) => setTimeout(x, m));
const ph = () => `+1555${Math.floor(Math.random() * 9e6 + 1e6)}`, r = () => Math.random().toString(36).slice(2, 7);
let pass = 0, fail = 0;
const check = (n: string, ok: boolean, x = "") => { ok ? pass++ : fail++; console.log(ok ? "PASS" : "FAIL", n, ok ? "" : x); };
async function user(name: string) { const u = await phoneLogin(WS, ph(), { firstName: name, username: name.toLowerCase() + "_" + r() }); return { client: u.client, id: u.res.user.id, refresh: u.res.refresh ?? u.res.token, access: u.res.access }; }

const drv = spawn("/workspace/cos120-fix/cos120leg", []);
const waiting: ((m: any) => void)[] = [];
readline.createInterface({ input: drv.stdout }).on("line", (l) => { const f = waiting.shift(); if (f) f(JSON.parse(l)); });
const cmd = (o: any) => new Promise<any>((res) => { waiting.push(res); drv.stdin.write(JSON.stringify(o) + "\n"); });

const PROFILES: Record<string, any> = { desktop: { viewport: { width: 1280, height: 800 } }, mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0 Mobile Safari/537.36" } };
async function openWeb(br: any, u: any, profile: string) {
  const ctx = await br.newContext({ ...PROFILES[profile], bypassCSP: true, permissions: ["camera", "microphone"] });
  await ctx.addInitScript((u: any) => { if (localStorage.getItem("openlounge:uid")) return; localStorage.setItem("openlounge:session", u.refresh); localStorage.setItem("openlounge:access", JSON.stringify({ t: u.access, exp: Date.now() + 3e6 })); localStorage.setItem("openlounge:uid", u.id); }, u);
  const p = await ctx.newPage();
  await p.addInitScript(() => { const O = (window as any).RTCPeerConnection; (window as any).__olPCs = []; (window as any).RTCPeerConnection = function (...args: any[]) { const pc = new O(...args); (window as any).__olPCs.push(pc); return pc; }; (window as any).RTCPeerConnection.prototype = O.prototype; });
  return { kind: "web", u, ctx, p };
}
async function openNative(u: any, platform: string) { return { kind: "native", u, id: platform + "-" + r(), platform }; }

async function join(L: any, slug: string) {
  if (L.kind === "web") { await L.p.goto(`${BASE}/r/${slug}`); const btn = L.p.getByTestId("link-join-button"); try { await btn.waitFor({ timeout: 20000 }); await btn.click(); } catch {} return true; }
  const j = await L.u.client.req("call:join", { callId: slug });
  if (!j?.media?.token) { console.log("   call:join gave no media", JSON.stringify({ ok: j?.ok, error: j?.error, phase: j?.call?.phase })); return false; }
  const res = await cmd({ op: "join", id: L.id, kind: "tg", url: j.media.url, token: j.media.token, platform: L.platform });
  if (!res.joined) console.log("   native join failed", JSON.stringify(res));
  return !!res.joined;
}
async function leave(L: any) {
  if (L.kind === "web") { const btn = L.p.getByTestId("call-end"); if (!(await btn.isVisible().catch(() => false))) { await L.p.getByTestId("call-screen").click({ position: { x: 20, y: 20 }, force: true }).catch(() => {}); await sleep(350); } await btn.click({ timeout: 5000, force: true }).catch((e: Error) => console.log("   no end button:", e.message)); return; }
  await cmd({ op: "hangup", id: L.id }); await L.u.client.req("call:leave", { callId: L.slug }).catch(() => {});
}
const inbound = async (L: any) => L.kind === "native" ? (await cmd({ op: "stats", id: L.id })).audioIn ?? 0 : L.p.evaluate(async () => { let pkts = 0; for (const pc of ((window as any).__olPCs || [])) { (await pc.getStats()).forEach((x: any) => { if (x.type === "inbound-rtp") pkts += (x.packetsReceived || 0); }); } return pkts; });
const up = async (L: any) => { if (L.kind === "web") return L.p.getByTestId("call-screen").isVisible().catch(() => false); const s = await cmd({ op: "stats", id: L.id }); return s.done === false && !s.bye; };
const status = async (L: any) => L.kind === "web" ? (await L.p.getByTestId("call-status").allTextContents().catch(() => [])).join(" | ") : JSON.stringify(await cmd({ op: "stats", id: L.id }));
const pcStats = (L: any) => L.kind !== "web" ? null : L.p.evaluate(async () => { const out: any[] = []; for (const pc of ((window as any).__olPCs || [])) { const r: any = { conn: pc.connectionState, ice: pc.iceConnectionState, in: {}, out: {} }; (await pc.getStats()).forEach((x: any) => { if (x.type === "inbound-rtp") r.in[x.kind] = (r.in[x.kind] || 0) + (x.packetsReceived || 0); if (x.type === "outbound-rtp") r.out[x.kind] = (r.out[x.kind] || 0) + (x.packetsSent || 0); }); out.push(r); } return out; }).catch((e: Error) => e.message);
async function flows(X: any, Y: any) { const x1 = await inbound(X), y1 = await inbound(Y); await sleep(3000); const x2 = await inbound(X), y2 = await inbound(Y); return { ok: x2 > x1 && y2 > y1, d: { x1, x2, y1, y2 } }; }

async function scenario(label: string, mk: (u: any, br: any) => Promise<any>, mk2: (u: any, br: any) => Promise<any>, restart?: () => Promise<void>) {
  const br = await pw.chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-web-security", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns"] });
  const a = await user("Ann"), b = await user("Ben");
  await a.client.req("dm:send", { to: b.id, text: "hi" }); await b.client.req("dm:send", { to: a.id, text: "hey" });
  const link = await a.client.req("call:link", { peerId: b.id, join: false, post: true });
  const slug = link?.call?.id;
  check(`${label}: posted /r/ link created`, !!slug && link?.url?.includes("/r/"), JSON.stringify(link).slice(0, 200));
  if (!slug) { await br.close(); return; }
  let A = await mk(a, br), B = await mk2(b, br); A.slug = B.slug = slug;
  const ja = await join(A, slug); await sleep(1500); const jb = await join(B, slug); await sleep(8000);
  check(`${label}: both joined from /r/ and the call is up`, ja && jb && (await up(A)) && (await up(B)), `ja=${ja} jb=${jb} A up=${await up(A)} B up=${await up(B)} sA=${await status(A)} sB=${await status(B)}`);
  let f = await flows(A, B);
  check(`${label}: media flows both ways`, f.ok, JSON.stringify(f.d));
  console.log("   pcstats", JSON.stringify(await pcStats(A)), JSON.stringify(await pcStats(B)), "native", JSON.stringify(A.kind === "native" ? await cmd({ op: "stats", id: A.id }) : await cmd({ op: "stats", id: B.id })));
  // brief network drop on B (web: offline 4 s; native: signaling socket dropped = Wi-Fi->cellular model, then resume)
  if (B.kind === "web") await B.ctx.setOffline(true); else await cmd({ op: "drop", id: B.id });
  await sleep(4000);
  if (B.kind === "web") await B.ctx.setOffline(false); else { const rs = await cmd({ op: "resume", id: B.id }); if (!rs.ok) console.log("   resume", JSON.stringify(rs)); }
  let ok = false; const t0 = Date.now();
  while (Date.now() - t0 < 45000 && !ok) { await sleep(2000); f = await flows(A, B); ok = (await up(A)) && (await up(B)) && f.ok; }
  check(`${label}: B network drop 4 s then back -> both still in the call and media flows both ways again`, ok, `A up=${await up(A)} B up=${await up(B)} sA=${await status(A)} sB=${await status(B)} ${JSON.stringify(f.d)}`);
  // A ends: B should stay, waiting
  await leave(A); await sleep(5000);
  const ml = B.kind === "native" ? (await cmd({ op: "stats", id: B.id })).mediaLost : 0;
  check(`${label}: after A ends, B stays in the room (waiting)`, await up(B), `B gone; ${await status(B)}`);
  if (B.kind === "native") check(`${label}: B (native) got no media-lost after A left`, ml === 0, `mediaLost=${ml}`);
  console.log(`   ${label}: B after A ended: ${await status(B)} up=${await up(B)}`);
  // A rejoins the same link
  if (A.kind === "web") A = await openWeb(br, a, A.profile ?? "desktop"); else A = await openNative(a, A.platform);
  A.slug = slug;
  const rj = await join(A, slug); await sleep(8000); f = await flows(A, B);
  check(`${label}: A rejoins the same link, media flows again`, rj && (await up(A)) && (await up(B)) && f.ok, JSON.stringify({ rj, upA: await up(A), upB: await up(B), ...f.d, sA: await status(A), sB: await status(B) }));
  await leave(A); await leave(B); await sleep(2000);
  if (restart) {
    await restart();
    for (const u of [a, b]) { u.client = wsClient(WS); await u.client.open; const rr = await u.client.req("session:resume", { token: u.refresh }).catch((e: Error) => ({ ok: false, error: e.message })); if (!rr?.ok) console.log("   resume session", JSON.stringify(rr).slice(0, 200)); }
    const A2 = await mk(a, br), B2 = await mk2(b, br); A2.slug = B2.slug = slug;
    const j1 = await join(A2, slug); await sleep(1500); const j2 = await join(B2, slug); await sleep(8000); f = await flows(A2, B2);
    check(`${label}: after backend restart the same /r/ link still joins and connects`, j1 && j2 && (await up(A2)) && (await up(B2)) && f.ok, JSON.stringify({ j1, j2, ...f.d }));
    await leave(A2); await leave(B2);
  }
  await br.close(); a.client.close(); b.client.close();
}
const restart = process.env.RESTART_CMD ? async () => { execSync(process.env.RESTART_CMD!, { stdio: "inherit" }); await sleep(12000); } : undefined;
const nat = (p: string) => async (u: any) => openNative(u, p);
const web = (p: string) => async (u: any, br: any) => { const L: any = await openWeb(br, u, p); L.profile = p; return L; };
const M: [string, any, any][] = [
  ["native-ios<->native-android(model)", nat("ios"), nat("android")],
  ["native-ios(model)<->web-desktop", nat("ios"), web("desktop")],
  ["web-desktop<->native-android(model)", web("desktop"), nat("android")],
  ["native-android(model)<->web-mobile", nat("android"), web("mobile")],
  ["web-mobile<->native-ios(model)", web("mobile"), nat("ios")],
];
for (const [label, m1, m2] of M) { if (process.env.ONLY && process.env.ONLY !== label) continue; try { await scenario(label, m1, m2, restart); } catch (e) { check(label + ": scenario completed", false, String(e)); } }
console.log(`TOTAL pass=${pass} fail=${fail}`);
drv.stdin.end(); process.exit(fail ? 1 : 0);
