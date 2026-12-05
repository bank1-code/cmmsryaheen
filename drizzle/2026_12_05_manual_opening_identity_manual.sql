-- Prerequisite for CATALOG_ENABLED=false. Agent execution requires explicit owner authorization.
-- Preserve replay identity outside editable/displayed business notes.
SELECT DATABASE() AS intended_database;
SHOW COLUMNS FROM inventory_count_items;
ALTER TABLE inventory_count_items
  ADD COLUMN manualOpeningKey VARCHAR(64) NULL;
ALTER TABLE inventory_count_items
  ADD COLUMN manualOpeningFingerprint VARCHAR(64) NULL;
ALTER TABLE inventory_count_items
  ADD UNIQUE KEY uq_count_manual_opening_key (operationId,manualOpeningKey);
