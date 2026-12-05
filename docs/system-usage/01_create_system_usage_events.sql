-- Manual execution only. The application does not run this file.
-- Keep SYSTEM_USAGE_TRACKING_ENABLED disabled until creation and verification succeed.
CREATE TABLE IF NOT EXISTS `cmms`.`system_usage_events` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `eventId` CHAR(36) NOT NULL,
  `userId` INT NULL,
  `roleSnapshot` VARCHAR(40) NOT NULL,
  `kind` ENUM('login','page','dialog','interaction','operation') NOT NULL,
  `source` ENUM('client','server') NOT NULL,
  `path` VARCHAR(220) NULL,
  `title` VARCHAR(120) NULL,
  `reference` VARCHAR(120) NULL,
  `rpcPath` VARCHAR(140) NULL,
  `outcome` ENUM('success','failure','not_completed') NULL,
  `occurredAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `usage_user_event_unique` (`userId`,`eventId`),
  KEY `usage_user_time_idx` (`userId`,`occurredAt`,`id`),
  KEY `usage_time_idx` (`occurredAt`,`id`),
  KEY `usage_kind_time_idx` (`kind`,`occurredAt`),
  CONSTRAINT `usage_user_fk` FOREIGN KEY (`userId`) REFERENCES `cmms`.`users` (`id`) ON DELETE SET NULL
);
