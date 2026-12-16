-- Capability: Platform (demo data) — ARCH-008
-- Company details, catalogue, customers, consultants, vendors, transporter.
-- All names are invented.

UPDATE tenant SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{company}',
  COALESCE(settings->'company', '{}'::jsonb) || jsonb_build_object(
    'name', 'Sheetalam Climate Systems Pvt Ltd',
    'gstin', pg_temp.gstin('24', 'AAQCS4417K'),
    'pan', 'AAQCS4417K',
    'address', '402, Shreeji Arcade, Ring Road, Majura Gate',
    'city', 'Surat', 'state', 'Gujarat', 'state_code', '24', 'pincode', '395002',
    'phone', '+91 261 245 7700', 'email', 'projects@sheetalam.demo',
    'quote_terms', E'Prices are ex-works Surat; freight to site included within Gujarat.\nGST extra as applicable.\nPayment: 20% advance with order, 70% against supply on pro-rata basis, 10% after testing & commissioning.\nCivil work, electrical power up to our panel, and false-ceiling cutting by the client.\nDelivery: chillers 10–12 weeks from approved drawings; other material 4–6 weeks.\nOffer valid for 30 days.'))
WHERE id = pg_temp.tid();

UPDATE warehouse SET name = 'Main store — Sachin GIDC', city = 'Surat', state = 'Gujarat',
       address = 'Plot 118, Sachin GIDC, Surat'
 WHERE tenant_id = pg_temp.tid();

-- ── Catalogue ──────────────────────────────────────────────────────────
INSERT INTO product (tenant_id, sku_code, name, category, unit, base_price, mrp, hsn_code, is_stocked, description, default_tax_rate_id, created_at)
SELECT pg_temp.tid(), x.sku, x.name, x.cat, x.unit, x.price, round(x.price * 1.12), x.hsn, x.stocked, x.descr,
       (SELECT id FROM tax_rate WHERE tenant_id = pg_temp.tid() AND code = 'GST_18'), now() - interval '230 days'
  FROM (VALUES
    ('CH-WS-300',  'Water-cooled screw chiller 300 TR',      'Chillers',       'nos', 6200000, '8418', true,  'R-134a, twin screw, IKW/TR 0.56 at AHRI'),
    ('CH-AC-125',  'Air-cooled scroll chiller 125 TR',       'Chillers',       'nos', 3400000, '8418', true,  'R-410A, 4 scroll compressors'),
    ('AHU-15K',    'Air handling unit 15,000 CFM',           'AHUs & FCUs',    'nos',  480000, '8415', true,  'Double skin, 6-row coil, EC fan'),
    ('AHU-CR-8K',  'Cleanroom AHU 8,000 CFM (HEPA)',         'AHUs & FCUs',    'nos',  720000, '8415', true,  'With pre, fine and HEPA filtration'),
    ('FCU-800',    'Fan coil unit 800 CFM',                  'AHUs & FCUs',    'nos',   38000, '8415', true,  'Ceiling-concealed, 3-speed'),
    ('CT-350',     'Cooling tower 350 TR (FRP)',             'Cooling towers', 'nos',  950000, '8419', true,  'Induced draft, counter-flow'),
    ('PMP-CHW40',  'Chilled water pump set 40 HP',           'Pumps',          'nos',  320000, '8413', true,  'End-suction, with motor and base frame'),
    ('DCT-GI',     'GI ducting (fabricated)',                'Ducting',        'sqm',    1450, '7308', true,  '24/22/20 gauge as per SMACNA'),
    ('PIPE-150',   'MS chilled-water pipe 150 mm',           'Piping',         'mtr',    2800, '7306', true,  'C-class, with fittings and supports'),
    ('PIPE-100',   'MS chilled-water pipe 100 mm',           'Piping',         'mtr',    1900, '7306', true,  'C-class, with fittings and supports'),
    ('INS-NIT19',  'Nitrile rubber insulation 19 mm',        'Insulation',     'sqm',     950, '4016', true,  'Class O, with aluminium cladding where exposed'),
    ('BMS-PKG',    'BMS integration package',                'Controls',       'lot', 1400000, '8537', true,  'DDC controllers, sensors, head-end software'),
    ('VRF-ODU-20', 'VRF outdoor unit 20 HP',                 'VRF & split',    'nos',  620000, '8415', true,  'Inverter heat-pump'),
    ('VRF-CS-2',   'VRF cassette indoor unit 2 TR',          'VRF & split',    'nos',   72000, '8415', true,  '4-way cassette'),
    ('SPL-15',     'Split AC 1.5 TR inverter',               'VRF & split',    'nos',   46000, '8415', true,  '5-star, copper coil'),
    ('CAS-2',      'Cassette AC 2 TR',                       'VRF & split',    'nos',   78000, '8415', true,  'Inverter, with grille'),
    ('SVC-ITC',    'Installation, testing & commissioning',  'Services',       'lot',       0, '995461', false, 'Labour, tools, testing and commissioning'),
    ('SVC-TAB',    'Testing, adjusting & balancing (TAB)',   'Services',       'lot',  350000, '998346', false, 'Air and water balancing with report'),
    ('SVC-AMC',    'Comprehensive AMC (per year)',           'Services',       'lot',       0, '998719', false, 'Quarterly preventive visits and breakdown calls')
  ) AS x(sku, name, cat, unit, price, hsn, stocked, descr);

