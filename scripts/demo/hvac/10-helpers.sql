-- Capability: Platform (demo data) — ARCH-008
-- HVAC demo company: helper functions. Session-only (pg_temp); run in the
-- same transaction as 20-people.sql … 90-finish.sql (see run.sh / README).
--
-- How dates work: every row this seed creates is first written "now" by the
-- product's own triggers and functions (stage work, history, tasks, alerts,
-- timeline), then re-dated to the day it is meant to have happened. In one
-- transaction now() is constant, so "created_at = now()" picks out exactly
-- the rows the last step made.

CREATE TEMP TABLE IF NOT EXISTS demo_cfg (k text PRIMARY KEY, v text) ON COMMIT DROP;

CREATE OR REPLACE FUNCTION pg_temp.tid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT v::uuid FROM demo_cfg WHERE k = 'tenant_id' $$;

-- A moment N days ago (India time), e.g. pg_temp.t(12, '10:30').
CREATE OR REPLACE FUNCTION pg_temp.t(days_ago numeric, hhmm text DEFAULT '11:00') RETURNS timestamptz LANGUAGE sql STABLE AS
$$ SELECT (((current_date - floor(days_ago)::int)::text || ' ' || hhmm)::timestamp AT TIME ZONE 'Asia/Kolkata') $$;

CREATE OR REPLACE FUNCTION pg_temp.d(days_ago int) RETURNS date LANGUAGE sql STABLE AS
$$ SELECT current_date - days_ago $$;

