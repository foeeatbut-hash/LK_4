-- V2, 20.12.2026: ПРЕДЛОЖЕНИЕ, не применялось. Общая MariaDB при старте LK-in схему не достраивает
-- (server.ts: «Общая Flux мигрируется отдельно»). Без этих таблиц и колонок Prisma на MariaDB падает на
-- любом чтении TagSchemeVersion, TagSettings, DocRegisterItemRevision и новых экранов ДО/реестра тегов.
-- Только добавление: данные не меняются и не удаляются. Сделать резервную копию, проверить на копии базы.

CREATE TABLE IF NOT EXISTS `DocRegisterItemEvent` (
  `id` VARCHAR(191) NOT NULL,
  `itemId` VARCHAR(191) NOT NULL DEFAULT '',
  `projectId` TEXT NOT NULL DEFAULT (''),
  `kind` TEXT NOT NULL DEFAULT ('status'),
  `fromValue` TEXT NOT NULL DEFAULT (''),
  `toValue` TEXT NOT NULL DEFAULT (''),
  `source` TEXT NOT NULL DEFAULT (''),
  `revision` TEXT NOT NULL DEFAULT (''),
  `actorId` TEXT,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `DocRegisterItemEvent_itemId_createdAt_idx` ON `DocRegisterItemEvent` (`itemId`, `createdAt`);

CREATE TABLE IF NOT EXISTS `DocRemark` (
  `id` VARCHAR(191) NOT NULL,
  `editVersion` INTEGER NOT NULL DEFAULT 1,
  `itemId` VARCHAR(191) NOT NULL DEFAULT '',
  `projectId` TEXT NOT NULL DEFAULT (''),
  `number` INTEGER NOT NULL DEFAULT 0,
  `revision` TEXT NOT NULL DEFAULT (''),
  `returnLinkId` TEXT,
  `sheet` TEXT NOT NULL DEFAULT (''),
  `text` TEXT NOT NULL DEFAULT (''),
  `answer` TEXT NOT NULL DEFAULT (''),
  `status` TEXT NOT NULL DEFAULT ('OPEN'),
  `fixedIn` TEXT NOT NULL DEFAULT (''),
  `authorId` TEXT,
  `answeredById` TEXT,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `DocRemark_itemId_number_key` ON `DocRemark` (`itemId`, `number`);

CREATE INDEX `DocRemark_itemId_idx` ON `DocRemark` (`itemId`);

CREATE TABLE IF NOT EXISTS `DocObjectBinding` (
  `id` VARCHAR(191) NOT NULL,
  `projectId` VARCHAR(191) NOT NULL DEFAULT '',
  `program` VARCHAR(191) NOT NULL DEFAULT '',
  `objectId` VARCHAR(191) NOT NULL DEFAULT '',
  `docType` VARCHAR(191) NOT NULL DEFAULT '',
  `objectLabel` TEXT NOT NULL DEFAULT (''),
  `itemId` VARCHAR(191) NOT NULL DEFAULT '',
  `createdById` TEXT,
  `objectGoneAt` DATETIME(3),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `DocObjectBinding_projectId_program_objectId_docType_key` ON `DocObjectBinding` (`projectId`, `program`, `objectId`, `docType`);

CREATE INDEX `DocObjectBinding_itemId_idx` ON `DocObjectBinding` (`itemId`);

CREATE TABLE IF NOT EXISTS `TagClassCode` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL DEFAULT '' UNIQUE,
  `rule` TEXT NOT NULL DEFAULT (''),
  `name` TEXT NOT NULL DEFAULT (''),
  `level` TEXT NOT NULL DEFAULT ('aggregate'),
  `tagged` TINYINT(1) NOT NULL DEFAULT 1,
  `matchJson` LONGTEXT NOT NULL DEFAULT ('{}'),
  `mapJson` LONGTEXT NOT NULL DEFAULT ('{}'),
  `status` TEXT NOT NULL DEFAULT ('active'),
  `replacedBy` TEXT NOT NULL DEFAULT (''),
  `note` TEXT NOT NULL DEFAULT (''),
  `sort` INTEGER NOT NULL DEFAULT 0,
  `rev` INTEGER NOT NULL DEFAULT 1,
  `createdById` TEXT,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `TagKipRule` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL DEFAULT '' UNIQUE,
  `ownerClass` TEXT NOT NULL DEFAULT (''),
  `ownerKind` TEXT NOT NULL DEFAULT (''),
  `ownerUnder` TEXT NOT NULL DEFAULT (''),
  `kipCode` TEXT NOT NULL DEFAULT (''),
  `purpose` TEXT NOT NULL DEFAULT (''),
  `place` TEXT NOT NULL DEFAULT (''),
  `required` TINYINT(1) NOT NULL DEFAULT 0,
  `requiredWhen` TEXT NOT NULL DEFAULT (''),
  `projectWhen` TEXT NOT NULL DEFAULT (''),
  `airPos` TEXT NOT NULL DEFAULT (''),
  `why` LONGTEXT NOT NULL DEFAULT (''),
  `status` TEXT NOT NULL DEFAULT ('active'),
  `sort` INTEGER NOT NULL DEFAULT 0,
  `rev` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `TagPosition` (
  `id` VARCHAR(191) NOT NULL,
  `projectId` VARCHAR(191) NOT NULL DEFAULT '',
  `level` TEXT NOT NULL DEFAULT (''),
  `unitNo` INTEGER NOT NULL DEFAULT 0,
  `classCode` TEXT NOT NULL DEFAULT (''),
  `seq` INTEGER NOT NULL DEFAULT 0,
  `parentId` TEXT,
  `code` TEXT NOT NULL DEFAULT (''),
  `codeKey` VARCHAR(191) NOT NULL DEFAULT '',
  `status` TEXT NOT NULL DEFAULT ('draft'),
  `source` TEXT NOT NULL DEFAULT ('manual'),
  `systemId` TEXT,
  `elementId` VARCHAR(191),
  `tagId` TEXT,
  `name` TEXT NOT NULL DEFAULT (''),
  `airOrder` INTEGER NOT NULL DEFAULT 0,
  `line` TEXT NOT NULL DEFAULT (''),
  `attrsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
  `paramsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
  `paramsPrint` TEXT NOT NULL DEFAULT (''),
  `projectTag` TEXT NOT NULL DEFAULT (''),
  `approvedAt` DATETIME(3),
  `approvedById` TEXT,
  `approvedByName` TEXT NOT NULL DEFAULT (''),
  `issuedAt` DATETIME(3),
  `voidAt` DATETIME(3),
  `voidReason` TEXT NOT NULL DEFAULT (''),
  `createdById` TEXT,
  `createdByName` TEXT NOT NULL DEFAULT (''),
  `rev` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `TagPosition_projectId_codeKey_key` ON `TagPosition` (`projectId`, `codeKey`);

CREATE INDEX `TagPosition_projectId_unitNo_idx` ON `TagPosition` (`projectId`, `unitNo`);

CREATE INDEX `TagPosition_elementId_idx` ON `TagPosition` (`elementId`);

CREATE TABLE IF NOT EXISTS `TagDesignation` (
  `id` VARCHAR(191) NOT NULL,
  `projectId` VARCHAR(191) NOT NULL DEFAULT '',
  `positionId` VARCHAR(191) NOT NULL DEFAULT '',
  `scheme` TEXT NOT NULL DEFAULT (''),
  `value` TEXT NOT NULL DEFAULT (''),
  `valueNorm` TEXT NOT NULL DEFAULT (''),
  `status` TEXT NOT NULL DEFAULT ('confirmed'),
  `uniqueKey` VARCHAR(191),
  `batchId` VARCHAR(191),
  `note` TEXT NOT NULL DEFAULT (''),
  `createdById` TEXT,
  `createdByName` TEXT NOT NULL DEFAULT (''),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `validTo` DATETIME(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `TagDesignation_projectId_uniqueKey_key` ON `TagDesignation` (`projectId`, `uniqueKey`);

CREATE INDEX `TagDesignation_positionId_idx` ON `TagDesignation` (`positionId`);

CREATE INDEX `TagDesignation_batchId_idx` ON `TagDesignation` (`batchId`);

CREATE TABLE IF NOT EXISTS `TagIssueBatch` (
  `id` VARCHAR(191) NOT NULL,
  `projectId` VARCHAR(191) NOT NULL DEFAULT '',
  `kind` TEXT NOT NULL DEFAULT (''),
  `external` TINYINT(1) NOT NULL DEFAULT 1,
  `target` TEXT NOT NULL DEFAULT (''),
  `docRef` TEXT NOT NULL DEFAULT (''),
  `total` INTEGER NOT NULL DEFAULT 0,
  `drafts` INTEGER NOT NULL DEFAULT 0,
  `createdById` TEXT,
  `createdByName` TEXT NOT NULL DEFAULT (''),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `TagIssueBatch_projectId_createdAt_idx` ON `TagIssueBatch` (`projectId`, `createdAt`);

CREATE TABLE IF NOT EXISTS `TagIssue` (
  `id` VARCHAR(191) NOT NULL,
  `batchId` VARCHAR(191) NOT NULL DEFAULT '',
  `projectId` TEXT NOT NULL DEFAULT (''),
  `positionId` VARCHAR(191) NOT NULL DEFAULT '',
  `code` TEXT NOT NULL DEFAULT (''),
  `projectTag` TEXT NOT NULL DEFAULT (''),
  `statusAt` TEXT NOT NULL DEFAULT (''),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `TagIssue_positionId_idx` ON `TagIssue` (`positionId`);

CREATE INDEX `TagIssue_batchId_idx` ON `TagIssue` (`batchId`);

CREATE TABLE IF NOT EXISTS `TagAck` (
  `id` VARCHAR(191) NOT NULL,
  `projectId` VARCHAR(191) NOT NULL DEFAULT '',
  `positionId` TEXT NOT NULL DEFAULT (''),
  `checkCode` TEXT NOT NULL DEFAULT (''),
  `fingerprint` VARCHAR(191) NOT NULL DEFAULT '',
  `comment` TEXT NOT NULL DEFAULT (''),
  `userId` TEXT,
  `userName` TEXT NOT NULL DEFAULT (''),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `TagAck_projectId_fingerprint_idx` ON `TagAck` (`projectId`, `fingerprint`);

CREATE TABLE IF NOT EXISTS `TagImportBatch` (
  `id` VARCHAR(191) NOT NULL,
  `projectId` VARCHAR(191) NOT NULL DEFAULT '',
  `kind` TEXT NOT NULL DEFAULT ('registry'),
  `fileName` TEXT NOT NULL DEFAULT (''),
  `sha256` TEXT NOT NULL DEFAULT (''),
  `status` TEXT NOT NULL DEFAULT ('planned'),
  `summaryJson` LONGTEXT NOT NULL DEFAULT ('{}'),
  `createdById` TEXT,
  `createdByName` TEXT NOT NULL DEFAULT (''),
  `appliedById` TEXT,
  `appliedAt` DATETIME(3),
  `rolledBackAt` DATETIME(3),
  `rev` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `TagImportBatch_projectId_createdAt_idx` ON `TagImportBatch` (`projectId`, `createdAt`);

CREATE TABLE IF NOT EXISTS `TagImportRow` (
  `id` VARCHAR(191) NOT NULL,
  `batchId` VARCHAR(191) NOT NULL DEFAULT '',
  `rowNo` INTEGER NOT NULL DEFAULT 0,
  `sheet` TEXT NOT NULL DEFAULT (''),
  `rawValue` TEXT NOT NULL DEFAULT (''),
  `valueNorm` TEXT NOT NULL DEFAULT (''),
  `fieldsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
  `findingsJson` LONGTEXT NOT NULL DEFAULT ('[]'),
  `candidatesJson` LONGTEXT NOT NULL DEFAULT ('[]'),
  `positionId` TEXT,
  `rule` TEXT NOT NULL DEFAULT (''),
  `why` TEXT NOT NULL DEFAULT (''),
  `score` DOUBLE NOT NULL DEFAULT 0,
  `color` TEXT NOT NULL DEFAULT ('red'),
  `decision` TEXT NOT NULL DEFAULT ('proposed'),
  `decidedById` TEXT,
  `decidedByName` TEXT NOT NULL DEFAULT (''),
  `reason` TEXT NOT NULL DEFAULT (''),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `TagImportRow_batchId_idx` ON `TagImportRow` (`batchId`);

ALTER TABLE `DocRegisterItemRevision` ADD COLUMN `archiveFolderKey` TEXT;

ALTER TABLE `DocRegisterItemRevision` ADD COLUMN `archivePath` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `DocRegisterItemRevision` ADD COLUMN `archiveSha256` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `DocRegisterItemRevision` ADD COLUMN `archivedAt` DATETIME(3);

ALTER TABLE `DocRegisterItemRevision` ADD COLUMN `archivedById` TEXT;

ALTER TABLE `DocRegisterItemRevision` ADD COLUMN `staleNote` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagSchemeVersion` ADD COLUMN `lastEditedById` TEXT;

ALTER TABLE `TagSettings` ADD COLUMN `tagBoxes` TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE `TagSettings` ADD COLUMN `tagLights` TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE `TagSettings` ADD COLUMN `nuclear` TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE `TagSettings` ADD COLUMN `drainage` TINYINT(1) NOT NULL DEFAULT 0;

-- G3, 20.12.2026: пакет реестра проектировщика (part2) — реестры и их ревизии, маска проектных тегов,
-- блокировка пакета, снимок «до» для отката, решения по строкам, «Запрос проектировщику». Только добавление.

CREATE TABLE IF NOT EXISTS `TagRegistry` (
  `id` VARCHAR(191) NOT NULL,
  `projectId` VARCHAR(191) NOT NULL DEFAULT '',
  `name` TEXT NOT NULL DEFAULT (''),
  `designer` TEXT NOT NULL DEFAULT (''),
  `discipline` TEXT NOT NULL DEFAULT (''),
  `scopeJson` TEXT NOT NULL DEFAULT ('{}'),
  `createdById` TEXT,
  `createdByName` TEXT NOT NULL DEFAULT (''),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `rev` INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `TagRegistryMask` (
  `id` VARCHAR(191) NOT NULL,
  `projectId` VARCHAR(191) NOT NULL DEFAULT '',
  `version` INTEGER NOT NULL DEFAULT 0,
  `shapesJson` TEXT NOT NULL DEFAULT ('[]'),
  `sampleJson` TEXT NOT NULL DEFAULT ('[]'),
  `note` TEXT NOT NULL DEFAULT (''),
  `createdById` TEXT,
  `createdByName` TEXT NOT NULL DEFAULT (''),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `TagRegistryMask_projectId_version_key` ON `TagRegistryMask` (`projectId`, `version`);

CREATE INDEX `TagRegistry_projectId_idx` ON `TagRegistry` (`projectId`);

ALTER TABLE `TagImportBatch` ADD COLUMN `registryId` TEXT;

ALTER TABLE `TagImportBatch` ADD COLUMN `revision` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `scope` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `scopeJson` TEXT NOT NULL DEFAULT ('{}');

ALTER TABLE `TagImportBatch` ADD COLUMN `maskVersion` INTEGER NOT NULL DEFAULT 0;

ALTER TABLE `TagImportBatch` ADD COLUMN `holderId` TEXT;

ALTER TABLE `TagImportBatch` ADD COLUMN `holderName` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `lastActionAt` DATETIME(3);

ALTER TABLE `TagImportBatch` ADD COLUMN `snapshotJson` LONGTEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `comment` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `appliedByName` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `rollbackComment` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `rolledBackByName` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `fileBase64` LONGTEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportBatch` ADD COLUMN `fileSize` INTEGER NOT NULL DEFAULT 0;

ALTER TABLE `TagImportRow` ADD COLUMN `change` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportRow` ADD COLUMN `currentTag` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportRow` ADD COLUMN `question` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportRow` ADD COLUMN `questionState` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportRow` ADD COLUMN `answer` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportRow` ADD COLUMN `answerNote` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportRow` ADD COLUMN `answeredAt` DATETIME(3);

ALTER TABLE `TagImportRow` ADD COLUMN `decidedAt` DATETIME(3);

ALTER TABLE `TagImportRow` ADD COLUMN `ownerId` TEXT;

ALTER TABLE `TagImportRow` ADD COLUMN `classCode` TEXT NOT NULL DEFAULT ('');

ALTER TABLE `TagImportRow` ADD COLUMN `createdPositionId` TEXT;

ALTER TABLE `TagImportRow` ADD COLUMN `nuclear` TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE `TagImportRow` ADD COLUMN `positionRev` INTEGER NOT NULL DEFAULT 0;

ALTER TABLE `TagDesignation` ADD COLUMN `importRowId` TEXT;

ALTER TABLE `TagDesignation` ADD COLUMN `registryId` TEXT;

ALTER TABLE `TagDesignation` ADD COLUMN `sourcesJson` TEXT NOT NULL DEFAULT ('[]');

ALTER TABLE `TagIssueBatch` ADD COLUMN `reissue` TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE `TagIssueBatch` ADD COLUMN `reissueNote` TEXT NOT NULL DEFAULT ('');

-- M1, 21.12.2026: Мессенджер LK_4 (текстовая часть) — прочтения, закрепы и «без звука», папки, черновики,
-- упоминания, «удалить у меня», «печатает…»; у сообщения — ветка, удаление «у всех», цитата фрагмента.
-- Только добавление: прежние сообщения не меняются.

CREATE TABLE IF NOT EXISTS `ChatRead` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL DEFAULT '',
  `chatKey` VARCHAR(191) NOT NULL DEFAULT '',
  `lastReadAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `ChatRead_userId_chatKey_key` ON `ChatRead` (`userId`, `chatKey`);

CREATE INDEX `ChatRead_chatKey_idx` ON `ChatRead` (`chatKey`);

CREATE TABLE IF NOT EXISTS `ChatMemberSetting` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL DEFAULT '',
  `chatKey` VARCHAR(191) NOT NULL DEFAULT '',
  `pinnedAt` DATETIME(3),
  `muted` TINYINT(1) NOT NULL DEFAULT 0,
  `archived` TINYINT(1) NOT NULL DEFAULT 0,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `ChatMemberSetting_userId_chatKey_key` ON `ChatMemberSetting` (`userId`, `chatKey`);

CREATE TABLE IF NOT EXISTS `ChatFolder` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL DEFAULT '',
  `name` TEXT NOT NULL DEFAULT (''),
  `rules` TEXT NOT NULL DEFAULT ('{}'),
  `order` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `ChatFolder_userId_idx` ON `ChatFolder` (`userId`);

CREATE TABLE IF NOT EXISTS `ChatDraft` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL DEFAULT '',
  `chatKey` VARCHAR(191) NOT NULL DEFAULT '',
  `text` TEXT NOT NULL DEFAULT (''),
  `replyToId` TEXT,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `ChatDraft_userId_chatKey_key` ON `ChatDraft` (`userId`, `chatKey`);

CREATE TABLE IF NOT EXISTS `ChatMention` (
  `id` VARCHAR(191) NOT NULL,
  `messageId` VARCHAR(191) NOT NULL DEFAULT '',
  `userId` VARCHAR(191) NOT NULL DEFAULT '',
  `groupId` TEXT,
  `kind` TEXT NOT NULL DEFAULT ('user'),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `ChatMention_messageId_userId_key` ON `ChatMention` (`messageId`, `userId`);

CREATE INDEX `ChatMention_userId_createdAt_idx` ON `ChatMention` (`userId`, `createdAt`);

CREATE TABLE IF NOT EXISTS `ChatHidden` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL DEFAULT '',
  `messageId` VARCHAR(191) NOT NULL DEFAULT '',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `ChatHidden_userId_messageId_key` ON `ChatHidden` (`userId`, `messageId`);

CREATE TABLE IF NOT EXISTS `ChatTyping` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL DEFAULT '',
  `chatKey` VARCHAR(191) NOT NULL DEFAULT '',
  `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `ChatTyping_userId_chatKey_key` ON `ChatTyping` (`userId`, `chatKey`);

CREATE INDEX `ChatTyping_chatKey_at_idx` ON `ChatTyping` (`chatKey`, `at`);

ALTER TABLE `ChatMessage` ADD COLUMN `threadRootId` VARCHAR(191);

ALTER TABLE `ChatMessage` ADD COLUMN `threadInFeed` TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE `ChatMessage` ADD COLUMN `deletedAt` DATETIME(3);

ALTER TABLE `ChatMessage` ADD COLUMN `quoteText` TEXT;

CREATE INDEX `ChatMessage_threadRootId_idx` ON `ChatMessage` (`threadRootId`);

-- ==== Таблицы и ключи, которых нет в схеме Prisma (собирает apps/lkin/scripts/build-mariadb-sql.ts) ====

CREATE TABLE IF NOT EXISTS `FileShare` (`fileId` VARCHAR(191) NOT NULL, `ownerId` VARCHAR(191) NOT NULL, `sourceKey` VARCHAR(191) NOT NULL, `audience` VARCHAR(191) NOT NULL DEFAULT 'NONE', `permission` VARCHAR(191) NOT NULL DEFAULT 'EDIT', `recipients` LONGTEXT NOT NULL, `epoch` INTEGER NOT NULL DEFAULT 0, `state` VARCHAR(191) NOT NULL DEFAULT 'PENDING', `expectedSha` TEXT NOT NULL, `expectedSize` INTEGER NOT NULL DEFAULT 0, `changedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`fileId`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE UNIQUE INDEX `FileShare_owner_source_key` ON `FileShare` (`ownerId`, `sourceKey`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'fileshare' AND index_name = 'FileShare_owner_source_key');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;

CREATE TABLE IF NOT EXISTS `FileShareHidden` (`id` VARCHAR(191) NOT NULL, `fileId` VARCHAR(191) NOT NULL, `userId` VARCHAR(191) NOT NULL, PRIMARY KEY (`id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE UNIQUE INDEX `FileShareHidden_user_file` ON `FileShareHidden` (`userId`, `fileId`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'filesharehidden' AND index_name = 'FileShareHidden_user_file');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;

CREATE TABLE IF NOT EXISTS `FileShareEvent` (`id` VARCHAR(191) NOT NULL, `fileId` VARCHAR(191) NOT NULL, `epoch` INTEGER NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `E3BridgeToken` (`id` VARCHAR(191) NOT NULL, `userId` VARCHAR(191) NOT NULL, `machine` VARCHAR(191) NOT NULL DEFAULT '', `tokenHash` VARCHAR(191) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `revokedAt` DATETIME(3), PRIMARY KEY (`id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE UNIQUE INDEX `E3BridgeToken_tokenHash_key` ON `E3BridgeToken` (`tokenHash`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'e3bridgetoken' AND index_name = 'E3BridgeToken_tokenHash_key');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE INDEX `E3BridgeToken_userId_idx` ON `E3BridgeToken` (`userId`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'e3bridgetoken' AND index_name = 'E3BridgeToken_userId_idx');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;

CREATE TABLE IF NOT EXISTS `E3BridgeJournal` (`id` VARCHAR(191) NOT NULL, `commandId` VARCHAR(191) NOT NULL, `userId` VARCHAR(191) NOT NULL, `userName` VARCHAR(191) NOT NULL DEFAULT '', `machine` VARCHAR(191) NOT NULL DEFAULT '', `e3Project` VARCHAR(191) NOT NULL DEFAULT '', `lkinNode` VARCHAR(191) NOT NULL DEFAULT '', `totalSteps` INTEGER NOT NULL DEFAULT 0, `doneSteps` INTEGER NOT NULL DEFAULT 0, `status` VARCHAR(191) NOT NULL DEFAULT 'RUNNING', `outcome` VARCHAR(191) NOT NULL DEFAULT '', `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `finishedAt` DATETIME(3), PRIMARY KEY (`id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE UNIQUE INDEX `E3BridgeJournal_commandId_key` ON `E3BridgeJournal` (`commandId`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'e3bridgejournal' AND index_name = 'E3BridgeJournal_commandId_key');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE INDEX `E3BridgeJournal_userId_idx` ON `E3BridgeJournal` (`userId`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'e3bridgejournal' AND index_name = 'E3BridgeJournal_userId_idx');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE INDEX `E3BridgeJournal_startedAt_idx` ON `E3BridgeJournal` (`startedAt`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'e3bridgejournal' AND index_name = 'E3BridgeJournal_startedAt_idx');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE UNIQUE INDEX `SelectionIssue_listId_rev_key` ON `SelectionIssue` (`listId`, `rev`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'selectionissue' AND index_name = 'SelectionIssue_listId_rev_key');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;

SET @lk = (SELECT IF(COUNT(*) = 0, 'CREATE UNIQUE INDEX `ProjectTagPolicy_project_key` ON `ProjectTagPolicy` (`projectId`)', 'DO 0') FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND LOWER(table_name) = 'projecttagpolicy' AND index_name = 'ProjectTagPolicy_project_key');
PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;
