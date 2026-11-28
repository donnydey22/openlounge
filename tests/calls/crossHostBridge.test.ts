import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {randomBytes} from "node:crypto";
import "./env";
import {setTestEnv,startApp,wipeDb,phoneLogin,api,type App} from "../unified-auth/harness";
import {BridgeAuth,BridgeEndpoint,validateBridgeUrl} from "../../server/calls/bridge/auth";
setTestEnv({providers:false});
const doKey="calling-test-key-"+"d".repeat(40),platformKey="platform-test-key-"+"p".repeat(40);
let app:App,A:any,B:any,C:any,B2:any,doUrl:string;
const ep=new BridgeEndpoint(new BridgeAuth(doKey,"calling"),async()=>({ok:true}));
const doServer=createServer((req,res)=>{
 if(req.url==="/healthz"){res.writeHead(200).end("ok");return}
 void ep.handle(req,res,"/bridge/calling");
});
const actor=(x:any)=>x.res.user.id;let started:any;
const claims=(token:string)=>JSON.parse(Buffer.from(token.split(".")[0],"base64url").toString());
const wait=async(f:()=>boolean)=>{for(let n=0;n<100;n++){if(f())return;await new Promise(r=>setTimeout(r,30))}throw Error("wait timeout")};
before(async()=>{
 await wipeDb();
 await new Promise<void>(r=>doServer.listen(0,"127.0.0.1",r));
 const port=(doServer.address()as any).port;doUrl=`http://127.0.0.1:${port}/bridge/calling`;
 Object.assign(process.env,{OLCALL_URL:`ws://127.0.0.1:${port}/v1/call`,OLCALL_TURN_SECRET:"test-turn-"+"t".repeat(40),CALLING_BRIDGE_URL:doUrl,CALLING_TO_DO_KEY:doKey,CALLING_TO_PLATFORM_KEY:platformKey,CALLING_BRIDGE_TEST:"1"});
 app=await startApp();
 const stamp=randomBytes(3).toString("hex");
 A=await phoneLogin(app.wsUrl,"+15555550181",{firstName:"BridgeA",username:"bridgea"+stamp});
 B=await phoneLogin(app.wsUrl,"+15555550182",{firstName:"BridgeB",username:"bridgeb"+stamp});
 C=await phoneLogin(app.wsUrl,"+15555550183",{firstName:"BridgeC",username:"bridgec"+stamp});
 B2=await phoneLogin(app.wsUrl,"+15555550182");
});
after(async()=>{for(const x of[A,B,C,B2])x?.client.close();await app?.close();if(doServer.listening)await new Promise<void>(r=>doServer.close(()=>r()));for(const k of["CALLING_BRIDGE_URL","CALLING_TO_DO_KEY","CALLING_TO_PLATFORM_KEY","CALLING_BRIDGE_TEST"])delete process.env[k]});

