import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { CallService, type CallLinkRow } from "../../server/calls/service";
import { PgPersistence } from "../../server/pg";
import type { OlcallEvent } from "../../server/calls/olcallToken";
import { linkReply } from "./linkRound4Harness";

const migration = (name: string) => readFileSync(new URL(`../../server/migrations/${name}`, import.meta.url), "utf8");
const database = () => {
  const url = process.env.CALL_LOG_TEST_PG ?? process.env.TEST_DATABASE_URL;
  assert.ok(url, "set CALL_LOG_TEST_PG for the real-Postgres Round 4 tests");
  return url;
};
async function schema(client: pg.Client) {
  await client.query("CREATE TEMP TABLE users(id text PRIMARY KEY)");
  await client.query(migration("036_call_links.sql").replace("CREATE TABLE IF NOT EXISTS call_links", "CREATE TEMP TABLE call_links"));
  await client.query(migration("037_persistent_pair_call_rooms.sql"));
}
const linkRow = (x: any, requestedId?: string): CallLinkRow => ({
  id: x.id, callerId: x.caller_id, calleeId: x.callee_id, createdAt: Number(x.created_at), ownerId: x.owner_id,
  pairKey: x.pair_key, canonicalId: x.canonical_id ?? null,
  revokedAt: x.revoked_at == null ? null : Number(x.revoked_at), revokedBy: x.revoked_by ?? null,
  ...(requestedId && requestedId !== x.id ? { requestedId } : {}),
});

test("real Postgres migration 039 repairs ring revocations, aliases to live rooms, and is idempotent", async () => {
  const client = new pg.Client({ connectionString: database() });
  await client.connect();
  try {
    await schema(client);
    await client.query("INSERT INTO users(id) VALUES('a'),('b'),('c')");
    const insert = (id: string, caller: string, callee: string, createdAt: number, revokedAt: number | null, revokedBy: string | null) =>
      client.query(`INSERT INTO call_links(id,caller_id,callee_id,created_at,pair_key,canonical_id,owner_id,revoked_at,revoked_by)
        VALUES($1,$2,$3,$4,LEAST($2,$3)||':'||GREATEST($2,$3),NULL,$2,$5,$6)`, [id,caller,callee,createdAt,revokedAt,revokedBy]);
    await insert("restore", "a", "a", 1, 10, "b");
    await insert("live", "a", "b", 2, null, null);
    await insert("alias", "a", "b", 3, 11, "b");
    await insert("owner", "a", "c", 4, 12, "a");
    await insert("first", "b", "c", 5, 13, "c");
    await insert("second", "b", "c", 6, 14, "c");
    const repair = migration("039_unrevoke_ring_terminated_links.sql");
    await client.query(repair);
    const once = (await client.query("SELECT id,pair_key,canonical_id,revoked_at,revoked_by FROM call_links ORDER BY id")).rows;
    await client.query(repair);
    assert.deepEqual((await client.query("SELECT id,pair_key,canonical_id,revoked_at,revoked_by FROM call_links ORDER BY id")).rows, once);
    const byId = new Map(once.map((row) => [row.id, row]));
    assert.equal(byId.get("restore").revoked_at, null); assert.equal(byId.get("restore").canonical_id, null);
    assert.equal(byId.get("alias").revoked_at, null); assert.equal(byId.get("alias").canonical_id, "live");
    assert.equal(Number(byId.get("owner").revoked_at), 12); assert.equal(byId.get("owner").revoked_by, "a");
    assert.equal(byId.get("first").canonical_id, null); assert.equal(byId.get("first").revoked_at, null);
    assert.equal(byId.get("second").canonical_id, "first"); assert.equal(byId.get("second").revoked_at, null);
  } finally { await client.end(); }
});

