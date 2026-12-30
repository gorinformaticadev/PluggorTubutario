-- Triggers de integridade (PostgreSQL) — Etapa 09

CREATE OR REPLACE FUNCTION memory_version_integrity() RETURNS trigger AS $$
BEGIN
  IF (CASE WHEN NEW."userMemoryId" IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN NEW."organizationMemoryId" IS NOT NULL THEN 1 ELSE 0 END) <> 1 THEN
    RAISE EXCEPTION 'MemoryVersion requires exactly one of userMemoryId/organizationMemoryId';
  END IF;
  IF NEW."memoryId" <> COALESCE(NEW."userMemoryId", NEW."organizationMemoryId") THEN
    RAISE EXCEPTION 'MemoryVersion.memoryId must equal COALESCE(userMemoryId, organizationMemoryId)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER memory_version_integrity_insert
BEFORE INSERT ON "MemoryVersion"
FOR EACH ROW EXECUTE FUNCTION memory_version_integrity();

CREATE TRIGGER memory_version_integrity_update
BEFORE UPDATE ON "MemoryVersion"
FOR EACH ROW EXECUTE FUNCTION memory_version_integrity();

CREATE OR REPLACE FUNCTION memory_source_integrity() RETURNS trigger AS $$
BEGIN
  IF (CASE WHEN NEW."userMemoryId" IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN NEW."organizationMemoryId" IS NOT NULL THEN 1 ELSE 0 END) <> 1 THEN
    RAISE EXCEPTION 'MemorySource requires exactly one of userMemoryId/organizationMemoryId';
  END IF;
  IF NEW."memoryId" <> COALESCE(NEW."userMemoryId", NEW."organizationMemoryId") THEN
    RAISE EXCEPTION 'MemorySource.memoryId must equal COALESCE(userMemoryId, organizationMemoryId)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER memory_source_integrity_insert
BEFORE INSERT ON "MemorySource"
FOR EACH ROW EXECUTE FUNCTION memory_source_integrity();

CREATE TRIGGER memory_source_integrity_update
BEFORE UPDATE ON "MemorySource"
FOR EACH ROW EXECUTE FUNCTION memory_source_integrity();

CREATE OR REPLACE FUNCTION audit_event_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AuditEvent is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_event_no_update
BEFORE UPDATE ON "AuditEvent"
FOR EACH ROW EXECUTE FUNCTION audit_event_immutable();

CREATE TRIGGER audit_event_no_delete
BEFORE DELETE ON "AuditEvent"
FOR EACH ROW EXECUTE FUNCTION audit_event_immutable();
