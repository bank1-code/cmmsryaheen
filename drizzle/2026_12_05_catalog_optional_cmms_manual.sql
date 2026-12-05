-- MANUAL EXECUTION ONLY unless the owner explicitly authorizes agent execution.
-- Verified target: cmms. Apply ONCE; each ALTER auto-commits in TiDB/MySQL.
-- Columns are added separately before indexes/FKs: dependent new columns must exist first.
-- On failure inspect the schema before retrying. No deletion or backfill.
USE `cmms`;

-- 2026_12_05_operational_optional_catalog_manual.sql
-- Manual only. Run preflight first, then apply once to the intended database.
-- No backfill, no data deletion, no foreign_key_checks changes.
SELECT DATABASE() AS intended_database;
SHOW COLUMNS FROM operational_issue_items;
SHOW INDEX FROM operational_issue_items;

ALTER TABLE operational_issue_items
  ADD COLUMN inventoryId INT NULL AFTER catalogItemId;
ALTER TABLE operational_issue_items
  MODIFY COLUMN catalogItemId INT NULL;
ALTER TABLE operational_issue_items
  ADD UNIQUE KEY uq_operational_order_inventory (orderId,inventoryId);
ALTER TABLE operational_issue_items
  ADD CONSTRAINT fk_operational_item_inventory FOREIGN KEY (inventoryId) REFERENCES inventory(id) ON DELETE RESTRICT;

-- At least one real identity is required by the application on every new line.
-- Existing catalog orders retain their original identity and behavior.
SELECT COLUMN_NAME,IS_NULLABLE FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='operational_issue_items'
  AND COLUMN_NAME IN ('catalogItemId','inventoryId');


-- 2026_12_05_pmv2_optional_catalog_manual.sql
-- Run manually on the verified target database before CATALOG_ENABLED=false.
-- Existing catalog links remain unchanged. The application requires real
-- delivery + inventory transaction + lot references for non-catalog consumption.
SELECT DATABASE() AS target_database;
SHOW COLUMNS FROM pmv2_material_usages LIKE 'catalogItemId';
ALTER TABLE pmv2_material_usages MODIFY COLUMN catalogItemId INT NULL;
SHOW COLUMNS FROM pmv2_material_usages LIKE 'catalogItemId';


-- 2026_12_05_manual_opening_identity_manual.sql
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


SELECT TABLE_NAME,COLUMN_NAME,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='operational_issue_items' AND COLUMN_NAME IN ('inventoryId','catalogItemId')) OR (TABLE_NAME='pmv2_material_usages' AND COLUMN_NAME='catalogItemId') OR (TABLE_NAME='inventory_count_items' AND COLUMN_NAME IN ('manualOpeningKey','manualOpeningFingerprint')));
