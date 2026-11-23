import "./env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PgPersistence } from "../../server/pg";
import { Store } from "../../server/store";
import type { Persistence, UserRecord } from "../../server/persistence";

const user = (id: string): UserRecord => ({
  id, name: id, username: id, color: "#000", bio: "", isBot: false,
  createdAt: 1, baseFollowers: 0, baseFollowing: 0,
});

test("pair-room INSERT binds owner_id to creatorId, never the room id", async () => {
  const pg = new PgPersistence("postgresql://unused:unused@127.0.0.1/unused");
  const calls: { sql: string; params?: unknown[] }[] = [];
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      if (sql.startsWith("INSERT INTO call_links")) {
        const p = params!;
        return { rows: [{ id: p[0], caller_id: p[1], callee_id: p[2], created_at: p[3], pair_key: p[4],
          canonical_id: null, owner_id: p[1], revoked_at: null, revoked_by: null }] };
      }
      if (sql.startsWith("SELECT * FROM call_links")) return { rows: [] };
      return { rows: [] };
    },
    release: () => {},
  };
  (pg as unknown as { pool: unknown }).pool = { connect: async () => client };
  const row = await pg.resolveCallLink("creator", "peer", 123);
  const insert = calls.find((c) => c.sql.startsWith("INSERT INTO call_links"))!;
  assert.match(insert.sql, /VALUES\(\$1,\$2,\$3,\$4,\$5,NULL,\$2\)/);
  assert.deepEqual(insert.params, [row.id, "creator", "peer", 123, "creator:peer"]);
  assert.equal(row.ownerId, "creator");
});

test("Postgres pair resolution strictly flushes pending user rows first", async () => {
  const store = new Store();
  store.users.set("creator", user("creator"));
  store.users.set("peer", user("peer"));
  const order: string[] = [];
  const backend: Persistence = {
    kind: "postgres", where: "test",
    load: async () => ({ db: null, empty: false }),
    close: async () => {},
    save: async (db) => { order.push(`save:${db.users.map((u) => u.id).sort().join(",")}`); },
    resolveCallLink: async (creatorId, peerId, createdAt) => {
      order.push("resolve");
      return { id: "room", callerId: creatorId, calleeId: peerId, createdAt,
        ownerId: creatorId, pairKey: [creatorId, peerId].sort().join(":"), canonicalId: null };
    },
  };
  (store as unknown as { backend: Persistence }).backend = backend;
  const row = await store.resolveCallLink("creator", "peer", 123);
  assert.equal(row.id, "room");
  assert.deepEqual(order, ["save:creator,peer", "resolve"]);
});

test("038 lets a 036-era INSERT omit pair_key and owner_id after code rollback", () => {
  const sql = readFileSync(new URL("../../server/migrations/038_call_links_036_insert_compat.sql", import.meta.url), "utf8");
  assert.match(sql, /BEFORE INSERT ON call_links/);
  assert.match(sql, /NEW\.pair_key := LEAST\(NEW\.caller_id, NEW\.callee_id\)/);
  assert.match(sql, /NEW\.owner_id := NEW\.caller_id/);
  assert.match(sql, /NEW\.canonical_id := live_canonical/);
});

test("native shells receive foreground incoming rings; browser-only posts remain a no-op", () => {
  const src = readFileSync(new URL("../../src/components/calls/CallProvider.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(lastIncomingNative\.current !== s\.call\.id\)/);
  assert.doesNotMatch(src, /if \(!appVisible\(\) && lastIncomingNative/);
});
