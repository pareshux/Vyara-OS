-- Capability: Platform (demo data) — ARCH-008
-- A few tasks people set for themselves or each other, open and done.

INSERT INTO task (tenant_id, project_id, type, title, description, due_at, priority, is_done, done_at, assignee_id, created_by_id,
                  source_entity_type, source_entity_id, created_at, updated_at)
SELECT pg_temp.tid(), x.p, 'manual', x.title, x.descr, x.due, x.prio, x.done, CASE WHEN x.done THEN x.due - interval '2 hours' END,
       pg_temp.u(x.who), pg_temp.u(x.by), x.src_type, x.src_id, x.created, COALESCE(CASE WHEN x.done THEN x.due - interval '2 hours' END, x.created)
  FROM (VALUES
    (pg_temp.proj('p3'), 'Call Farida at Orbit — ₹1 Cr promised', 'Promise to pay on RA bill 2. Call a day before and confirm the UTR.',
       pg_temp.t(-2, '11:00'), 'high', false, 'accounts@sheetalam.demo', 'owner@sheetalam.demo', 'project', pg_temp.proj('p3'), pg_temp.t(4, '17:00')),
    (pg_temp.proj('p2'), 'Get Prism MEP comments on Riverfront Rev-B', 'Duct fabrication can''t start without them. Meet Ar. Kothari in person if not by Friday.',
       pg_temp.t(1, '18:00'), 'urgent', false, 'pm@sheetalam.demo', 'owner@sheetalam.demo', 'project', pg_temp.proj('p2'), pg_temp.t(6, '18:00')),
    (pg_temp.proj('p1'), 'Panel room handover — Vatsalya', 'Confirm with Kiran Bhatt that the LT panel room is ready so cabling can restart.',
       pg_temp.t(-1, '12:00'), 'high', false, 'site@sheetalam.demo', 'pm@sheetalam.demo', 'project', pg_temp.proj('p1'), pg_temp.t(5, '16:10')),
    (pg_temp.proj('p5'), 'Hotel Saffron — send two hotel references', NULL,
       pg_temp.t(3, '18:00'), 'medium', true, 'amit@sheetalam.demo', 'amit@sheetalam.demo', 'project', pg_temp.proj('p5'), pg_temp.t(3, '17:15')),
    (pg_temp.proj('p4'), 'Offer comprehensive AMC to Aaroha', 'DLP ends in 10 months; offer the AMC at the 2nd PM visit.',
       pg_temp.t(-60, '11:00'), 'low', false, 'sales@sheetalam.demo', 'owner@sheetalam.demo', 'project', pg_temp.proj('p4'), pg_temp.t(55, '10:00')),
    (pg_temp.proj('p1'), 'Book 25 T crane for AHU lifting — floors 5–7', NULL,
       pg_temp.t(-4, '10:00'), 'medium', false, 'purchase@sheetalam.demo', 'site@sheetalam.demo', 'project', pg_temp.proj('p1'), pg_temp.t(2, '12:30'))
  ) AS x(p, title, descr, due, prio, done, who, by, src_type, src_id, created);

UPDATE activity a SET created_at = CASE WHEN a.type = 'task_done' THEN COALESCE(t.done_at, t.created_at) ELSE t.created_at END
  FROM task t
 WHERE a.tenant_id = pg_temp.tid() AND a.entity_id = t.id AND a.created_at = now();