-- ── Customers, consultants and their people ────────────────────────────
CREATE TEMP TABLE demo_firm (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.firm(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_firm WHERE demo_firm.k = $1 $$;

WITH ins AS (
  INSERT INTO firm (tenant_id, name, type, city, state, gstin, phone, email, notes, created_at, created_by)
  SELECT pg_temp.tid(), x.name, x.type, x.city, x.state, CASE WHEN x.pan IS NOT NULL THEN pg_temp.gstin(x.sc, x.pan) END,
         x.phone, x.email, x.notes, now() - (x.age || ' days')::interval, pg_temp.u('sales@sheetalam.demo')
    FROM (VALUES
      ('vatsalya', 'Vatsalya Multispeciality Hospital', 'customer',   'Surat',      'Gujarat',     '24', 'AABTV2210C', '+91 261 270 1100', 'projects@vatsalyahospital.demo', '240-bed hospital, new block. Central plant with OT and ICU zones.', 215),
      ('prism',    'Prism MEP Consultants',             'consultant', 'Surat',      'Gujarat',     '24', 'AAKFP8812M', '+91 98240 66112', 'hvac@prismmep.demo',             'HVAC consultant on Vatsalya and Riverfront Square.', 400),
      ('riverfront','Riverfront Square Developers LLP', 'developer',  'Nashik',     'Maharashtra', '27', 'AAPFR3306Q', '+91 253 245 9090', 'mep@riverfrontsquare.demo',      'Mall, 3 levels of retail + food court.', 95),
      ('orbit',    'Orbit Infraspace LLP',              'developer',  'Ahmedabad',  'Gujarat',     '24', 'AAKFO7710H', '+91 79 4890 2200', 'tower.b@orbitinfra.demo',        'Orbit Corporate Park, Tower B (G+12 offices).', 300),
      ('aaroha',   'Aaroha Life Sciences Pvt Ltd',      'customer',   'Ankleshwar', 'Gujarat',     '24', 'AAMCA5521N', '+91 2646 221 400', 'engg@aarohalife.demo',           'Formulation plant: cleanroom AHUs and process cooling.', 380),
      ('saffron',  'Saffron Hospitality Pvt Ltd',       'customer',   'Surat',      'Gujarat',     '24', 'AAICS9024P', '+91 261 299 5500', 'gm@hotelsaffron.demo',           'Hotel Saffron Grand — 120 rooms, banquet and restaurant.', 40),
      ('sunrise',  'Sunrise International School',      'customer',   'Surat',      'Gujarat',     '24', NULL,         '+91 261 277 3344', 'admin@sunriseschool.demo',       'New auditorium block.', 25),
      ('smile',    'Smile Care Dental Clinic',          'customer',   'Surat',      'Gujarat',     '24', NULL,         '+91 98251 77310', NULL,                             'Clinic on Ghod Dod Road, ground + first floor.', 14)
    ) AS x(k, name, type, city, state, sc, pan, phone, email, notes, age)
  RETURNING id, name
)
INSERT INTO demo_firm (k, id)
SELECT CASE name WHEN 'Vatsalya Multispeciality Hospital' THEN 'vatsalya' WHEN 'Prism MEP Consultants' THEN 'prism'
                 WHEN 'Riverfront Square Developers LLP' THEN 'riverfront' WHEN 'Orbit Infraspace LLP' THEN 'orbit'
                 WHEN 'Aaroha Life Sciences Pvt Ltd' THEN 'aaroha' WHEN 'Saffron Hospitality Pvt Ltd' THEN 'saffron'
                 WHEN 'Sunrise International School' THEN 'sunrise' ELSE 'smile' END, id FROM ins;

CREATE TEMP TABLE demo_contact (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
CREATE OR REPLACE FUNCTION pg_temp.contact(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM demo_contact WHERE demo_contact.k = $1 $$;
DO $$
DECLARE r record; v uuid;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('vatsalya_dr',  'vatsalya',   'Dr. Hemant Vyas',      'Director — Projects',      '+91 98250 11021'),
      ('vatsalya_eng', 'vatsalya',   'Kiran Bhatt',          'Maintenance head',          '+91 98250 11022'),
      ('prism_lead',   'prism',      'Ar. Neeraj Kothari',   'Principal, HVAC',           '+91 98240 66113'),
      ('riverfront',   'riverfront', 'Mahesh Kulkarni',      'Project manager (MEP)',     '+91 98220 31440'),
      ('orbit',        'orbit',      'Jignesh Parikh',       'Head — Projects',           '+91 98980 22410'),
      ('orbit_acc',    'orbit',      'Farida Lokhandwala',   'Accounts',                  '+91 98980 22411'),
      ('aaroha',       'aaroha',     'Suresh Nair',          'Engineering manager',       '+91 99099 45120'),
      ('saffron',      'saffron',    'Vikram Rathod',        'General manager',           '+91 99250 88020'),
      ('sunrise',      'sunrise',    'Mrs. Anita Desai',     'Administrator',             '+91 98795 61200'),
      ('smile',        'smile',      'Dr. Mehul Shah',       'Owner',                     '+91 98251 77310')
    ) AS x(k, f, name, title, phone) LOOP
    INSERT INTO contact (tenant_id, firm_id, full_name, role_title, phone, city, created_at, created_by)
    SELECT pg_temp.tid(), pg_temp.firm(r.f), r.name, r.title, r.phone, f.city, f.created_at, f.created_by
      FROM firm f WHERE f.id = pg_temp.firm(r.f)
    RETURNING id INTO v;
    INSERT INTO demo_contact VALUES (r.k, v);
  END LOOP;
END $$;

-- ── Vendors ────────────────────────────────────────────────────────────
INSERT INTO vendor (tenant_id, code, name, vendor_type, gstin, pan, gst_state_code, contact_name, phone, email, address,
                    msme_status, payment_terms_days, bank_name, bank_ifsc, bank_account_no, created_at, created_by)
SELECT pg_temp.tid(), x.code, x.name, x.vt, pg_temp.gstin(x.sc, x.pan), x.pan, x.sc, x.cn, x.ph, x.em, x.addr,
       x.msme, x.days, x.bank, x.ifsc, x.acno, now() - interval '300 days', pg_temp.u('purchase@sheetalam.demo')
  FROM (VALUES
    ('V-POLAR',  'Polar Chillers India Pvt Ltd',     'supplier',   '27', 'AAGCP6620B', 'Sameer Joshi',   '+91 20 6710 4400', 'orders@polarchillers.demo', 'Chakan MIDC, Pune',      'not_msme', 45, 'HDFC Bank', 'HDFC0000146', '50200011223344'),
    ('V-DUCT',   'Shree Duct Fab Industries',        'contractor', '24', 'ABAFS3318D', 'Hitesh Panchal', '+91 98252 41800', 'shreeductfab@demo.in',     'Pandesara GIDC, Surat',  'small',    30, 'Bank of Baroda', 'BARB0PANDES', '31180200001542'),
    ('V-PIPES',  'Mahalaxmi Pipes & Valves',         'supplier',   '24', 'AAJFM7740E', 'Rakesh Agarwal', '+91 98250 33911', 'sales@mahalaxmipipes.demo','Udhna, Surat',           'micro',    30, 'ICICI Bank', 'ICIC0001120', '112005004411'),
    ('V-INSUL',  'Coolseal Insulation Traders',      'supplier',   '24', 'AAPFC2290K', 'Naresh Shah',    '+91 99099 10440', 'coolseal@demo.in',         'Ring Road, Surat',       'small',    30, 'Axis Bank', 'UTIB0000081', '917020045566771'),
    ('V-APEX',   'Apex Building Controls',           'service',    '24', 'AAKCA9105L', 'Darshan Mehta',  '+91 79 4006 8811', 'apexbms@demo.in',          'SG Highway, Ahmedabad',  'not_msme', 30, 'Kotak Mahindra Bank', 'KKBK0002561', '8411992200')
  ) AS x(code, name, vt, sc, pan, cn, ph, em, addr, msme, days, bank, ifsc, acno);

INSERT INTO transporter (tenant_id, name, contact_name, phone, vehicle_count, notes, created_at)
VALUES (pg_temp.tid(), 'Gujarat Heavy Haulage', 'Salim Pathan', '+91 98250 90011', 14, 'Low-bed trailers and 25 T cranes for chillers', now() - interval '300 days'),
       (pg_temp.tid(), 'Surat Roadlines',       'Bharat Solanki', '+91 98980 44120', 30, 'Tempo and 407 for small loads', now() - interval '300 days');
