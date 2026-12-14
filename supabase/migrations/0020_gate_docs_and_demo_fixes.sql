-- ============================================================
-- 0020_gate_docs_and_demo_fixes.sql
--
-- Pre-commit cleanup after the Scannable Project Tracking wiring:
--
-- 1. Re-point the two field-based gates to DOCUMENT gates so they
--    flip when a document is uploaded, not when a column is set.
--    Acceptance certificate + retention release letter become the
--    two hard Closeout gates; the soft installation-field gate on
--    Paving is dropped (subsumed by the acceptance certificate).
--
-- 2. Move Rajhans Mall back to Tracking so the demo story
--    (one in Tracking, one mid-Paving, one in Closeout) holds.
--    Greenvista stays on Paving; Surat SC stays on Closeout.
--
-- 3. Backdate Surat SC's transition into Closeout so the Closeout
--    SLA (30d) is exceeded — that's what flips its header to
--    "blocked" (gate unsatisfied + stage stalled past SLA).
-- ============================================================


-- ─── 1. Re-point the two field-based gates to document gates ────────────────

-- Drop the soft Paving `installation_completed_at` gate. The new
-- Closeout acceptance_certificate gate covers the same meaning.
DELETE FROM gate_requirement
WHERE id = uuid_in(md5('gate_paving_installation_done')::cstring);

-- Closeout's existing acceptance_certificate doc gate — relabel.
UPDATE gate_requirement
SET required_document_type = 'acceptance_certificate',
    label = 'Acceptance certificate uploaded'
WHERE id = uuid_in(md5('gate_closeout_acceptance')::cstring);

-- Closeout's existing retention_released field gate — convert to a
-- document gate. The column must flip from field → doc atomically.
UPDATE gate_requirement
SET required_field_name = NULL,
    required_document_type = 'retention_release_letter',
    label = 'Retention release letter uploaded'
WHERE id = uuid_in(md5('gate_closeout_retention_released')::cstring);

-- STAB-08 (F-02): the company-specific demo / seed data that was here moved to
-- supabase/seed/demo/0020_gate_docs_and_demo_fixes.sql. It inserted rows for the Vyara Tiles / Raj Avinsys demo
-- companies, which made this migration fail on any fresh database. Databases
-- that already ran this migration are unaffected. Load demo data with
-- scripts/seed-demo.sh after those companies exist.
