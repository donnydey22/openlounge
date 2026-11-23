-- One durable two-person room per intended pair.  Historical links remain valid aliases.
-- roomId is call_links.id; invitation/ring generations deliberately live outside this table.
ALTER TABLE call_links ADD COLUMN IF NOT EXISTS pair_key text;
ALTER TABLE call_links ADD COLUMN IF NOT EXISTS canonical_id text;
ALTER TABLE call_links ADD COLUMN IF NOT EXISTS owner_id text;
ALTER TABLE call_links ADD COLUMN IF NOT EXISTS revoked_at bigint;
ALTER TABLE call_links ADD COLUMN IF NOT EXISTS revoked_by text;

UPDATE call_links
SET pair_key = LEAST(caller_id, callee_id) || ':' || GREATEST(caller_id, callee_id)
WHERE pair_key IS NULL;

-- Oldest row wins deterministically.  Other historical rows keep their IDs and resolve to it.
WITH ranked AS (
  SELECT id, first_value(id) OVER (PARTITION BY pair_key ORDER BY created_at, id) AS canonical
  FROM call_links
)
UPDATE call_links AS l
SET canonical_id = NULLIF(r.canonical, l.id),
    owner_id = COALESCE(l.owner_id, l.caller_id)
FROM ranked AS r
WHERE r.id = l.id;

ALTER TABLE call_links ALTER COLUMN pair_key SET NOT NULL;
ALTER TABLE call_links ALTER COLUMN owner_id SET NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'call_links_canonical_fk') THEN
    ALTER TABLE call_links ADD CONSTRAINT call_links_canonical_fk
      FOREIGN KEY (canonical_id) REFERENCES call_links(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'call_links_owner_fk') THEN
    ALTER TABLE call_links ADD CONSTRAINT call_links_owner_fk
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'call_links_revoker_fk') THEN
    ALTER TABLE call_links ADD CONSTRAINT call_links_revoker_fk
      FOREIGN KEY (revoked_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'call_links_pair_key_check') THEN
    ALTER TABLE call_links ADD CONSTRAINT call_links_pair_key_check
      CHECK (pair_key = LEAST(caller_id, callee_id) || ':' || GREATEST(caller_id, callee_id)) NOT VALID;
  END IF;
END $$;

-- Only the current, non-revoked canonical room is unique for a pair.  Revocation may be followed
-- by an explicitly created replacement without making any old revoked URL valid again.
CREATE UNIQUE INDEX IF NOT EXISTS call_links_live_pair_uq
  ON call_links(pair_key) WHERE canonical_id IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS call_links_canonical_lookup
  ON call_links(canonical_id) WHERE canonical_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS call_links_pair_lookup ON call_links(pair_key, created_at, id);