CREATE OR REPLACE FUNCTION pg_temp.u(p_email text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM auth.users WHERE lower(email) = lower(p_email) $$;

-- First active person in a department (for work that department picks up).
CREATE OR REPLACE FUNCTION pg_temp.dept_user(p_dept text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM user_profile WHERE tenant_id = pg_temp.tid() AND department = p_dept AND is_active
   ORDER BY (role = 'admin'), created_at LIMIT 1 $$;

CREATE OR REPLACE FUNCTION pg_temp.stage(p_seg text, p_key text) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT id FROM pipeline_stage WHERE tenant_id = pg_temp.tid() AND segment = p_seg AND stage_key = p_key $$;

CREATE OR REPLACE FUNCTION pg_temp.sysid(p_table text, p_key text) RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE r uuid;
BEGIN
  EXECUTE format('SELECT id FROM %I WHERE stage_key = $1 AND tenant_id IS NULL LIMIT 1', p_table) INTO r USING p_key;
  IF r IS NULL THEN RAISE EXCEPTION 'no % %', p_table, p_key; END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.code_id(p_table text, p_code text) RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE r uuid;
BEGIN
  EXECUTE format('SELECT id FROM %I WHERE lower(code) = lower($1) AND (tenant_id = $2 OR tenant_id IS NULL)
                  ORDER BY tenant_id NULLS LAST LIMIT 1', p_table) INTO r USING p_code, pg_temp.tid();
  IF r IS NULL THEN RAISE EXCEPTION 'no % %', p_table, p_code; END IF;
  RETURN r;
END $$;

-- GSTIN with a valid check digit: state code + PAN + entity number + 'Z' + check.
CREATE OR REPLACE FUNCTION pg_temp.gstin(p_state text, p_pan text, p_entity text DEFAULT '1') RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE chars text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; base text := p_state || p_pan || p_entity || 'Z';
        s int := 0; v int; prod int; i int;
BEGIN
  FOR i IN 1..14 LOOP
    v := position(substr(base, i, 1) IN chars) - 1;
    prod := v * CASE WHEN i % 2 = 0 THEN 2 ELSE 1 END;
    s := s + (prod / 36) + (prod % 36);
  END LOOP;
  RETURN base || substr(chars, ((36 - (s % 36)) % 36) + 1, 1);
END $$;

-- Re-date what the last step wrote for a project.
CREATE OR REPLACE FUNCTION pg_temp.stamp(p uuid, at timestamptz, p_actor uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE project_stage_history SET created_at = at WHERE project_id = p AND created_at = now();
  UPDATE project_stage_work SET
    created_at    = CASE WHEN created_at    = now() THEN at ELSE created_at END,
    arrived_at    = CASE WHEN arrived_at    = now() THEN at ELSE arrived_at END,
    started_at    = CASE WHEN started_at    = now() THEN at ELSE started_at END,
    done_at       = CASE WHEN done_at       = now() THEN at ELSE done_at END,
    blocked_since = CASE WHEN blocked_since = now() THEN at ELSE blocked_since END,
    updated_at    = CASE WHEN updated_at    = now() THEN at ELSE updated_at END
   WHERE project_id = p AND now() IN (created_at, arrived_at, started_at, done_at, blocked_since, updated_at);
  UPDATE project_stage_event SET
    occurred_at = CASE WHEN occurred_at = now() THEN at ELSE occurred_at END,
    created_at  = CASE WHEN occurred_at = now() THEN at ELSE occurred_at END
   WHERE project_id = p AND created_at = now();
  UPDATE project_stage_helper h SET added_at = at
    FROM project_stage_work w WHERE w.id = h.work_id AND w.project_id = p AND h.added_at = now();
  UPDATE activity SET created_at = at, actor_id = COALESCE(actor_id, p_actor) WHERE project_id = p AND created_at = now();
  UPDATE task SET
    due_at     = CASE WHEN created_at = now() AND due_at IS NOT NULL AND type IS DISTINCT FROM 'stage_work' THEN at + (due_at - now()) ELSE due_at END,
    created_at = CASE WHEN created_at = now() THEN at ELSE created_at END,
    done_at    = CASE WHEN done_at    = now() THEN at ELSE done_at END,
    updated_at = CASE WHEN updated_at = now() THEN at ELSE updated_at END
   WHERE project_id = p AND now() IN (created_at, done_at, updated_at);
  UPDATE notification SET created_at = at,
         is_read = at < now() - interval '3 days',
         read_at = CASE WHEN at < now() - interval '3 days' THEN at + interval '2 hours' END
   WHERE project_id = p AND created_at = now();
  UPDATE project SET updated_at = at WHERE id = p AND updated_at = now();
END $$;

-- Same for a record that isn't tied to a project (lead, complaint, …).
CREATE OR REPLACE FUNCTION pg_temp.stamp_entity(e uuid, at timestamptz, p_actor uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE activity SET created_at = at, actor_id = COALESCE(actor_id, p_actor) WHERE entity_id = e AND created_at = now();
  UPDATE notification SET created_at = at,
         is_read = at < now() - interval '3 days',
         read_at = CASE WHEN at < now() - interval '3 days' THEN at + interval '2 hours' END
   WHERE entity_id = e AND created_at = now();
  UPDATE task SET
    due_at     = CASE WHEN created_at = now() AND due_at IS NOT NULL THEN at + (due_at - now()) ELSE due_at END,
    created_at = CASE WHEN created_at = now() THEN at ELSE created_at END,
    updated_at = CASE WHEN updated_at = now() THEN at ELSE updated_at END
   WHERE source_entity_id = e AND created_at = now();
END $$;

-- The stage work row for a stage (or one of its sub-stages) of a project.
CREATE OR REPLACE FUNCTION pg_temp.w(p uuid, sk text, subk text DEFAULT NULL) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT w.id FROM project_stage_work w
    JOIN pipeline_stage s ON s.id = w.pipeline_stage_id
    LEFT JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
   WHERE w.project_id = p AND s.stage_key = sk
     AND ((subk IS NULL AND w.pipeline_substage_id IS NULL) OR ss.substage_key = subk)
   ORDER BY w.created_at DESC LIMIT 1
$$;

-- One stage action through the product's own stage function, dated.
CREATE OR REPLACE FUNCTION pg_temp.act(p uuid, sk text, subk text, actor uuid, action text, args jsonb, at timestamptz) RETURNS void LANGUAGE plpgsql AS $$
DECLARE wid uuid := pg_temp.w(p, sk, subk); bs timestamptz; bm int;
BEGIN
  IF wid IS NULL THEN RAISE EXCEPTION 'No stage work %/% on project % (%)', sk, subk, p, action; END IF;
  SELECT blocked_since, blocked_minutes INTO bs, bm FROM project_stage_work WHERE id = wid;
  PERFORM stab12_act(actor, wid, action,
    COALESCE(args, '{}'::jsonb) || jsonb_build_object('occurred_at', at)
      || CASE WHEN action = 'done' THEN '{"checks_ok":"true"}'::jsonb ELSE '{}'::jsonb END, NULL);
  IF action = 'unblock' AND bs IS NOT NULL THEN
    UPDATE project_stage_work SET blocked_minutes = COALESCE(bm, 0) + GREATEST(0, (extract(epoch FROM at - bs) / 60)::int) WHERE id = wid;
  END IF;
  PERFORM pg_temp.stamp(p, at, actor);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.note(p uuid, sk text, subk text, actor uuid, txt text, at timestamptz) RETURNS void LANGUAGE sql AS
$$ SELECT pg_temp.act(p, sk, subk, actor, 'note', jsonb_build_object('note', txt), at) $$;

-- Take a stage (or sub-stage) off the department pool if nobody has it yet.
CREATE OR REPLACE FUNCTION pg_temp.take(p uuid, sk text, subk text, actor uuid, at timestamptz) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT responsible_id IS NULL AND department IS NOT NULL FROM project_stage_work WHERE id = pg_temp.w(p, sk, subk)) THEN
    PERFORM pg_temp.act(p, sk, subk, actor, 'claim', '{}', at);
  END IF;
END $$;

-- Who works a sub-stage: whoever has it, else its department, else the stage's person.
CREATE OR REPLACE FUNCTION pg_temp.sub_person(wid uuid, fallback uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(w.responsible_id, CASE WHEN w.department IS NOT NULL THEN pg_temp.dept_user(w.department) END, fallback)
    FROM project_stage_work w WHERE w.id = wid
$$;

-- Work a whole stage from t0 to t1: take it, start, each sub-stage in turn, a note, Done.
CREATE OR REPLACE FUNCTION pg_temp.complete(p uuid, sk text, actor uuid, t0 timestamptz, t1 timestamptz, txt text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; n int; i int := 0; step interval; who uuid; stage_id uuid;
BEGIN
  SELECT pipeline_stage_id INTO stage_id FROM project_stage_work WHERE id = pg_temp.w(p, sk);
  PERFORM pg_temp.take(p, sk, NULL, actor, t0);
  PERFORM pg_temp.act(p, sk, NULL, actor, 'start', '{}', t0 + interval '10 minutes');
  SELECT count(*) INTO n FROM project_stage_work WHERE project_id = p AND pipeline_stage_id = stage_id AND pipeline_substage_id IS NOT NULL;
  step := (t1 - t0) / (n + 1);
  FOR r IN SELECT ss.substage_key, w.id FROM project_stage_work w JOIN pipeline_substage ss ON ss.id = w.pipeline_substage_id
            WHERE w.project_id = p AND w.pipeline_stage_id = stage_id ORDER BY ss.order_index LOOP
    i := i + 1;
    who := CASE WHEN (SELECT department FROM project_stage_work WHERE id = r.id)
                     = (SELECT department FROM user_profile WHERE id = actor)
                THEN actor ELSE pg_temp.sub_person(r.id, actor) END;
    PERFORM pg_temp.take(p, sk, r.substage_key, who, t0 + step * (i - 1) + interval '20 minutes');
    PERFORM pg_temp.act(p, sk, r.substage_key, who, 'start', '{}', t0 + step * (i - 1) + interval '40 minutes');
    PERFORM pg_temp.act(p, sk, r.substage_key, who, 'done', '{}', t0 + step * i);
  END LOOP;
  IF txt IS NOT NULL THEN PERFORM pg_temp.note(p, sk, NULL, actor, txt, t0 + (t1 - t0) * 0.6); END IF;
  PERFORM pg_temp.act(p, sk, NULL, actor, 'done', '{}', t1);
END $$;

-- Move a project to another stage, as the app's "Advance stage" does.
CREATE OR REPLACE FUNCTION pg_temp.move(p uuid, sk text, actor uuid, at timestamptz, remark text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE from_id uuid; to_id uuid; seg text;
BEGIN
  SELECT current_stage_id, segment INTO from_id, seg FROM project WHERE id = p;
  to_id := pg_temp.stage(seg, sk);
  IF to_id IS NULL THEN RAISE EXCEPTION 'No stage % in %', sk, seg; END IF;
  UPDATE project SET current_stage_id = to_id, updated_by = actor, updated_at = now() WHERE id = p;
  INSERT INTO project_stage_history (tenant_id, project_id, from_stage_id, to_stage_id, actor_id, remark)
  VALUES (pg_temp.tid(), p, from_id, to_id, actor, remark);
  PERFORM pg_temp.stamp(p, at, actor);
END $$;

-- A file on a project (document or photo), optionally on a stage.
CREATE OR REPLACE FUNCTION pg_temp.file(p uuid, p_kind text, p_type_key text, p_title text, p_file text, p_mime text,
                                        p_by uuid, at timestamptz, p_stage text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE a uuid; st uuid;
BEGIN
  IF p_stage IS NOT NULL THEN SELECT pipeline_stage_id INTO st FROM project_stage_work WHERE id = pg_temp.w(p, p_stage); END IF;
  INSERT INTO attachment (tenant_id, entity_type, entity_id, kind, storage_path, mime_type, size_bytes, title, metadata, created_at, created_by)
  VALUES (pg_temp.tid(), 'project', p, p_kind, pg_temp.tid() || '/attachment/project/demo/' || p_file, p_mime, 48000, p_title,
          jsonb_strip_nulls(jsonb_build_object('type_key', p_type_key, 'stage_id', st, 'work_id', CASE WHEN p_stage IS NOT NULL THEN pg_temp.w(p, p_stage) END)),
          at, p_by)
  RETURNING id INTO a;
  PERFORM pg_temp.stamp(p, at, p_by);
  RETURN a;
END $$;

-- Who would normally work a stage: whoever has it; for a department stage the
-- project owner if they're in that department, else the department's first person.
CREATE OR REPLACE FUNCTION pg_temp.who(p uuid, sk text) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(w.responsible_id,
           CASE WHEN w.department IS NULL THEN pr.owner_id
                WHEN (SELECT department FROM user_profile WHERE id = pr.owner_id) = w.department THEN pr.owner_id
                ELSE pg_temp.dept_user(w.department) END)
    FROM project_stage_work w JOIN project pr ON pr.id = w.project_id
   WHERE w.id = pg_temp.w(p, sk)
$$;

-- Walk a project through stages. plan = [{"s":stage,"from":days_ago,"to":days_ago,"by":email?,"note":text?}, …].
-- Each stage is worked from `from` (10:15) to `to` (17:00) and the project moved
-- to the next one at 17:30. After the last, moves to then_stage if given.
CREATE OR REPLACE FUNCTION pg_temp.walk(p uuid, plan jsonb, then_stage text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n int := jsonb_array_length(plan); i int; e jsonb; actor uuid; t0 timestamptz; t1 timestamptz; arrived timestamptz; nxt text;
BEGIN
  FOR i IN 0 .. n - 1 LOOP
    e := plan -> i;
    actor := COALESCE(pg_temp.u(e->>'by'), pg_temp.who(p, e->>'s'));
    SELECT arrived_at INTO arrived FROM project_stage_work WHERE id = pg_temp.w(p, e->>'s');
    t0 := GREATEST(pg_temp.t((e->>'from')::int, '10:15'), arrived + interval '15 minutes');
    t1 := GREATEST(pg_temp.t((e->>'to')::int, '17:00'), t0 + interval '3 hours');
    PERFORM pg_temp.complete(p, e->>'s', actor, t0, t1, e->>'note');
    nxt := CASE WHEN i < n - 1 THEN plan -> (i + 1) ->> 's' ELSE then_stage END;
    IF nxt IS NOT NULL THEN PERFORM pg_temp.move(p, nxt, actor, t1 + interval '30 minutes'); END IF;
  END LOOP;
END $$;

-- A quote (draft) on a project or a lead. lines = [[sku, qty, unit_price], …].
CREATE OR REPLACE FUNCTION pg_temp.quote(p uuid, l uuid, lines jsonb, by uuid, at timestamptz, notes text DEFAULT NULL, to_contact uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE q uuid; x jsonb; i int := 0; sub numeric := 0; pr record;
BEGIN
  INSERT INTO quotation (tenant_id, project_id, lead_id, status, valid_until, notes, subtotal, discount_pct, total, created_at, created_by, updated_at, updated_by, sent_to_contact_id)
  VALUES (pg_temp.tid(), p, l, 'draft', (at AT TIME ZONE 'Asia/Kolkata')::date + 30, notes, 0, 0, 0, at, by, at, by, to_contact)
  RETURNING id INTO q;
  FOR x IN SELECT * FROM jsonb_array_elements(lines) LOOP
    i := i + 1;
    SELECT * INTO pr FROM product WHERE tenant_id = pg_temp.tid() AND sku_code = x->>0;
    IF pr.id IS NULL THEN RAISE EXCEPTION 'No product %', x->>0; END IF;
    INSERT INTO quotation_line (tenant_id, quotation_id, product_id, product_name, sku_code, unit, quantity, unit_price, discount_pct, line_total, sort_order)
    VALUES (pg_temp.tid(), q, pr.id, pr.name, pr.sku_code, pr.unit, (x->>1)::numeric, (x->>2)::numeric, 0, (x->>1)::numeric * (x->>2)::numeric, i);
    sub := sub + (x->>1)::numeric * (x->>2)::numeric;
  END LOOP;
  UPDATE quotation SET subtotal = sub, total = sub WHERE id = q;
  IF p IS NOT NULL THEN PERFORM pg_temp.stamp(p, at, by); END IF;
  PERFORM pg_temp.stamp_entity(q, at, by);
  RETURN q;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.quote_to(q uuid, st text, at timestamptz, by uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p uuid;
BEGIN
  UPDATE quotation SET status = st, updated_at = at, updated_by = by,
         sent_at = CASE WHEN st = 'sent' THEN at ELSE sent_at END,
         accepted_at = CASE WHEN st = 'accepted' THEN at ELSE accepted_at END
   WHERE id = q RETURNING project_id INTO p;
  IF p IS NOT NULL THEN PERFORM pg_temp.stamp(p, at, by); END IF;
  PERFORM pg_temp.stamp_entity(q, at, by);
  -- Alerts about the quote (e.g. "Quote won") may point at the project or nothing.
  UPDATE notification SET created_at = at WHERE tenant_id = pg_temp.tid() AND created_at = now();
END $$;

-- A login + profile in the demo company (skipped if the email exists). Password: Sheetalam@2026.
CREATE OR REPLACE FUNCTION pg_temp.mkuser(p_email text, p_name text, p_role text, p_dept text, p_title text, p_phone text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := pg_temp.u(p_email);
BEGIN
  IF v IS NULL THEN
    v := gen_random_uuid();
    INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current,
      phone_change, phone_change_token, reauthentication_token, is_sso_user, is_anonymous)
    VALUES ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', lower(p_email),
      extensions.crypt('Sheetalam@2026', extensions.gen_salt('bf')), now() - interval '240 days',
      '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', p_name),
      now() - interval '240 days', now(), '', '', '', '', '', '', '', '', false, false);
    INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    VALUES (v::text, v, jsonb_build_object('sub', v::text, 'email', lower(p_email), 'email_verified', true),
            'email', now(), now() - interval '240 days', now());
  END IF;
  INSERT INTO user_profile (id, tenant_id, role, full_name, phone, department, job_title, is_active, whatsapp_alerts, created_at)
  VALUES (v, pg_temp.tid(), p_role, p_name, p_phone, p_dept, p_title, true, true, now() - interval '240 days')
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, role = EXCLUDED.role,
    department = EXCLUDED.department, job_title = EXCLUDED.job_title;
  RETURN v;
END $$;
