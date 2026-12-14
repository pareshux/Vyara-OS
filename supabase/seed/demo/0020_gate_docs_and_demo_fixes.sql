-- Demo / seed data moved out of supabase/migrations/0020_gate_docs_and_demo_fixes.sql (STAB-08, F-02).
-- Needs the Vyara Tiles (a1111111-…) and/or Raj Avinsys demo companies to exist.
-- Applied by scripts/seed-demo.sh; never by migrations.

-- ─── 2. Bump Rajhans Mall back to Tracking ──────────────────────────────────
-- Live state had it on Paving (likely advanced manually during dev).
-- For the demo story we want it on Tracking with no orders.

UPDATE project
SET current_stage_id = 'c0000000-0000-0000-0000-000000000002'::uuid,  -- Tracking
    updated_at = now()
WHERE id = 'abcdef00-0000-0000-0000-000000000003'::uuid
  AND current_stage_id <> 'c0000000-0000-0000-0000-000000000002'::uuid;

-- Record the back-flow honestly in stage history so the timeline reads correctly.
INSERT INTO project_stage_history (tenant_id, project_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
SELECT
  'a1111111-1111-1111-1111-111111111111'::uuid,
  'abcdef00-0000-0000-0000-000000000003'::uuid,
  -- Whatever the previous stage was (will resolve at insert-time via a subquery in real usage; here we just put NULL for the demo bump)
  NULL,
  'c0000000-0000-0000-0000-000000000002'::uuid,
  'd44a8213-2227-4c12-8f9b-2f376ef34db0'::uuid,
  'Demo reset: returned to Tracking for the headline demo story.',
  now() - interval '2 days'
WHERE NOT EXISTS (
  SELECT 1 FROM project_stage_history
  WHERE project_id = 'abcdef00-0000-0000-0000-000000000003'::uuid
    AND remark = 'Demo reset: returned to Tracking for the headline demo story.'
);


-- ─── 3. Backdate Surat SC's Closeout entry so SLA is exceeded ───────────────
-- The Closeout stage has sla_days = 30. The latest stage transition
-- for Surat SC was 'tracking → paving_stage' (then in-place renamed
-- to → closeout via migration 0018). We add a new history row to
-- model the transition INTO the renamed stage, dated 45d ago.

INSERT INTO project_stage_history (tenant_id, project_id, from_stage_id, to_stage_id, actor_id, remark, created_at)
SELECT
  'a1111111-1111-1111-1111-111111111111'::uuid,
  'abcdef00-0000-0000-0000-000000000002'::uuid,
  'c0000000-0000-0000-0000-000000000003'::uuid,  -- Paving
  'c0000000-0000-0000-0000-000000000004'::uuid,  -- Closeout (the row originally seeded as Quoting, renamed in 0018)
  '98bcb345-ff63-4bc0-9587-e53bad54f367'::uuid,
  'Closeout — final bill issued, awaiting acceptance + retention release.',
  now() - interval '45 days'
WHERE NOT EXISTS (
  SELECT 1 FROM project_stage_history
  WHERE project_id = 'abcdef00-0000-0000-0000-000000000002'::uuid
    AND remark = 'Closeout — final bill issued, awaiting acceptance + retention release.'
);
