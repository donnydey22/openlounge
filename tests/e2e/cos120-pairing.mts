// COS-120 pairing matrix (web legs): two browser legs join a posted /r/ link on a local Open Lounge backend wired to a
// local olcall. Checks: join from /r/, connect with media both ways, peer-left leaves the other waiting in the room,
// rejoin the same link after hangup, link survives a backend restart. Synthetic media only (fake devices).
import { phoneLogin } from "../unified-auth/harness";
const pw = (await import("playwright")).default;
const BASE = process.env.BASE || "http://127.0.0.1:3350", WS = BASE.replace("http", "ws") + "/ws";
const sleep = (m: number) => new Promise((x) => setTimeout(x, m));
const ph = () => `+1555${Math.floor(Math.random() * 9e6 + 1e6)}`, r = () => Math.random().toString(36).slice(2, 7);
let pass = 0, fail = 0; const results: any[] = [];
const check = (n: string, ok: boolean, x = "") => { ok ? pass++ : fail++; console.log(ok ? "PASS" : "FAIL", n, ok ? "" : x); results.push({ n, ok, x }); };

async function user(name: string) {
  const u = await phoneLogin(WS, ph(), { firstName: name, username: name.toLowerCase() + "_" + r() });
  return { client: u.client, id: u.res.user.id, refresh: u.res.refresh ?? u.res.token, access: u.res.access };
}
const PROFILES: Record<string, any> = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0 Mobile Safari/537.36" },
};
async function open(br: any, u: any, profile: string) {
  const ctx = await br.newContext({ ...PROFILES[profile], bypassCSP: true, permissions: ["camera", "microphone"] });
  await ctx.addInitScript((u: any) => { if (localStorage.getItem("openlounge:uid")) return; localStorage.setItem("openlounge:session", u.refresh); localStorage.setItem("openlounge:access", JSON.stringify({ t: u.access, exp: Date.now() + 3e6 })); localStorage.setItem("openlounge:uid", u.id); }, u);
  await ctx.addInitScript(() => { const O = (window as any).RTCPeerConnection; (window as any).__olPCs = []; (window as any).RTCPeerConnection = function (...args: any[]) { const pc = new O(...args); (window as any).__olPCs.push(pc); return pc; }; (window as any).RTCPeerConnection.prototype = O.prototype; });
  const p = await ctx.newPage(); p.on("websocket", (w: any) => { errs.push("ws " + w.url()); w.on("close", () => errs.push("wsclose " + w.url())); }); p.on("requestfailed", (q: any) => errs.push("reqfail " + q.url().slice(-80) + " " + q.failure()?.errorText)); p.on("response", (q: any) => { if (/api|auth/.test(q.url())) errs.push("resp" + q.status() + " " + q.url().slice(-60)); if (q.status() >= 400) errs.push("http" + q.status() + " " + q.url().slice(-80)); }); const errs: string[] = []; p.on("pageerror", (e: Error) => errs.push(e.message)); p.on("console", (m: any) => { if (["error", "warning"].includes(m.type())) errs.push(m.type() + ":" + m.text().slice(0, 200)); });
  return { ctx, p, errs };
}
async function joinLink(P: any, slug: string) {
  await P.p.goto(`${BASE}/r/${slug}`);
  const btn = P.p.getByTestId("link-join-button");
  try { await btn.waitFor({ timeout: 20000 }); await btn.click(); } catch { /* some paths join directly */ }
}
const inbound = (P: any) => P.p.evaluate(async () => { let b = 0, v = 0, n = 0; for (const pc of ((window as any).__olPCs || [])) { (await pc.getStats()).forEach((x: any) => { if (x.type === "inbound-rtp") { n++; if (x.kind === "audio") b += (x.packetsReceived || 0); if (x.kind === "video") v += (x.packetsReceived || 0); } }); } return { b: b + v, a: b, v, n }; });
const status = async (P: any) => (await P.p.getByTestId("call-status").allTextContents().catch(() => [])).join(" | ");
const screenUp = (P: any) => P.p.getByTestId("call-screen").isVisible().catch(() => false);
async function clickEnd(P: any) { const btn = P.p.getByTestId("call-end"); if (!(await btn.isVisible().catch(() => false))) { await P.p.getByTestId("call-screen").click({ position: { x: 20, y: 20 }, force: true }).catch(() => {}); await sleep(350); } await btn.click({ timeout: 5000, force: true }); }

