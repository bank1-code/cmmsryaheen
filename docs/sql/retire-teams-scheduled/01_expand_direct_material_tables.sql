-- REVIEW ARTIFACT. Not executed. Requires a fresh live schema/data check.
-- Keep existing tables until the compatible application is deployed and verified.
CREATE TABLE `ticket_material_executions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `ticketId` int NOT NULL,
  `ticketItemId` int NOT NULL,
  `ticketNumber` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `titleSnapshot` varchar(250) COLLATE utf8mb4_unicode_ci NOT NULL,
  `warehouseId` int NOT NULL,
  `responsibleManagerId` int NOT NULL,
  `siteId` int NOT NULL,
  `sectionId` int NOT NULL,
  `assetId` int DEFAULT NULL,
  `stage` enum('action_required','waiting_material','ready_to_repair','awaiting_review','blocked','external_requested','external_in_progress','reinstall_required','closed') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'action_required',
  `outcome` enum('ok','fixed','needs_material','blocked','external') COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `revision` int NOT NULL DEFAULT '0',
  `materialRound` int NOT NULL DEFAULT '1',
  `assignedById` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
  UNIQUE KEY `uq_ticket_team_execution_item` (`ticketItemId`),
  KEY `idx_ticket_team_ticket` (`ticketId`),
  KEY `idx_ticket_team_manager` (`responsibleManagerId`,`stage`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=300001;

CREATE TABLE `ticket_material_actions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `assignmentId` int NOT NULL,
  `actorId` int NOT NULL,
  `kind` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `note` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `revision` int NOT NULL,
  `operationKey` varchar(120) COLLATE utf8mb4_bin NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
  UNIQUE KEY `uq_ticket_team_action_revision` (`assignmentId`,`revision`),
  UNIQUE KEY `uq_ticket_team_action_key` (`operationKey`),
  CONSTRAINT `direct_fk_mtt_action_assignment_306ff585` FOREIGN KEY (`assignmentId`) REFERENCES `ticket_material_executions` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=300001;

CREATE TABLE `ticket_material_needs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `assignmentId` int NOT NULL,
  `materialRound` int NOT NULL,
  `catalogItemId` int DEFAULT NULL,
  `itemNameSnapshot` varchar(250) COLLATE utf8mb4_unicode_ci NOT NULL,
  `originalItemName` varchar(250) COLLATE utf8mb4_unicode_ci NOT NULL,
  `unitSnapshot` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `requestedQuantity` int NOT NULL,
  `usedQuantity` int DEFAULT NULL,
  `requestedById` int NOT NULL,
  `warehouseId` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
  UNIQUE KEY `uq_ticket_team_need_catalog` (`assignmentId`,`materialRound`,`catalogItemId`),
  KEY `idx_ticket_team_need_round` (`assignmentId`,`materialRound`),
  CONSTRAINT `direct_fk_mtt_need_assignment_50b643e8` FOREIGN KEY (`assignmentId`) REFERENCES `ticket_material_executions` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=270001;

CREATE TABLE `ticket_material_operations` (
  `operationKey` varchar(120) COLLATE utf8mb4_bin NOT NULL,
  `assignmentId` int NOT NULL,
  `actorId` int NOT NULL,
  `fingerprint` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `resultJson` json NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY `idx_ticket_team_operation_assignment` (`assignmentId`),
  PRIMARY KEY (`operationKey`) /*T![clustered_index] CLUSTERED */,
  CONSTRAINT `direct_fk_mtt_operation_assignment_34d23c1e` FOREIGN KEY (`assignmentId`) REFERENCES `ticket_material_executions` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `ticket_material_delivery_links` (
  `id` int NOT NULL AUTO_INCREMENT,
  `needId` int NOT NULL,
  `deliveryDocumentId` int NOT NULL,
  `deliveryNumber` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `lotId` int NOT NULL,
  `inventoryTransactionId` int NOT NULL,
  `issuedQuantity` int NOT NULL,
  `receivedById` int NOT NULL,
  `usedQuantity` int DEFAULT NULL,
  `returnedQuantity` int NOT NULL DEFAULT '0',
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
  UNIQUE KEY `uq_ticket_team_delivery_source` (`deliveryDocumentId`),
  KEY `fk_mtt_delivery_need` (`needId`),
  CONSTRAINT `direct_fk_mtt_delivery_need_81dfe483` FOREIGN KEY (`needId`) REFERENCES `ticket_material_needs` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=180001;

CREATE TABLE `ticket_material_supply_links` (
  `id` int NOT NULL AUTO_INCREMENT,
  `needId` int NOT NULL,
  `sourceKind` enum('purchase','transfer') COLLATE utf8mb4_unicode_ci NOT NULL,
  `sourceId` int NOT NULL,
  `sourceNumber` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `linkedQuantity` int NOT NULL,
  `status` enum('pending','received','cancelled') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
  UNIQUE KEY `uq_ticket_team_supply_source` (`sourceKind`,`sourceId`),
  KEY `idx_ticket_team_supply_need` (`needId`,`status`),
  CONSTRAINT `direct_fk_mtt_supply_need_7884777e` FOREIGN KEY (`needId`) REFERENCES `ticket_material_needs` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=210001;

CREATE TABLE `ticket_material_return_links` (
  `id` int NOT NULL AUTO_INCREMENT,
  `deliveryLinkId` int NOT NULL,
  `sourceDeliveryDocumentId` int NOT NULL,
  `warehouseReturnId` int NOT NULL,
  `returnNumber` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `quantity` int NOT NULL,
  `actorId` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
  UNIQUE KEY `uq_ticket_team_return_source` (`warehouseReturnId`),
  KEY `idx_ticket_team_return_delivery` (`deliveryLinkId`),
  CONSTRAINT `direct_fk_mtt_return_delivery_0c1a4f55` FOREIGN KEY (`deliveryLinkId`) REFERENCES `ticket_material_delivery_links` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=30001;
