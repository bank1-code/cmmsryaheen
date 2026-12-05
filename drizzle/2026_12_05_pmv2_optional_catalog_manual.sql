-- Run manually on the verified target database before CATALOG_ENABLED=false.
-- Existing catalog links remain unchanged. The application requires real
-- delivery + inventory transaction + lot references for non-catalog consumption.
SELECT DATABASE() AS target_database;
SHOW COLUMNS FROM pmv2_material_usages LIKE 'catalogItemId';
ALTER TABLE pmv2_material_usages MODIFY COLUMN catalogItemId INT NULL;
SHOW COLUMNS FROM pmv2_material_usages LIKE 'catalogItemId';