async function scenario(label: string, pa: string, pb: string, restart?: () => Promise<void>) {
  const br = await pw.chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-web-security", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const a = await user("Ann"), b = await user("Ben");
  await a.client.req("dm:send", { to: b.id, text: "hi" }); await b.client.req("dm:send", { to: a.id, text: "hey" });
  const link = await a.client.req("call:link", { peerId: b.id, join: false, post: true });
  const slug = link?.call?.id;
  check(`${label}: posted /r/ link created`, !!slug && link?.url?.includes("/r/"), JSON.stringify(link).slice(0, 200));
  if (!slug) { await br.close(); return; }
  const A = await open(br, a, pa), B = await open(br, b, pb);
  for (const P of [A, B]) await P.p.addInitScript(() => { const O = (window as any).RTCPeerConnection; (window as any).__olPCs = []; (window as any).RTCPeerConnection = function (...args: any[]) { const pc = new O(...args); (window as any).__olPCs.push(pc); return pc; }; (window as any).RTCPeerConnection.prototype = O.prototype; });
  await joinLink(A, slug); await sleep(1500); await joinLink(B, slug);
  await sleep(8000);
  const a1 = await inbound(A), b1 = await inbound(B); await sleep(3000); const a2 = await inbound(A), b2 = await inbound(B);
  check(`${label}: both joined from /r/ and call screen is up`, (await screenUp(A)) && (await screenUp(B)), `A:${await screenUp(A)} B:${await screenUp(B)} status A="${await status(A)}" B="${await status(B)}"`);
  check(`${label}: media flows both ways`, a2.b > a1.b && b2.b > b1.b, JSON.stringify({ a1, a2, b1, b2 }));
  // brief network drop on B: offline 4 s, then back; the call must recover without ending
  {
    await B.ctx.setOffline(true); await sleep(4000); await B.ctx.setOffline(false);
    let ok = false; const t0 = Date.now();
    while (Date.now() - t0 < 45000 && !ok) {
      await sleep(3000);
      const x1 = await inbound(A), y1 = await inbound(B); await sleep(3000); const x2 = await inbound(A), y2 = await inbound(B);
      ok = (await screenUp(A)) && (await screenUp(B)) && x2.b > x1.b && y2.b > y1.b;
    }
    check(`${label}: B offline 4 s then back -> both still in the call and media flows both ways again`, ok, `A up=${await screenUp(A)} B up=${await screenUp(B)} sA="${await status(A)}" sB="${await status(B)}" after ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  // A ends: B should stay in the room, waiting
  if (process.env.SHOT) { console.log("   ls", await A.p.evaluate(() => ({ uid: localStorage.getItem("openlounge:uid"), s: !!localStorage.getItem("openlounge:session"), scripts: document.scripts.length, ready: document.readyState, next: !!(window as any).next }))); await A.p.screenshot({ path: "/tmp/cos120-A.png" }); await B.p.screenshot({ path: "/tmp/cos120-B.png" }); console.log("   urls", A.p.url(), B.p.url(), JSON.stringify((await A.p.locator("body").innerText()).slice(0, 500)), JSON.stringify((await B.p.locator("body").innerText()).slice(0, 500))); }
  await clickEnd(A).catch((e: Error) => console.log("   end click err on A:", e.message)); await sleep(4000);
  const bStatus = await status(B);
  check(`${label}: after A ends, B stays in the room (waiting)`, await screenUp(B), `B screen gone; status="${bStatus}"`);
  console.log(`   ${label}: B status after A ended: "${bStatus}"`);
  // A rejoins the same link
  await joinLink(A, slug); await sleep(8000);
  const b3 = await inbound(B); await sleep(3000); const b4 = await inbound(B);
  check(`${label}: A rejoins the same link, media flows again`, (await screenUp(A)) && (await screenUp(B)) && b4.b > b3.b, JSON.stringify({ b3, b4, sA: await status(A), sB: await status(B) }));
  for (const P of [A, B]) { if (await screenUp(P)) await clickEnd(P).catch(() => {}); }
  await sleep(2000);
  if (restart) {
    await restart();
    const g = await b.client.req("call:get", { callId: slug }).catch((e: Error) => ({ ok: false, error: e.message }));
    const A2 = await open(br, a, pa), B2 = await open(br, b, pb);
    for (const P of [A2, B2]) await P.p.addInitScript(() => { const O = (window as any).RTCPeerConnection; (window as any).__olPCs = []; (window as any).RTCPeerConnection = function (...args: any[]) { const pc = new O(...args); (window as any).__olPCs.push(pc); return pc; }; (window as any).RTCPeerConnection.prototype = O.prototype; });
    await joinLink(A2, slug); await sleep(1500); await joinLink(B2, slug); await sleep(9000);
    const x1 = await inbound(A2); await sleep(3000); const x2 = await inbound(A2);
    check(`${label}: after backend restart the same /r/ link still joins and connects`, (await screenUp(A2)) && (await screenUp(B2)) && x2.b > x1.b, JSON.stringify({ g, x1, x2, sA: await status(A2), sB: await status(B2) }));
  }
  if (process.env.SHOT) { console.log("   ls", await A.p.evaluate(() => ({ uid: localStorage.getItem("openlounge:uid"), s: !!localStorage.getItem("openlounge:session"), scripts: document.scripts.length, ready: document.readyState, next: !!(window as any).next }))); await A.p.screenshot({ path: "/tmp/cos120-A.png" }); await B.p.screenshot({ path: "/tmp/cos120-B.png" }); console.log("   urls", A.p.url(), B.p.url(), JSON.stringify((await A.p.locator("body").innerText()).slice(0, 500)), JSON.stringify((await B.p.locator("body").innerText()).slice(0, 500))); }
  if (true) console.log("   page errors", A.errs.slice(0, 8), B.errs.slice(0, 8));
  await br.close(); a.client.close(); b.client.close();
}

import { execSync } from "node:child_process";
const restart = process.env.RESTART_CMD ? async () => { execSync(process.env.RESTART_CMD!, { stdio: "inherit" }); await sleep(12000); } : undefined;
const only = process.env.ONLY;
for (const [label, pa, pb] of [["web-desktop<->web-desktop", "desktop", "desktop"], ["web-mobile<->web-desktop", "mobile", "desktop"], ["web-mobile<->web-mobile", "mobile", "mobile"]] as const) {
  if (only && only !== label) continue;
  await scenario(label, pa, pb, restart);
}
console.log(`TOTAL pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