test("the in-process single writer owns lifecycle while the retired bridge mode stays disabled",async()=>{
 const {calls}=await import("../../server/calls");const {bridgeMode}=await import("../../server/calls/bridge/platform");
 assert.equal(bridgeMode(),false);assert.ok(calls());
});
test("public calling health probes direct olcall without leaking credentials or bridge authority metadata",async()=>{
 const r=await fetch(app.base+"/api/calling/health");assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");
 assert.deepEqual(await r.json(),{ok:true,authority:"railway",engine:"olcall",configured:true,pion:true});
 assert.equal((await fetch(app.base+"/api/calling/health",{method:"POST"})).status,405);
});
test("bridge authentication rejects raw caller, wrong key, wrong audience and replay",async()=>{
 const body=JSON.stringify({id:"request-auth-0001",op:"health",args:{}});const signer=new BridgeAuth(doKey,"calling");
 assert.equal((await fetch(doUrl,{method:"POST",body})).status,401);
 const bad=new BridgeAuth(platformKey,"calling").headers(body,"/bridge/calling",ep.auth.bootId);
 assert.equal((await fetch(doUrl,{method:"POST",body,headers:bad})).status,401);
 const wrong=new BridgeAuth(doKey,"platform").headers(body,"/bridge/calling",ep.auth.bootId);
 assert.equal((await fetch(doUrl,{method:"POST",body,headers:wrong})).status,401);
 const headers=signer.headers(body,"/bridge/calling",ep.auth.bootId);
 assert.equal((await fetch(doUrl,{method:"POST",body,headers})).status,200);
 assert.equal((await fetch(doUrl,{method:"POST",body,headers})).status,401);
});
test("signed bridge binding remains safe and plaintext P2P signaling is rejected by the relay-only server",async()=>{
 const signer=new BridgeAuth(doKey,"calling");const body=JSON.stringify({id:"request-binding-0001",op:"health",args:{}});
 assert.equal((await fetch(doUrl,{method:"POST",body,headers:signer.headers(body,"/bridge/calling",ep.auth.bootId)})).status,200);
 const changed=JSON.stringify({id:"request-binding-0001",op:"request",args:{userId:actor(B),connId:"spoof",event:"call:hangup",data:{callId:"whatever"}}});
 assert.equal((await fetch(doUrl,{method:"POST",body:changed,headers:signer.headers(changed,"/bridge/calling",ep.auth.bootId)})).status,409);
 const r=await A.client.req("rtc:signal",{callId:"x",gen:0,seq:0,kind:"offer",sdp:"plain"});assert.equal(r.reason,"p2p_removed");
});
test("direct calls enforce policy, ignore forged actors, and issue caller-scoped olcall media",async()=>{
 const denied=await A.client.req("call:start",{peerId:actor(B)});assert.equal(denied.reason,"not_allowed");
 assert.equal((await B.client.req("dm:send",{to:actor(A),text:"permission fixture"})).ok,true);
 started=await A.client.req("call:start",{peerId:actor(B),userId:actor(C),callerId:actor(C)});assert.equal(started.ok,true,JSON.stringify(started));
 assert.equal(started.call.callerId,actor(A));assert.equal(started.call.calleeId,actor(B));assert.equal(started.media.provider,"olcall");
 assert.deepEqual(claims(started.media.token),{callId:started.call.id,userId:actor(A),role:"caller",exp:started.media.expiresAt,link:true});
});
test("holder resolution, first-answer wins, and room exclusion remain authoritative with olcall",async()=>{
 const callId=started.call.id;
 assert.equal((await C.client.req("call:accept",{callId,userId:actor(B)})).ok,false);
 const holder=await C.client.req("call:get",{callId});assert.equal(holder.ok,true);assert.equal(holder.media,null);
 assert.equal((await B.client.req("call:accept",{callId})).ok,true);
 const second=await B2.client.req("call:accept",{callId});assert.equal(second.ok,false);assert.equal(second.reason,"answered_elsewhere");
 const {calls}=await import("../../server/calls");assert.equal(calls()!.isBusy(actor(A)),true);
 const room=await C.client.req("room:create",{title:"Call exclusion fixture"});assert.equal(room.ok,true);
 const denied=await A.client.req("room:join",{roomId:room.roomId});assert.equal(denied.ok,false);assert.match(denied.error,/Hang up/);
});
test("established leaving releases occupancy and repeated lifecycle updates retain one durable message",async()=>{
 assert.equal((await C.client.req("call:hangup",{callId:started.call.id})).ok,false);
 assert.equal((await A.client.req("call:hangup",{callId:started.call.id})).ok,true);
 assert.equal((await A.client.req("call:current",{})).call,null);
 assert.equal((await B.client.req("call:current",{})).call.id,started.call.id);
 assert.equal((await B.client.req("call:hangup",{callId:started.call.id})).ok,true);
 const {store}=await import("../../server/store");
 await store.flush(true);
 assert.equal(store.callHistory(actor(A)).calls.find(m=>m.call?.id===started.call.id)?.call?.outcome,"completed");
 await A.client.req("call:hangup",{callId:started.call.id});await B.client.req("call:hangup",{callId:started.call.id});
 assert.equal(store.callHistory(actor(A)).calls.filter(m=>m.call?.id===started.call.id).length,1);
 assert.equal((await A.client.req("rc:keys:fetch",{callId:started.call.id})).reason,"p2p_removed");
});
test("self-room exclusion is atomic, peer busy does not block link admission, and pair metadata survives reload",async()=>{
 const room=await B.client.req("room:create",{title:"Call admission fixture"});assert.equal(room.ok,true);
 assert.equal((await B.client.req("room:join",{roomId:room.roomId})).ok,true);
 const whilePeerBusy=await A.client.req("call:start",{peerId:actor(B)});assert.equal(whilePeerBusy.ok,true,JSON.stringify(whilePeerBusy));assert.equal(whilePeerBusy.call.link,true);await A.client.req("call:hangup",{callId:whilePeerBusy.call.id});
 await B.client.req("room:leave",{roomId:room.roomId});
 const r=await A.client.req("call:start",{peerId:actor(B)});assert.equal(r.ok,true,JSON.stringify(r));
 const {store}=await import("../../server/store");await store.flush(true);
 const {PgPersistence}=await import("../../server/pg");const backend=new PgPersistence(process.env.DATABASE_URL!);
 try{const rows=await backend.loadCallLinks(r.call.id);assert.equal(rows.length,1);assert.equal(rows[0].id,r.call.id);assert.equal(rows[0].revokedAt,null)}finally{await backend.close()}
 await A.client.req("call:hangup",{callId:r.call.id});
 const {calls}=await import("../../server/calls");await wait(()=>!calls()!.isBusy(actor(A)));
});
test("native HTTP get and single-use token decline preserve participant/callee/active-call boundaries",async()=>{
 const {declineTokens}=await import("../../server/calls/declineToken");const H=(token:string)=>({headers:{"X-Call-Decline-Token":token}});
 const r=await A.client.req("call:start",{peerId:actor(B)});assert.equal(r.ok,true,JSON.stringify(r));
 const path=`/api/calls/${r.call.id}/decline`;
 const get=await api(app.base,`/api/calls/${r.call.id}`,undefined,{token:A.res.access??A.res.token??A.res.refresh});assert.equal(get.status,200);assert.equal(get.data.call.callerId,actor(A));assert.equal(get.data.media,undefined);
 const outsider=await api(app.base,`/api/calls/${r.call.id}`,undefined,{token:C.res.access??C.res.token??C.res.refresh});assert.equal(outsider.status,200);assert.equal(outsider.data.call.id,r.call.id);assert.equal(outsider.data.media,undefined);
 assert.equal((await api(app.base,path,{},H(declineTokens().mint(r.call.id,actor(A),r.call.expiresAt,r.call.invitationId)))).status,403);
 assert.equal((await api(app.base,path,{},H(declineTokens().mint(r.call.id,actor(C),r.call.expiresAt,r.call.invitationId)))).status,404);
 const valid=declineTokens().mint(r.call.id,actor(B),r.call.expiresAt,r.call.invitationId);
 assert.equal((await api(app.base,path,{},H(valid))).status,200);
 assert.equal((await api(app.base,path,{},H(valid))).status,409);
 const next=await A.client.req("call:start",{peerId:actor(B)});assert.equal(next.ok,true,JSON.stringify(next));assert.equal((await B.client.req("call:accept",{callId:next.call.id})).ok,true);
 const token=declineTokens().mint(next.call.id,actor(B),next.call.expiresAt,next.call.invitationId);
 assert.equal((await api(app.base,`/api/calls/${next.call.id}/decline`,{},H(token))).status,409);
 await A.client.req("call:hangup",{callId:next.call.id});await B.client.req("call:hangup",{callId:next.call.id});
});
test("olcall role tokens and video controls work while removed P2P signaling, keys and ICE requests fail closed",async()=>{
 const r=await A.client.req("call:start",{peerId:actor(B)});assert.equal(r.ok,true,JSON.stringify(r));const callId=r.call.id;
 const accepted=await B.client.req("call:accept",{callId});assert.equal(accepted.ok,true,JSON.stringify(accepted));
 assert.equal(claims(r.media.token).role,"caller");assert.equal(claims(accepted.media.token).role,"callee");
 assert.equal(claims(r.media.token).callId,callId);assert.equal(claims(accepted.media.token).callId,callId);
 assert.equal((await A.client.req("call:video",{callId,on:true})).ok,true);assert.equal((await A.client.req("call:video",{callId,on:false})).ok,true);
 for(const event of["rtc:signal","rc:msg","rc:keys:publish","rc:keys:fetch","rtc:iceConfig"]){
  const rejected=await A.client.req(event,{callId});assert.equal(rejected.ok,false);assert.equal(rejected.reason,"p2p_removed");
 }
 await A.client.req("call:hangup",{callId});await B.client.req("call:hangup",{callId});
});
test("an ended session leaves durable room metadata recoverable without reviving media or revoking the room",async()=>{
 const r=await A.client.req("call:start",{peerId:actor(B)});assert.equal(r.ok,true,JSON.stringify(r));
 assert.equal((await B.client.req("call:accept",{callId:r.call.id})).ok,true);
 await A.client.req("call:hangup",{callId:r.call.id});await B.client.req("call:hangup",{callId:r.call.id});
 const {store}=await import("../../server/store");await store.flush(true);
 assert.equal(store.callHistory(actor(A)).calls.find(m=>m.call?.id===r.call.id)?.call?.outcome,"completed");
 const {PgPersistence}=await import("../../server/pg");const backend=new PgPersistence(process.env.DATABASE_URL!);
 try{const rows=await backend.loadCallLinks(r.call.id);assert.equal(rows.length,1);assert.equal(rows[0].revokedAt,null)}finally{await backend.close()}
 const current=await A.client.req("call:get",{callId:r.call.id});assert.equal(current.ok,true);assert.equal(current.call.id,r.call.id);assert.equal(current.media,null);
});
test("boot epochs reject captured pre-restart traffic; expiry/path/body tampering rejected",()=>{
 let now=1_800_000_000_000;const auth=new BridgeAuth(doKey,"calling",()=>now);const body="{}";const h=auth.headers(body,"/bridge/calling",auth.bootId);
 assert.equal(auth.verify(body,"/other",h),"signature");assert.equal(auth.verify("bad","/bridge/calling",h),"signature");now+=31_000;assert.equal(auth.verify(body,"/bridge/calling",h),"expired");
 assert.equal(new BridgeAuth(doKey,"calling").verify(body,"/bridge/calling",h),"stale_boot");
});
test("production bridge URL validation rejects non-HTTPS, wrong host, port, credentials and arbitrary targets",()=>{
 for(const s of["http://turn.openlounge.app:18443/bridge/calling","https://other.example:18443/bridge/calling","https://u:p@turn.openlounge.app:18443/bridge/calling","https://turn.openlounge.app:4444/bridge/calling","https://127.0.0.1:18443/bridge/calling","https://turn.openlounge.app:18443/anything"])assert.throws(()=>validateBridgeUrl(s,"calling"));
 assert.ok(validateBridgeUrl("https://turn.openlounge.app:18443/bridge/calling","calling"));
});
test("authenticated visibility changes reach the current call service for background-ring behavior",async()=>{
 const {calls}=await import("../../server/calls");const service=calls()!;let seen=false;const original=service.visibilityChanged.bind(service);
 service.visibilityChanged=u=>{if(u===actor(B))seen=true;original(u)};
 try{await B.client.req("presence:visible",{visible:true});await B.client.req("presence:visible",{visible:false});await wait(()=>seen)}finally{service.visibilityChanged=original}
});
test("invalid retired bridge configuration cannot disable olcall or chats or replace the single writer",async()=>{
 const old=process.env.CALLING_BRIDGE_URL;try{
  process.env.CALLING_BRIDGE_URL="https://untrusted.example/bridge/calling";
  const {wirePlatformCalls}=await import("../../server/calls/bridge/platform");assert.doesNotThrow(()=>wirePlatformCalls({} as any));
  const health=await fetch(app.base+"/api/calling/health");assert.equal(health.status,200);assert.equal((await health.json()).engine,"olcall");
  const r=await A.client.req("call:start",{peerId:actor(B)});assert.equal(r.ok,true,JSON.stringify(r));
  assert.equal((await A.client.req("dm:send",{to:actor(B),text:"chat remains available"})).ok,true);
  assert.ok((await import("../../server/calls")).calls());await A.client.req("call:hangup",{callId:r.call.id});
 }finally{process.env.CALLING_BRIDGE_URL=old}
});
