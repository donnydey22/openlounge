-- Record why a durable pair room was revoked, and repair every revocation that was not a deliberate owner revoke.
-- Standing rule (Donny): links are never revoked by ring timeout, decline or cancel. Before this column existed the
-- only production writer of revoked_at was the ring ending (the owner-attributed terminateBy path; no build ever
-- shipped a call:revoke UI), so a revoked row without a recorded cause is a ring-end revocation. Keyed on cause, not
-- on a cutoff time (040 missed f592133f, revoked by a ring timeout at 2026-11-28 05:29 UTC). Owner revokes from now on
-- write revoke_reason = 'owner' and are never touched, which also makes reapplication safe.
ALTER TABLE call_links ADD COLUMN IF NOT EXISTS revoke_reason text;

WITH candidates AS (
  SELECT id, pair_key, created_at
  FROM call_links
  WHERE revoked_at IS NOT NULL AND revoke_reason IS NULL
), chosen AS (
  SELECT c.id,
         COALESCE(live.id, first_value(c.id) OVER (
           PARTITION BY c.pair_key ORDER BY c.created_at, c.id
         )) AS target_id
  FROM candidates AS c
  LEFT JOIN LATERAL (
    SELECT l.id
    FROM call_links AS l
    WHERE l.pair_key = c.pair_key AND l.canonical_id IS NULL AND l.revoked_at IS NULL
    ORDER BY l.created_at, l.id
    LIMIT 1
  ) AS live ON TRUE
)
UPDATE call_links AS repaired
SET canonical_id = NULLIF(chosen.target_id, repaired.id),
    revoked_at = NULL,
    revoked_by = NULL
FROM chosen
WHERE repaired.id = chosen.id;