test("real Postgres migration 040 repairs pre-revoke-UI owner rows but preserves later owner revocations", async () => {
  const client = new pg.Client({ connectionString: database() });
  await client.connect();
  try {
    await schema(client);
    await client.query("INSERT INTO users(id) VALUES('a'),('b')");
    const cutoff = 1_795_828_140_000;
    const insert = (id: string, createdAt: number, revokedAt: number | null) =>
      client.query(`INSERT INTO call_links(id,caller_id,callee_id,created_at,pair_key,canonical_id,owner_id,revoked_at,revoked_by)
        VALUES($1,'a','b',$2,'a:b',NULL,'a',$3,CASE WHEN $3::bigint IS NULL THEN NULL ELSE 'a' END)`, [id, createdAt, revokedAt]);
    await insert("live-040", 1, null);
    await insert("pre-ui-owner-040", 2, cutoff - 1);
    await insert("post-ui-owner-040", 3, cutoff);
    await client.query(migration("039_unrevoke_ring_terminated_links.sql"));
    const repair = migration("040_unrevoke_pre_revoke_ui_links.sql");
    await client.query(repair);
    const once = (await client.query("SELECT id,canonical_id,revoked_at,revoked_by FROM call_links ORDER BY id")).rows;
    await client.query(repair);
    assert.deepEqual((await client.query("SELECT id,canonical_id,revoked_at,revoked_by FROM call_links ORDER BY id")).rows, once);
    const byId = new Map(once.map((row) => [row.id, row]));
    assert.equal(byId.get("pre-ui-owner-040").canonical_id, "live-040");
    assert.equal(byId.get("pre-ui-owner-040").revoked_at, null);
    assert.equal(byId.get("pre-ui-owner-040").revoked_by, null);
    assert.equal(byId.get("post-ui-owner-040").canonical_id, null);
    assert.equal(Number(byId.get("post-ui-owner-040").revoked_at), cutoff);
    assert.equal(byId.get("post-ui-owner-040").revoked_by, "a");
  } finally { await client.end(); }
});

test("real Postgres migration 041 repairs every cause-less revocation (the real f592133f shape) and keeps owner revokes", async () => {
  const client = new pg.Client({ connectionString: database() });
  await client.connect();
  try {
    await schema(client);
    await client.query("INSERT INTO users(id) VALUES('a'),('b'),('c'),('d')");
    await client.query(migration("039_unrevoke_ring_terminated_links.sql"));
    await client.query(migration("040_unrevoke_pre_revoke_ui_links.sql"));
    const insert = (id: string, caller: string, callee: string, createdAt: number, revokedAt: number | null, revokedBy: string | null) =>
      client.query(`INSERT INTO call_links(id,caller_id,callee_id,created_at,pair_key,canonical_id,owner_id,revoked_at,revoked_by)
        VALUES($1,$2,$3,$4,LEAST($2,$3)||':'||GREATEST($2,$3),NULL,$2,$5,$6)`, [id, caller, callee, createdAt, revokedAt, revokedBy]);
    // f592133f-56d9-4415-b034-db35aadee729: owner-attributed ring-timeout revocation after 040's cutoff (Nov 27 22:29 MST).
    const f592 = "f592133f-56d9-4415-b034-db35aadee729";
    await insert(f592, "a", "b", 1_795_800_000_000, 1_795_843_742_540, "a");
    await insert("later-ring-alias", "a", "b", 1_795_843_800_000, 1_795_843_900_000, "a"); // second ring-end row, same pair
    await insert("live-cd", "c", "d", 1, null, null);
    await insert("ring-cd", "c", "d", 2, 1_795_843_742_540, "c");
    const repair = migration("041_revoke_reason_repair_ring_revocations.sql");
    assert.doesNotMatch(repair, /DROP|TRUNCATE|DELETE|1795828140000/i);
    await client.query(repair);
    // A deliberate owner revoke after 041 records its cause and must survive reapplication.
    await insert("owner-ab", "b", "a", 1_795_900_000_000, 1_795_900_001_000, "b");
    await client.query("UPDATE call_links SET revoke_reason='owner' WHERE id='owner-ab'");
    const once = (await client.query("SELECT id,canonical_id,revoked_at,revoked_by,revoke_reason FROM call_links ORDER BY id")).rows;
    await client.query(repair);
    assert.deepEqual((await client.query("SELECT id,canonical_id,revoked_at,revoked_by,revoke_reason FROM call_links ORDER BY id")).rows, once);
    const byId = new Map(once.map((row) => [row.id, row]));
    assert.equal(byId.get(f592).revoked_at, null); assert.equal(byId.get(f592).revoked_by, null); assert.equal(byId.get(f592).canonical_id, null);
    assert.equal(byId.get("later-ring-alias").revoked_at, null); assert.equal(byId.get("later-ring-alias").canonical_id, f592);
    assert.equal(byId.get("ring-cd").revoked_at, null); assert.equal(byId.get("ring-cd").canonical_id, "live-cd");
    assert.equal(Number(byId.get("owner-ab").revoked_at), 1_795_900_001_000); assert.equal(byId.get("owner-ab").revoke_reason, "owner");
    assert.equal((await client.query("SELECT count(*)::int n FROM call_links WHERE canonical_id IS NULL AND revoked_at IS NULL AND pair_key='a:b'")).rows[0].n, 1);
  } finally { await client.end(); }
});

