# PlugorAi: normalized persistence rollout (not yet ready for deployment)

Current checkpoint (2026-12-31): both Prisma schemas include the normalized models and validate; both clients were generated. The SQLite migration was exercised only against an in-memory fixture. No persistent database migration or backfill has been run, and normalized storage remains opt-in.

1. Back up the isolated database and verify the backup can be restored.
2. Validate both Prisma schemas with the four new tables (already done for this branch; repeat after schema changes).
3. Generate Prisma clients for SQLite and PostgreSQL and verify schema drift is absent (already generated for this branch; repeat after schema changes).
4. Apply the corresponding migration to a disposable database first.
5. Run `node scripts/backfill-plugorai.mjs` (dry-run, read-only) and inspect counts/rejections.
6. Only in a test database, run `node scripts/backfill-plugorai.mjs --apply` and verify row counts, ACLs, credential hashes and revoked grants.
7. Adapt repositories to read normalized tables, with explicit compatibility plan for Setting.
8. Run isolation/security tests and only then plan production rollout.

The backfill is additive and does not delete Setting records. Its conflict handling is insert-only, so existing normalized records are not overwritten. Do not run `--apply` before schemas and migrations are validated. No production deployment is authorized by this document.
