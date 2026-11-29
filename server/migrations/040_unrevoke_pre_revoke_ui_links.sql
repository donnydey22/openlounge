-- Repair owner-attributed ring terminations recorded before the first revoke-UI build.
-- 7e47324 was observed deployed at 2026-11-28 01:09 UTC (1795828140000 ms).
-- The fixed cutoff makes reapplication safe: a genuine later owner revocation stays revoked.
WITH candidates AS (
  SELECT id, pair_key, created_at
  FROM call_links
  WHERE revoked_at IS NOT NULL
    AND revoked_at < 1795828140000
    AND revoked_by = owner_id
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