test("real Postgres rows stay unrevoked after timeout, decline, and caller cancel", async () => {
  const client = new pg.Client({ connectionString: database() });
  await client.connect();
  let service: CallService | null = null;
  try {
    await schema(client);
    await client.query("INSERT INTO users(id) VALUES('a'),('b')");
    const clock = { now: 1_700_000_000_000 }; let terminations = 0; let mediaSeq = 0;
    const one = async (id: string) => linkRow((await client.query("SELECT * FROM call_links WHERE id=$1", [id])).rows[0]);
    service = new CallService({
      emitUser: () => {}, isConnected: () => true, isForeground: () => true,
      peer: (id) => ({ id, name: id, color: "#000", photoUrl: null }), policy: () => ({ ok: true }), inRoom: () => false,
      appendCallMessage: () => {}, now: () => clock.now, log: () => {},
      selectMedia: () => ({ provider: "p2p", issue: async ({ callId, userId }) => ({ provider: "p2p", url: "wss://media", token: `${callId}:${userId}:${++mediaSeq}` }), close: () => {} }),
      olcallEvent: (async (event: OlcallEvent, id: string) => linkReply(event, id)) as never,
      linkStore: {
        save: async (row) => { await client.query("INSERT INTO call_links(id,caller_id,callee_id,created_at,pair_key,canonical_id,owner_id,revoked_at,revoked_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO NOTHING", [row.id,row.callerId,row.calleeId,row.createdAt,row.pairKey,row.canonicalId,row.ownerId,row.revokedAt,row.revokedBy]); },
        resolve: async (creatorId, peerId, createdAt) => {
          const pairKey = [creatorId, peerId].sort().join(":");
          const found = await client.query("SELECT * FROM call_links WHERE pair_key=$1 AND canonical_id IS NULL AND revoked_at IS NULL LIMIT 1", [pairKey]);
          if (found.rows[0]) return linkRow(found.rows[0]);
          const id = randomUUID();
          const inserted = await client.query("INSERT INTO call_links(id,caller_id,callee_id,created_at,pair_key,canonical_id,owner_id) VALUES($1,$2,$3,$4,$5,NULL,$2) RETURNING *", [id,creatorId,peerId,createdAt,pairKey]);
          return linkRow(inserted.rows[0]);
        },
        load: async (id) => {
          if (!id) return (await client.query("SELECT * FROM call_links WHERE canonical_id IS NULL AND revoked_at IS NULL")).rows.map((row) => linkRow(row));
          const requested = await client.query("SELECT * FROM call_links WHERE id=$1", [id]);
          if (!requested.rows[0]) return [];
          const canonicalId = requested.rows[0].canonical_id ?? id;
          return [linkRow((await client.query("SELECT * FROM call_links WHERE id=$1", [canonicalId])).rows[0], id)];
        },
        revoke: async (id, ownerId, revokedAt) => {
          const result = await client.query("UPDATE call_links SET revoked_at=$3,revoked_by=$2 WHERE id=(SELECT COALESCE(canonical_id,id) FROM call_links WHERE id=$1) AND owner_id=$2 AND revoked_at IS NULL RETURNING *", [id,ownerId,revokedAt]);
          return result.rows[0] ? linkRow(result.rows[0], id) : null;
        },
        terminate: async (id, userId, endedAt) => {
          terminations++;
          const result = await client.query("UPDATE call_links SET revoked_at=$3,revoked_by=$2 WHERE id=(SELECT COALESCE(canonical_id,id) FROM call_links WHERE id=$1) AND (caller_id=$2 OR callee_id=$2) AND revoked_at IS NULL RETURNING *", [id,userId,endedAt]);
          return result.rows[0] ? linkRow(result.rows[0], id) : null;
        },
      },
    });
    const made = await service.createLink("a", "b"); assert.ok(made.ok); if (!made.ok) return;
    const id = made.call.id;
    const assertLive = async () => {
      const row = await one(id); assert.equal(row.revokedAt, null); assert.equal(row.revokedBy, null); assert.equal(terminations, 0);
    };
    assert.ok((await service.joinLink(id, "a", "ca1", "web", true, true)).ok);
    clock.now += 31_000; (service as any).timeout(id, (service as any).calls.get(id).invitation.id); await new Promise(setImmediate); await assertLive();
    assert.ok((await service.joinLink(id, "a", "ca2", "web", true, true)).ok);
    await service.decline(id, "b", (service as any).calls.get(id).invitation.id); await assertLive();
    assert.ok((await service.joinLink(id, "a", "ca3", "web", true, true)).ok);
    await service.hangup(id, "a"); await assertLive();
  } finally { service?.dispose(); await client.end(); }
});


