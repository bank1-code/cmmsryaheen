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
