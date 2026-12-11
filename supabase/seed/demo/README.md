# Demo seed data

Company-specific demo data (Vyara Tiles, Raj Avinsys) that used to live inside
migrations. Moved here in STAB-08 (review finding F-02) because it made every
fresh database build fail: the inserts assumed those companies already existed.

- Migrations now build a clean, empty database (schema + system masters only).
- `scripts/seed-demo.sh <database-url>` applies these files in order, after the
  demo companies have been created (onboarding CLI). Each file runs in its own
  transaction; a file whose company is missing is reported and skipped.
- Production already ran the original migrations, so nothing changes there.
