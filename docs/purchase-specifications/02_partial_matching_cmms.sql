-- Manual CMMS migration. Do NOT run this file automatically.
-- Run each statement separately. Check existing columns before each ADD.
-- Complete all three ALTER statements BEFORE deploying the partial-matching code.
-- DDL cannot be rolled back using START TRANSACTION / ROLLBACK.
-- No stock, invoice, receipt, cost, QR, old decision or audit data is rewritten.

-- 1. Preflight. If a quantity column already exists, verify its type/default
--    and skip that ADD only. Existing specificationStatus must be nullable.
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'cmms' AND TABLE_NAME = 'inventory_lots'
  AND COLUMN_NAME IN ('specificationStatus', 'specificationRejectedQuantity',
    'specificationRejectedRemainingQuantity')
ORDER BY ORDINAL_POSITION;

-- 2. Original rejected quantity, in the lot's issue unit (historical decision).
ALTER TABLE `cmms`.`inventory_lots`
  ADD COLUMN `specificationRejectedQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0.000;

-- 3. Remaining rejected stock; only the existing supplier-return writer consumes it.
ALTER TABLE `cmms`.`inventory_lots`
  ADD COLUMN `specificationRejectedRemainingQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0.000;

-- 4. Append the new state without changing old enum ordinals or NULL decisions.
ALTER TABLE `cmms`.`inventory_lots`
  MODIFY COLUMN `specificationStatus` ENUM('pending','approved','rejected','partial') NULL DEFAULT NULL;

-- 5. Verify: two DECIMAL(12,3) NOT NULL default 0.000 columns,
--    and the nullable enum with partial as its final member.
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'cmms' AND TABLE_NAME = 'inventory_lots'
  AND COLUMN_NAME IN ('specificationStatus', 'specificationRejectedQuantity',
    'specificationRejectedRemainingQuantity')
ORDER BY ORDINAL_POSITION;
