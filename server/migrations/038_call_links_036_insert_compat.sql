-- Keep code rollback safe: 036-era inserts provide only id, caller_id, callee_id, created_at.
-- Fill the Phase 3 ownership/pair fields before INSERT without changing any existing row.
-- A rollback-era second link for the same live pair becomes an alias, preserving the partial unique index.
CREATE OR REPLACE FUNCTION call_links_phase3_insert_defaults()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rollback_insert boolean := NEW.pair_key IS NULL;
  live_canonical text;
BEGIN
  IF NEW.pair_key IS NULL THEN
    NEW.pair_key := LEAST(NEW.caller_id, NEW.callee_id) || ':' || GREATEST(NEW.caller_id, NEW.callee_id);
  END IF;
  IF NEW.owner_id IS NULL THEN
    NEW.owner_id := NEW.caller_id;
  END IF;
  IF rollback_insert AND NEW.canonical_id IS NULL THEN
    SELECT id INTO live_canonical FROM call_links
      WHERE pair_key = NEW.pair_key AND canonical_id IS NULL AND revoked_at IS NULL LIMIT 1;
    NEW.canonical_id := live_canonical;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS call_links_phase3_insert_defaults ON call_links;
CREATE TRIGGER call_links_phase3_insert_defaults
BEFORE INSERT ON call_links
FOR EACH ROW EXECUTE FUNCTION call_links_phase3_insert_defaults();
