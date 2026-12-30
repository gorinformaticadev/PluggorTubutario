-- Triggers de integridade (SQLite) — Etapa 05

-- MemoryVersion: exatamente um de userMemoryId/organizationMemoryId
CREATE TRIGGER memory_version_exactly_one_insert
BEFORE INSERT ON MemoryVersion
FOR EACH ROW
WHEN (CASE WHEN NEW.userMemoryId IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN NEW.organizationMemoryId IS NOT NULL THEN 1 ELSE 0 END) <> 1
BEGIN
  SELECT RAISE(ABORT, 'MemoryVersion requires exactly one of userMemoryId/organizationMemoryId');
END;

CREATE TRIGGER memory_version_exactly_one_update
BEFORE UPDATE ON MemoryVersion
FOR EACH ROW
WHEN (CASE WHEN NEW.userMemoryId IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN NEW.organizationMemoryId IS NOT NULL THEN 1 ELSE 0 END) <> 1
BEGIN
  SELECT RAISE(ABORT, 'MemoryVersion requires exactly one of userMemoryId/organizationMemoryId');
END;

-- MemoryVersion: memoryId = COALESCE(userMemoryId, organizationMemoryId)
CREATE TRIGGER memory_version_memoryid_insert
BEFORE INSERT ON MemoryVersion
FOR EACH ROW
WHEN NEW.memoryId <> COALESCE(NEW.userMemoryId, NEW.organizationMemoryId)
BEGIN
  SELECT RAISE(ABORT, 'MemoryVersion.memoryId must equal COALESCE(userMemoryId, organizationMemoryId)');
END;

CREATE TRIGGER memory_version_memoryid_update
BEFORE UPDATE ON MemoryVersion
FOR EACH ROW
WHEN NEW.memoryId <> COALESCE(NEW.userMemoryId, NEW.organizationMemoryId)
BEGIN
  SELECT RAISE(ABORT, 'MemoryVersion.memoryId must equal COALESCE(userMemoryId, organizationMemoryId)');
END;

-- MemorySource: exatamente um de userMemoryId/organizationMemoryId
CREATE TRIGGER memory_source_exactly_one_insert
BEFORE INSERT ON MemorySource
FOR EACH ROW
WHEN (CASE WHEN NEW.userMemoryId IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN NEW.organizationMemoryId IS NOT NULL THEN 1 ELSE 0 END) <> 1
BEGIN
  SELECT RAISE(ABORT, 'MemorySource requires exactly one of userMemoryId/organizationMemoryId');
END;

CREATE TRIGGER memory_source_exactly_one_update
BEFORE UPDATE ON MemorySource
FOR EACH ROW
WHEN (CASE WHEN NEW.userMemoryId IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN NEW.organizationMemoryId IS NOT NULL THEN 1 ELSE 0 END) <> 1
BEGIN
  SELECT RAISE(ABORT, 'MemorySource requires exactly one of userMemoryId/organizationMemoryId');
END;

-- AuditEvent: append-only (sem UPDATE/DELETE)
CREATE TRIGGER audit_event_no_update
BEFORE UPDATE ON AuditEvent
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'AuditEvent is append-only');
END;

CREATE TRIGGER audit_event_no_delete
BEFORE DELETE ON AuditEvent
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'AuditEvent cannot be deleted');
END;