test("production PgPersistence mints one replacement across concurrent pools after revocation", async () => {
  const url = database();
  const suffix = randomUUID();
  const a = `pg-resolve-a-${suffix}`, b = `pg-resolve-b-${suffix}`;
  const pairKey = [a, b].sort().join(":");
  const admin = new pg.Client({ connectionString: url });
  const left = new PgPersistence(url), right = new PgPersistence(url);
  await admin.connect();
  try {
    await left.connectAndMigrate();
    await admin.query(`INSERT INTO users(id,name,username,color,created_at)
      VALUES($1,'PG A',$3,'#000000',1),($2,'PG B',$4,'#000000',1)`,
      [a, b, `pga${suffix.replaceAll("-", "")}`, `pgb${suffix.replaceAll("-", "")}`]);
    const resolve = (pool: PgPersistence, creator: string, peer: string, at: number) => pool.resolveCallLink(creator, peer, at);
    const first = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      resolve(i % 2 ? left : right, i % 3 ? a : b, i % 3 ? b : a, 100 + i)));
    assert.equal(new Set(first.map((row) => row.id)).size, 1);
    const revokedId = first[0].id;
    assert.ok(await left.revokeCallLink(revokedId, first[0].ownerId, 1_000));

    const recovered = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      resolve(i % 2 ? right : left, i % 3 ? b : a, i % 3 ? a : b, 2_000 + i)));
    assert.equal(new Set(recovered.map((row) => row.id)).size, 1);
    assert.notEqual(recovered[0].id, revokedId);
    const rows = (await admin.query(
      "SELECT id,revoked_at FROM call_links WHERE pair_key=$1 AND canonical_id IS NULL ORDER BY created_at,id", [pairKey])).rows;
    assert.equal(rows.filter((row) => row.revoked_at === null).length, 1);
    assert.equal(rows.find((row) => row.revoked_at === null)?.id, recovered[0].id);
    assert.notEqual(rows.find((row) => row.id === revokedId)?.revoked_at, null);
  } finally {
    await admin.query("DELETE FROM call_links WHERE pair_key=$1", [pairKey]).catch(() => {});
    await admin.query("DELETE FROM users WHERE id=ANY($1::text[])", [[a, b]]).catch(() => {});
    await Promise.all([left.close(), right.close()]);
    await admin.end();
  }
});
