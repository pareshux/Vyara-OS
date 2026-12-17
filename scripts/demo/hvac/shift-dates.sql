-- Capability: Platform (demo data) — ARCH-008
-- Moves the HVAC demo company's history forward so its "today" is today again.
-- The seed dates everything relative to the day it ran; a day later the
-- dashboard's "Today from site", the evening summary and "N days on this"
-- all read one day stale. This shifts every date and time column of every
-- company table by the same number of days, so the story stays the same.
--
-- How far: from the newest site report day to today (India time).
-- Run as the database owner (Supabase's postgres role is enough), in one
-- transaction. The company tables' own triggers are switched off for the
-- shift and back on before the end, so nothing re-fires (no new timeline
-- rows, no guard refusing a history row). Other companies' rows are not
-- touched; their tables are locked for the few seconds this takes.
-- Safe to run again: on the day it ran it shifts by 0 and does nothing.

BEGIN;
DO $$
DECLARE
  tid   uuid := (SELECT id FROM tenant WHERE slug = 'hvac-demo');
  days  int;
  r     record;
  x     record;
  n     bigint;
  total bigint := 0;
  at    timestamptz := now();
  t8    timestamptz;
  f     float8;
  sq    text;
  trg   text[] := '{}';
  tg    record;
  wh    text;
  midnight timestamptz := (((now() AT TIME ZONE 'Asia/Kolkata')::date)::text || ' 00:00')::timestamp AT TIME ZONE 'Asia/Kolkata';
BEGIN
  IF tid IS NULL THEN RAISE EXCEPTION 'no hvac-demo company'; END IF;
  days := (now() AT TIME ZONE 'Asia/Kolkata')::date - (SELECT max(report_date) FROM site_report WHERE tenant_id = tid);
  IF days IS NULL OR days <= 0 THEN RAISE NOTICE 'nothing to shift (% days)', days; RETURN; END IF;

  -- Switch off the enabled user triggers on company tables; back on below.
  FOR tg IN
    SELECT c.relname, t.tgname
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid AND c.relkind = 'r'
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
     WHERE NOT t.tgisinternal AND t.tgenabled = 'O'
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
  LOOP
    EXECUTE format('ALTER TABLE %I DISABLE TRIGGER %I', tg.relname, tg.tgname);
    trg := trg || format('%I.%I', tg.relname, tg.tgname);
  END LOOP;

  FOR r IN
    SELECT c.oid, c.relname,
           string_agg(format('%1$I = %1$I + %2$s', a.attname,
                      CASE WHEN a.atttypid = 'date'::regtype THEN days::text ELSE format('interval %L', days || ' days') END), ', ') AS sets,
           string_agg(format('%I::timestamptz', a.attname), ', ') AS cols,
           bool_or(a.attname = 'created_at') AS has_created
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
                          AND a.atttypid IN ('timestamptz'::regtype, 'timestamp'::regtype, 'date'::regtype)
     WHERE c.relkind = 'r'
       AND EXISTS (SELECT 1 FROM pg_attribute t WHERE t.attrelid = c.oid AND t.attname = 'tenant_id' AND NOT t.attisdropped)
     GROUP BY c.oid, c.relname
  LOOP
    -- Rows people added today (created since midnight) are real: leave them.
    wh := CASE WHEN r.has_created THEN 'tenant_id::text = $1 AND (created_at IS NULL OR created_at < $2)' ELSE 'tenant_id::text = $1' END;
    BEGIN
      EXECUTE format('UPDATE %I SET %s WHERE %s', r.relname, r.sets, wh) USING tid::text, midnight;
      GET DIAGNOSTICS n = ROW_COUNT;
    EXCEPTION WHEN unique_violation THEN
      -- A unique key includes a date (one attendance per person per day…):
      -- move the newest rows first so each lands on a day already vacated.
      n := 0;
      FOR x IN EXECUTE format('SELECT ctid AS c FROM %I WHERE %s ORDER BY greatest(%s) DESC NULLS LAST',
                              r.relname, wh, r.cols) USING tid::text, midnight
      LOOP
        EXECUTE format('UPDATE %I SET %s WHERE ctid = $1', r.relname, r.sets) USING x.c;
        n := n + 1;
      END LOOP;
    END;
    total := total + n;
  END LOOP;
  RAISE NOTICE 'shifted % rows forward by % day(s)', total, days;

  -- The seed's "today" runs until about 8 pm. Shown at 11 am, that reads as
  -- times still to come. Squeeze today's 8 am–8 pm into 8 am–(now − 10 min),
  -- keeping the order. Only when there is room (after 8:10 am India time).
  t8 := (((at AT TIME ZONE 'Asia/Kolkata')::date)::text || ' 08:00')::timestamp AT TIME ZONE 'Asia/Kolkata';
  IF at - interval '10 minutes' > t8 THEN
    f := extract(epoch FROM (at - interval '10 minutes' - t8)) / (12 * 3600);
    IF f < 1 THEN
      FOR r IN
        SELECT c.relname,
               string_agg(format('%1$I = CASE WHEN %1$I >= $2 AND %1$I < $2 + interval ''12 hours'' THEN $2 + (%1$I - $2) * $3 ELSE %1$I END', a.attname), ', ') AS sq
          FROM pg_class c
          JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
          JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
                              AND a.atttypid = 'timestamptz'::regtype
         WHERE c.relkind = 'r'
           AND EXISTS (SELECT 1 FROM pg_attribute t WHERE t.attrelid = c.oid AND t.attname = 'tenant_id' AND NOT t.attisdropped)
         GROUP BY c.relname
      LOOP
        EXECUTE format('UPDATE %I SET %s WHERE tenant_id::text = $1', r.relname, r.sq) USING tid::text, t8, f;
      END LOOP;
      RAISE NOTICE 'today''s times squeezed into 8 am – %', to_char(at - interval '10 minutes', 'HH24:MI');
    END IF;
  END IF;

  FOR i IN 1 .. coalesce(array_length(trg, 1), 0) LOOP
    EXECUTE format('ALTER TABLE %s ENABLE TRIGGER %s', split_part(trg[i], '.', 1), split_part(trg[i], '.', 2));
  END LOOP;
  RAISE NOTICE '% triggers switched off and back on', coalesce(array_length(trg, 1), 0);
END $$;
COMMIT;
