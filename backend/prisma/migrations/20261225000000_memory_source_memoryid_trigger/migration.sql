-- Trigger de consistência MemorySource.memoryId = COALESCE(userMemoryId, organizationMemoryId)
CREATE TRIGGER memory_source_memoryid_insert
BEFORE INSERT ON MemorySource
FOR EACH ROW
WHEN NEW.memoryId <> COALESCE(NEW.userMemoryId, NEW.organizationMemoryId)
BEGIN
  SELECT RAISE(ABORT, 'MemorySource.memoryId must equal COALESCE(userMemoryId, organizationMemoryId)');
END;

CREATE TRIGGER memory_source_memoryid_update
BEFORE UPDATE ON MemorySource
FOR EACH ROW
WHEN NEW.memoryId <> COALESCE(NEW.userMemoryId, NEW.organizationMemoryId)
BEGIN
  SELECT RAISE(ABORT, 'MemorySource.memoryId must equal COALESCE(userMemoryId, organizationMemoryId)');
END;
