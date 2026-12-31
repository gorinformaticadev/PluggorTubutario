# PlugorAi: normalized persistence rollout (not yet ready for deployment)

Checkpoint (2026-12-31): both Prisma schemas include normalized agents, scoped conversations/memories, and usage counters; both schemas validate and clients generate. All 19 SQLite migrations were deployed to a disposable database and checked for eight PlugorAi tables, foreign keys, and quota indexes. A separate disposable SQLite database with synthetic legacy records passed backfill dry-run, apply, and repeat apply with zero rejected rows; revoked grants, disabled document ACLs, credential hash, and unrelated `Setting` preservation were verified. No application database was changed; normalized storage remains opt-in. PostgreSQL validation for the newest migrations must complete in CI before enabling normalized storage.

1. Back up the isolated database and verify the backup can be restored.
2. Validate both Prisma schemas with the normalized agent, grant, credential, document-ACL, quota, conversation, message, and agent-memory models (already done for this branch; repeat after schema changes).
3. Generate Prisma clients for SQLite and PostgreSQL and verify schema drift is absent (already generated for this branch; repeat after schema changes).
4. Apply the corresponding migration to a disposable PostgreSQL database and verify schema drift, indexes, FKs, and types.
5. Run `node scripts/backfill-plugorai.mjs` (dry-run, read-only) against an isolated migrated database and inspect counts/rejections.
6. Only in an isolated test database, run `node scripts/backfill-plugorai.mjs --apply` and verify row counts, ACLs, credential hashes, disabled grants, and repeatability.
7. Run normalized repository, conversation, quota, isolation, and security tests in both database providers.
8. Keep `PLUGORAI_STORAGE_MODE=setting` until review and explicit rollout approval. No production rollout is authorized by this document.

The backfill is additive and does not delete Setting records. Its conflict handling is insert-only, so existing normalized records are not overwritten. Do not run `--apply` against an application or production database.
