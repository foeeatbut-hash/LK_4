-- Новая общая база LK_4 для MariaDB 10.6+ или MySQL 8.0.13+. Выполнять один раз на ПУСТОЙ базе (utf8mb4).
-- Файл собран программой, руками не править: apps/lkin/scripts/build-mariadb-sql.ts

-- CreateTable
CREATE TABLE `User` (
    `id` VARCHAR(191) NOT NULL,
    `symbol` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `lastName` TEXT NOT NULL DEFAULT (''),
    `firstName` TEXT NOT NULL DEFAULT (''),
    `middleName` TEXT NOT NULL DEFAULT (''),
    `gender` VARCHAR(191) NOT NULL DEFAULT '',
    `position` TEXT NULL,
    `department` TEXT NULL,
    `departmentId` VARCHAR(191) NULL,
    `email` TEXT NULL,
    `birthDate` DATETIME(3) NULL,
    `role` VARCHAR(191) NOT NULL DEFAULT 'ENGINEER_VENT',
    `positionCode` TEXT NULL,
    `extraPositions` TEXT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `validUntil` DATETIME(3) NULL,
    `permissions` TEXT NULL,
    `signatureImage` LONGTEXT NULL,
    `signatureHeightMm` INTEGER NOT NULL DEFAULT 8,
    `hideOnline` BOOLEAN NOT NULL DEFAULT false,
    `lastLoginAt` DATETIME(3) NULL,
    `mustChangePassword` BOOLEAN NOT NULL DEFAULT false,
    `tempPasswordUntil` DATETIME(3) NULL,
    `dismissedAt` DATETIME(3) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `User_symbol_key`(`symbol`),
    INDEX `User_departmentId_idx`(`departmentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Project` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name` TEXT NOT NULL,
    `code` TEXT NOT NULL DEFAULT (''),
    `customer` TEXT NOT NULL DEFAULT (''),
    `contractor` TEXT NOT NULL DEFAULT (''),
    `description` TEXT NOT NULL DEFAULT (''),
    `info` TEXT NOT NULL DEFAULT (''),
    `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
    `system` BOOLEAN NOT NULL DEFAULT false,
    `origin` VARCHAR(191) NOT NULL DEFAULT 'internal',
    `externalId` VARCHAR(191) NULL,
    `externalOrgId` VARCHAR(191) NULL,
    `externalOrgName` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Project_externalId_key`(`externalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProjectValue` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `value` TEXT NOT NULL DEFAULT (''),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ProjectValue_projectId_code_key`(`projectId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProjectParam` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `title` TEXT NOT NULL,
    `type` VARCHAR(191) NOT NULL DEFAULT 'text',
    `unit` VARCHAR(191) NOT NULL DEFAULT '',
    `options` TEXT NOT NULL DEFAULT ('[]'),
    `sort` INTEGER NOT NULL DEFAULT 0,
    `rev` INTEGER NOT NULL DEFAULT 1,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ProjectParam_projectId_code_key`(`projectId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProjectFieldChange` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `was` TEXT NOT NULL DEFAULT (''),
    `became` TEXT NOT NULL DEFAULT (''),
    `userId` VARCHAR(191) NULL,
    `userName` TEXT NOT NULL DEFAULT (''),
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ProjectFieldChange_projectId_at_idx`(`projectId`, `at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ConstructorDoc` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `projectId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL DEFAULT ('Без названия'),
    `kind` VARCHAR(191) NOT NULL DEFAULT 'DOC',
    `scope` VARCHAR(191) NOT NULL DEFAULT 'SHARED',
    `ownerId` VARCHAR(191) NULL,
    `named` BOOLEAN NOT NULL DEFAULT false,
    `description` TEXT NOT NULL DEFAULT (''),
    `workbook` LONGTEXT NOT NULL DEFAULT (''),
    `bindings` TEXT NOT NULL DEFAULT ('[]'),
    `settings` TEXT NOT NULL DEFAULT ('{}'),
    `createdById` VARCHAR(191) NULL,
    `updatedById` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ConstructorDoc_projectId_kind_idx`(`projectId`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ConstructorDocVersion` (
    `id` VARCHAR(191) NOT NULL,
    `docId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `workbook` LONGTEXT NOT NULL DEFAULT (''),
    `bindings` TEXT NOT NULL DEFAULT ('[]'),
    `comment` TEXT NOT NULL DEFAULT (''),
    `authorId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ConstructorDocVersion_docId_version_idx`(`docId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocRegister` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `projectId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL DEFAULT ('ВДР'),
    `vendor` TEXT NOT NULL DEFAULT (''),
    `contractor` TEXT NOT NULL DEFAULT (''),
    `owner` TEXT NOT NULL DEFAULT (''),
    `poNumber` TEXT NOT NULL DEFAULT (''),
    `standardId` VARCHAR(191) NULL,
    `ownerProjectNo` TEXT NOT NULL DEFAULT (''),
    `contractorProjectNo` TEXT NOT NULL DEFAULT (''),
    `materialRequisition` TEXT NOT NULL DEFAULT (''),
    `equipmentTitle` TEXT NOT NULL DEFAULT (''),
    `contractorDocNo` TEXT NOT NULL DEFAULT (''),
    `ownerDocNo` TEXT NOT NULL DEFAULT (''),
    `vendorDocNo` TEXT NOT NULL DEFAULT (''),
    `revision` TEXT NOT NULL DEFAULT ('A'),
    `revisions` TEXT NOT NULL DEFAULT ('[]'),
    `preparedBy` TEXT NOT NULL DEFAULT (''),
    `checkedBy` TEXT NOT NULL DEFAULT (''),
    `approvedBy` TEXT NOT NULL DEFAULT (''),
    `preparedById` VARCHAR(191) NULL,
    `checkedById` VARCHAR(191) NULL,
    `approvedById` VARCHAR(191) NULL,
    `columnsConfig` LONGTEXT NOT NULL DEFAULT ('[]'),
    `managerId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocRegister_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocRegisterItem` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `registerId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `contractorNo` TEXT NOT NULL DEFAULT (''),
    `ownerNo` TEXT NOT NULL DEFAULT (''),
    `vendorNo` TEXT NOT NULL DEFAULT (''),
    `titleEn` TEXT NOT NULL DEFAULT (''),
    `titleRu` TEXT NOT NULL DEFAULT (''),
    `vdrCode` TEXT NOT NULL DEFAULT (''),
    `revision` TEXT NOT NULL DEFAULT ('A'),
    `issueDate` DATETIME(3) NULL,
    `reasonForIssue` TEXT NOT NULL DEFAULT (''),
    `language` VARCHAR(191) NOT NULL DEFAULT '',
    `equipmentTags` TEXT NOT NULL DEFAULT ('[]'),
    `status` VARCHAR(191) NOT NULL DEFAULT 'DRAFT',
    `docId` VARCHAR(191) NULL,
    `assigneeId` VARCHAR(191) NULL,
    `remarks` TEXT NOT NULL DEFAULT (''),
    `reviewCode` TEXT NOT NULL DEFAULT (''),
    `dueDate` DATETIME(3) NULL,
    `extra` LONGTEXT NOT NULL DEFAULT ('{}'),
    `meta` TEXT NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocRegisterItem_registerId_idx`(`registerId`),
    INDEX `DocRegisterItem_projectId_status_idx`(`projectId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocflowKitRow` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `unit` VARCHAR(191) NOT NULL,
    `scopeId` VARCHAR(191) NOT NULL,
    `docType` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `cipher` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `DocflowKitRow_itemId_key`(`itemId`),
    UNIQUE INDEX `DocflowKitRow_projectId_unit_scopeId_docType_key`(`projectId`, `unit`, `scopeId`, `docType`),
    UNIQUE INDEX `DocflowKitRow_projectId_cipher_key`(`projectId`, `cipher`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocRegisterItemTag` (
    `itemId` VARCHAR(191) NOT NULL,
    `tagId` VARCHAR(191) NOT NULL,
    `tagIdentifier` TEXT NOT NULL DEFAULT (''),

    INDEX `DocRegisterItemTag_tagId_idx`(`tagId`),
    UNIQUE INDEX `DocRegisterItemTag_itemId_tagId_key`(`itemId`, `tagId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocStandard` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL DEFAULT ('Стандарт'),
    `config` LONGTEXT NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocflowSettings` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `config` LONGTEXT NOT NULL DEFAULT ('{}'),
    `source` TEXT NOT NULL DEFAULT (''),
    `undo` LONGTEXT NOT NULL DEFAULT (''),
    `updatedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `DocflowSettings_projectId_key`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocFileLink` (
    `id` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `revision` TEXT NOT NULL DEFAULT (''),
    `role` VARCHAR(191) NOT NULL DEFAULT 'file',
    `toLinkId` VARCHAR(191) NULL,
    `folderKey` VARCHAR(191) NOT NULL,
    `relativePath` TEXT NOT NULL,
    `fileName` TEXT NOT NULL,
    `sha256` VARCHAR(191) NOT NULL DEFAULT '',
    `size` DOUBLE NOT NULL DEFAULT 0,
    `reviewCode` TEXT NOT NULL DEFAULT (''),
    `receivedAt` DATETIME(3) NULL,
    `pathKey` VARCHAR(191) NULL,
    `lostAt` DATETIME(3) NULL,
    `linkedById` VARCHAR(191) NULL,
    `unlinkedAt` DATETIME(3) NULL,
    `unlinkedById` VARCHAR(191) NULL,
    `unlinkReason` TEXT NOT NULL DEFAULT (''),
    `locked` BOOLEAN NOT NULL DEFAULT true,
    `lockedAt` DATETIME(3) NULL,
    `lockedById` VARCHAR(191) NULL,
    `unlockedAt` DATETIME(3) NULL,
    `unlockedById` VARCHAR(191) NULL,
    `lockedSha256` VARCHAR(191) NOT NULL DEFAULT '',
    `lockedPath` TEXT NOT NULL DEFAULT (''),
    `lockLog` TEXT NOT NULL DEFAULT ('[]'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `DocFileLink_pathKey_key`(`pathKey`),
    INDEX `DocFileLink_itemId_idx`(`itemId`),
    INDEX `DocFileLink_projectId_folderKey_idx`(`projectId`, `folderKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocRegisterItemRevision` (
    `id` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `revision` TEXT NOT NULL,
    `date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `reason` TEXT NOT NULL DEFAULT (''),
    `place` TEXT NOT NULL DEFAULT (''),
    `description` TEXT NOT NULL DEFAULT (''),
    `authorId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `linkId` VARCHAR(191) NULL,
    `sha256` VARCHAR(191) NOT NULL DEFAULT '',
    `issuedKey` VARCHAR(191) NULL,
    `planId` VARCHAR(191) NULL,
    `undoneAt` DATETIME(3) NULL,
    `archiveFolderKey` VARCHAR(191) NULL,
    `archivePath` TEXT NOT NULL DEFAULT (''),
    `archiveSha256` VARCHAR(191) NOT NULL DEFAULT '',
    `archivedAt` DATETIME(3) NULL,
    `archivedById` VARCHAR(191) NULL,
    `staleNote` TEXT NOT NULL DEFAULT (''),

    UNIQUE INDEX `DocRegisterItemRevision_issuedKey_key`(`issuedKey`),
    INDEX `DocRegisterItemRevision_itemId_idx`(`itemId`),
    INDEX `DocRegisterItemRevision_planId_idx`(`planId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocRegisterItemEvent` (
    `id` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'status',
    `fromValue` TEXT NOT NULL DEFAULT (''),
    `toValue` TEXT NOT NULL DEFAULT (''),
    `source` VARCHAR(191) NOT NULL DEFAULT '',
    `revision` TEXT NOT NULL DEFAULT (''),
    `actorId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `DocRegisterItemEvent_itemId_createdAt_idx`(`itemId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocRemark` (
    `id` VARCHAR(191) NOT NULL,
    `editVersion` INTEGER NOT NULL DEFAULT 1,
    `itemId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `number` INTEGER NOT NULL,
    `revision` TEXT NOT NULL DEFAULT (''),
    `returnLinkId` VARCHAR(191) NULL,
    `sheet` TEXT NOT NULL DEFAULT (''),
    `text` TEXT NOT NULL DEFAULT (''),
    `answer` TEXT NOT NULL DEFAULT (''),
    `status` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
    `fixedIn` TEXT NOT NULL DEFAULT (''),
    `authorId` VARCHAR(191) NULL,
    `answeredById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocRemark_itemId_idx`(`itemId`),
    UNIQUE INDEX `DocRemark_itemId_number_key`(`itemId`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocObjectBinding` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `program` VARCHAR(191) NOT NULL,
    `objectId` VARCHAR(191) NOT NULL,
    `docType` VARCHAR(191) NOT NULL DEFAULT '',
    `objectLabel` TEXT NOT NULL DEFAULT (''),
    `itemId` VARCHAR(191) NOT NULL,
    `createdById` VARCHAR(191) NULL,
    `objectGoneAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocObjectBinding_itemId_idx`(`itemId`),
    UNIQUE INDEX `DocObjectBinding_projectId_program_objectId_docType_key`(`projectId`, `program`, `objectId`, `docType`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Dictionary` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `projectId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DictionaryItem` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `dictionaryId` VARCHAR(191) NOT NULL,
    `code` TEXT NOT NULL,
    `nameRu` TEXT NOT NULL,
    `parentId` VARCHAR(191) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagTemplate` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `projectId` VARCHAR(191) NOT NULL,
    `schemaJson` LONGTEXT NOT NULL,

    UNIQUE INDEX `TagTemplate_projectId_key`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Folder` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `scope` VARCHAR(191) NOT NULL DEFAULT 'SHARED',
    `ownerId` VARCHAR(191) NULL,
    `system` BOOLEAN NOT NULL DEFAULT false,
    `parentId` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deletedAt` DATETIME(3) NULL,
    `deletedById` VARCHAR(191) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FileNode` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name` TEXT NOT NULL,
    `filePath` TEXT NOT NULL,
    `origin` VARCHAR(500) NOT NULL DEFAULT '',
    `size` INTEGER NOT NULL DEFAULT 0,
    `type` VARCHAR(191) NOT NULL DEFAULT 'FILE',
    `department` TEXT NULL,
    `statusCode` TEXT NOT NULL DEFAULT ('D'),
    `revision` TEXT NOT NULL DEFAULT ('1'),
    `scope` VARCHAR(191) NOT NULL DEFAULT 'SHARED',
    `ownerId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdById` VARCHAR(191) NULL,
    `updatedById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `content` LONGTEXT NULL,
    `refId` VARCHAR(191) NULL,
    `folderId` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,
    `deletedById` VARCHAR(191) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PdfMarkup` (
    `id` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `revision` VARCHAR(191) NOT NULL DEFAULT '1',
    `page` INTEGER NOT NULL DEFAULT 1,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'CLOUD',
    `x` DOUBLE NOT NULL DEFAULT 0,
    `y` DOUBLE NOT NULL DEFAULT 0,
    `w` DOUBLE NOT NULL DEFAULT 0,
    `h` DOUBLE NOT NULL DEFAULT 0,
    `color` VARCHAR(16) NOT NULL DEFAULT '#be123c',
    `strokeWidth` INTEGER NOT NULL DEFAULT 2,
    `text` TEXT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deletedAt` DATETIME(3) NULL,

    INDEX `PdfMarkup_fileId_revision_idx`(`fileId`, `revision`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocflowPlan` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'preview',
    `payload` LONGTEXT NOT NULL,
    `result` LONGTEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,

    INDEX `DocflowPlan_projectId_actorId_kind_state_idx`(`projectId`, `actorId`, `kind`, `state`),
    INDEX `DocflowPlan_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Equipment` (
    `id` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `catalogClassId` VARCHAR(191) NULL,

    INDEX `Equipment_catalogClassId_idx`(`catalogClassId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Tag` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `identifier` TEXT NOT NULL,
    `brand` TEXT NULL,
    `department` TEXT NULL,
    `wbs` TEXT NULL,
    `fluid` TEXT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `equipmentId` VARCHAR(191) NULL,
    `metadata` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NULL,
    `codeKey` VARCHAR(191) NULL,
    `positionId` VARCHAR(191) NULL,
    `tagStatus` VARCHAR(191) NULL,
    `innerCode` VARCHAR(191) NULL,
    `projectCode` TEXT NULL,
    `tagInfo` TEXT NULL,

    INDEX `Tag_projectId_positionId_idx`(`projectId`, `positionId`),
    UNIQUE INDEX `Tag_projectId_codeKey_key`(`projectId`, `codeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagBook` (
    `projectId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `settings` LONGTEXT NOT NULL DEFAULT ('{}'),
    `dropped` LONGTEXT NULL,
    `undo` LONGTEXT NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedBy` VARCHAR(191) NULL,

    PRIMARY KEY (`projectId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EquipmentSystem` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name` TEXT NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL DEFAULT 'AHU',
    `fileName` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Monoblock` (
    `id` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `name` TEXT NOT NULL,
    `systemId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ComponentElement` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `itemCode` TEXT NOT NULL,
    `monoblockId` VARCHAR(191) NOT NULL,
    `specs` LONGTEXT NULL,
    `equipType` VARCHAR(191) NOT NULL DEFAULT 'ПРОЧЕЕ',
    `overrides` LONGTEXT NULL,
    `paramConflicts` LONGTEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `status` VARCHAR(191) NOT NULL DEFAULT 'OK',
    `hasConflict` BOOLEAN NOT NULL DEFAULT false,
    `conflictType` VARCHAR(191) NULL,
    `conflictLog` TEXT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `parentElementId` VARCHAR(191) NULL,
    `role` VARCHAR(191) NOT NULL DEFAULT 'БЛОК',
    `sourceKind` VARCHAR(191) NULL,
    `instanceNo` INTEGER NULL,
    `instanceCount` INTEGER NULL,
    `sourceOrder` INTEGER NOT NULL DEFAULT 0,
    `manual` BOOLEAN NOT NULL DEFAULT false,
    `createdById` VARCHAR(191) NULL,
    `tagNotes` TEXT NULL,
    `equipClass` TEXT NULL,
    `equipKind` VARCHAR(191) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EquipmentHistory` (
    `id` VARCHAR(191) NOT NULL,
    `elementId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `changedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `oldSpecs` LONGTEXT NULL,
    `newSpecs` LONGTEXT NULL,
    `changeType` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(191) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EquipmentXmlSource` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `tagId` VARCHAR(191) NOT NULL,
    `targetType` VARCHAR(191) NOT NULL,
    `systemId` VARCHAR(191) NULL,
    `elementId` VARCHAR(191) NOT NULL,
    `tagIdentifier` TEXT NOT NULL,
    `xmlTargetIdentity` VARCHAR(191) NULL,
    `revisionOrder` VARCHAR(191) NOT NULL DEFAULT 'alphabetical',
    `selectedRule` TEXT NOT NULL DEFAULT ('exact-tag'),
    `lastImportedRevision` VARCHAR(191) NULL,
    `lastImportedSha256` VARCHAR(191) NULL,
    `lastImportedAt` DATETIME(3) NULL,
    `lastReviewedRevision` VARCHAR(191) NULL,
    `lastReviewedSha256` VARCHAR(191) NULL,
    `lastReviewedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `EquipmentXmlSource_projectId_tagId_idx`(`projectId`, `tagId`),
    INDEX `EquipmentXmlSource_elementId_idx`(`elementId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EquipmentXmlCandidate` (
    `id` VARCHAR(191) NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `revision` TEXT NOT NULL,
    `fileName` TEXT NOT NULL,
    `sha256` VARCHAR(191) NOT NULL,
    `parsedSpecs` LONGTEXT NOT NULL,
    `changes` LONGTEXT NOT NULL,
    `decisions` LONGTEXT NOT NULL DEFAULT ('{}'),
    `decisionHistory` LONGTEXT NOT NULL DEFAULT ('[]'),
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `expectedVersion` INTEGER NOT NULL,
    `expectedVersions` LONGTEXT NOT NULL DEFAULT ('{}'),
    `uploadedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `EquipmentXmlCandidate_projectId_sourceId_status_idx`(`projectId`, `sourceId`, `status`),
    UNIQUE INDEX `EquipmentXmlCandidate_sourceId_sha256_key`(`sourceId`, `sha256`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EquipmentXmlApplication` (
    `id` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(191) NOT NULL,
    `candidateId` VARCHAR(191) NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `elementId` VARCHAR(191) NOT NULL,
    `oldSpecs` LONGTEXT NULL,
    `newSpecs` LONGTEXT NULL,
    `oldOverrides` LONGTEXT NULL,
    `newOverrides` LONGTEXT NULL,
    `oldVersion` INTEGER NOT NULL,
    `newVersion` INTEGER NOT NULL,
    `targetSnapshots` LONGTEXT NOT NULL DEFAULT ('[]'),
    `beforeDecisions` LONGTEXT NOT NULL,
    `afterDecisions` LONGTEXT NOT NULL,
    `beforeStatus` VARCHAR(191) NOT NULL,
    `afterStatus` VARCHAR(191) NOT NULL,
    `oldImportedRevision` VARCHAR(191) NULL,
    `oldImportedSha256` VARCHAR(191) NULL,
    `oldImportedAt` DATETIME(3) NULL,
    `newImportedRevision` VARCHAR(191) NULL,
    `newImportedSha256` VARCHAR(191) NULL,
    `newImportedAt` DATETIME(3) NULL,
    `oldReviewedRevision` VARCHAR(191) NULL,
    `oldReviewedSha256` VARCHAR(191) NULL,
    `oldReviewedAt` DATETIME(3) NULL,
    `newReviewedRevision` VARCHAR(191) NULL,
    `newReviewedSha256` VARCHAR(191) NULL,
    `newReviewedAt` DATETIME(3) NULL,
    `actorId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `EquipmentXmlApplication_batchId_key`(`batchId`),
    INDEX `EquipmentXmlApplication_sourceId_createdAt_idx`(`sourceId`, `createdAt`),
    INDEX `EquipmentXmlApplication_elementId_createdAt_idx`(`elementId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UserNote` (
    `id` VARCHAR(191) NOT NULL,
    `title` TEXT NOT NULL DEFAULT ('Новая заметка'),
    `ownerId` VARCHAR(191) NULL,
    `content` LONGTEXT NOT NULL,
    `color` VARCHAR(191) NOT NULL DEFAULT 'bg-amber-50 dark:bg-amber-950/20 border-amber-200',
    `equipmentId` VARCHAR(191) NULL,
    `groupName` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SystemChangeLog` (
    `id` VARCHAR(191) NOT NULL,
    `userName` TEXT NOT NULL,
    `userSymbol` TEXT NOT NULL,
    `description` TEXT NOT NULL,
    `targetRoute` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatGroup` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `type` VARCHAR(191) NOT NULL DEFAULT 'PROJECT',
    `description` TEXT NOT NULL DEFAULT (''),
    `color` VARCHAR(191) NOT NULL DEFAULT 'indigo',
    `ownerId` VARCHAR(191) NULL,
    `projectId` VARCHAR(191) NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'group',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatTopic` (
    `id` VARCHAR(191) NOT NULL,
    `groupId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `departmentId` VARCHAR(191) NULL,
    `requestId` VARCHAR(191) NULL,
    `requestNumber` INTEGER NULL,
    `title` TEXT NOT NULL,
    `hashtag` VARCHAR(255) NOT NULL,
    `visibility` VARCHAR(191) NOT NULL DEFAULT 'veza_only',
    `closedAt` DATETIME(3) NULL,
    `order` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatTopic_groupId_order_idx`(`groupId`, `order`),
    INDEX `ChatTopic_requestId_idx`(`requestId`),
    UNIQUE INDEX `ChatTopic_groupId_hashtag_key`(`groupId`, `hashtag`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatMessage` (
    `id` VARCHAR(191) NOT NULL,
    `content` LONGTEXT NOT NULL,
    `guideRequest` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `topicId` VARCHAR(191) NULL,
    `internal` BOOLEAN NOT NULL DEFAULT false,
    `senderId` VARCHAR(191) NOT NULL,
    `receiverId` VARCHAR(191) NULL,
    `chatGroupId` VARCHAR(191) NULL,
    `linkedElementId` VARCHAR(191) NULL,
    `linkedProjectId` VARCHAR(191) NULL,
    `replyToId` VARCHAR(191) NULL,
    `editedAt` DATETIME(3) NULL,
    `reactions` TEXT NULL,
    `pinned` BOOLEAN NOT NULL DEFAULT false,
    `forwardedFrom` TEXT NULL,
    `threadRootId` VARCHAR(191) NULL,
    `threadInFeed` BOOLEAN NOT NULL DEFAULT false,
    `deletedAt` DATETIME(3) NULL,
    `quoteText` TEXT NULL,

    INDEX `ChatMessage_threadRootId_idx`(`threadRootId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatAttachment` (
    `id` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(191) NOT NULL,
    `fileName` TEXT NOT NULL,
    `filePath` TEXT NOT NULL,
    `fileSize` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatRead` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `chatKey` VARCHAR(191) NOT NULL,
    `lastReadAt` DATETIME(3) NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatRead_chatKey_idx`(`chatKey`),
    UNIQUE INDEX `ChatRead_userId_chatKey_key`(`userId`, `chatKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatMemberSetting` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `chatKey` VARCHAR(191) NOT NULL,
    `pinnedAt` DATETIME(3) NULL,
    `muted` BOOLEAN NOT NULL DEFAULT false,
    `archived` BOOLEAN NOT NULL DEFAULT false,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ChatMemberSetting_userId_chatKey_key`(`userId`, `chatKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatFolder` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `rules` TEXT NOT NULL DEFAULT ('{}'),
    `order` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatFolder_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatDraft` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `chatKey` VARCHAR(191) NOT NULL,
    `text` TEXT NOT NULL DEFAULT (''),
    `replyToId` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ChatDraft_userId_chatKey_key`(`userId`, `chatKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatMention` (
    `id` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `groupId` VARCHAR(191) NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'user',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatMention_userId_createdAt_idx`(`userId`, `createdAt`),
    UNIQUE INDEX `ChatMention_messageId_userId_key`(`messageId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatHidden` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ChatHidden_userId_messageId_key`(`userId`, `messageId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChatTyping` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `chatKey` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatTyping_chatKey_at_idx`(`chatKey`, `at`),
    UNIQUE INDEX `ChatTyping_userId_chatKey_key`(`userId`, `chatKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UserShellState` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `part` VARCHAR(191) NOT NULL,
    `value` LONGTEXT NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `UserShellState_userId_part_key`(`userId`, `part`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AppSetting` (
    `id` VARCHAR(191) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `value` LONGTEXT NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `AppSetting_key_userId_key`(`key`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AppUpdate` (
    `id` VARCHAR(191) NOT NULL,
    `version` VARCHAR(191) NOT NULL,
    `changelog` TEXT NOT NULL,
    `fileUrl` TEXT NOT NULL,
    `generation` VARCHAR(191) NOT NULL DEFAULT '',
    `state` VARCHAR(191) NOT NULL DEFAULT 'legacy',
    `signature` TEXT NOT NULL DEFAULT (''),
    `size` INTEGER NOT NULL DEFAULT 0,
    `sha256` VARCHAR(191) NOT NULL DEFAULT '',
    `chunkCount` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `AppUpdate_version_key`(`version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Notification` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL DEFAULT 'СИСТЕМА',
    `title` TEXT NOT NULL,
    `body` TEXT NOT NULL DEFAULT (''),
    `targetRoute` TEXT NOT NULL DEFAULT (''),
    `isRead` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Notification_userId_isRead_idx`(`userId`, `isRead`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Role` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `description` TEXT NOT NULL DEFAULT (''),
    `color` VARCHAR(191) NOT NULL DEFAULT 'slate',
    `icon` VARCHAR(191) NOT NULL DEFAULT 'user',
    `level` INTEGER NOT NULL DEFAULT 50,
    `isSystem` BOOLEAN NOT NULL DEFAULT false,
    `permissions` TEXT NOT NULL DEFAULT ('{}'),
    `sortOrder` INTEGER NOT NULL DEFAULT 100,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Role_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `NoteShare` (
    `id` VARCHAR(191) NOT NULL,
    `noteId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `canEdit` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `NoteShare_userId_idx`(`userId`),
    UNIQUE INDEX `NoteShare_noteId_userId_key`(`noteId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocFormula` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `config` TEXT NOT NULL DEFAULT ('{}'),
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `updatedById` VARCHAR(191) NULL,

    INDEX `DocFormula_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailAccount` (
    `id` VARCHAR(191) NOT NULL,
    `scope` VARCHAR(191) NOT NULL DEFAULT 'PERSONAL',
    `ownerId` VARCHAR(191) NOT NULL DEFAULT '',
    `label` TEXT NOT NULL DEFAULT (''),
    `sortOrder` INTEGER NOT NULL DEFAULT 100,
    `email` TEXT NOT NULL,
    `displayName` TEXT NOT NULL DEFAULT (''),
    `imapHost` TEXT NOT NULL,
    `imapPort` INTEGER NOT NULL DEFAULT 993,
    `imapSecure` BOOLEAN NOT NULL DEFAULT true,
    `smtpHost` TEXT NOT NULL,
    `smtpPort` INTEGER NOT NULL DEFAULT 465,
    `smtpSecure` BOOLEAN NOT NULL DEFAULT true,
    `login` TEXT NOT NULL,
    `secret` TEXT NOT NULL,
    `secretNonce` VARCHAR(191) NOT NULL DEFAULT '',
    `syncDays` INTEGER NOT NULL DEFAULT 90,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `lastSyncAt` DATETIME(3) NULL,
    `lastError` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `MailAccount_ownerId_idx`(`ownerId`),
    INDEX `MailAccount_scope_idx`(`scope`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailFolder` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `path` VARCHAR(500) NOT NULL,
    `name` TEXT NOT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'CUSTOM',
    `uidValidity` VARCHAR(191) NOT NULL DEFAULT '',
    `lastUid` INTEGER NOT NULL DEFAULT 0,
    `unread` INTEGER NOT NULL DEFAULT 0,
    `total` INTEGER NOT NULL DEFAULT 0,
    `sortOrder` INTEGER NOT NULL DEFAULT 100,
    `syncedAt` DATETIME(3) NULL,

    INDEX `MailFolder_accountId_idx`(`accountId`),
    UNIQUE INDEX `MailFolder_accountId_path_key`(`accountId`, `path`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailMessage` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `folderId` VARCHAR(191) NOT NULL,
    `uid` INTEGER NOT NULL,
    `messageId` VARCHAR(191) NOT NULL DEFAULT '',
    `inReplyTo` TEXT NOT NULL DEFAULT (''),
    `refs` TEXT NOT NULL DEFAULT (''),
    `threadKey` VARCHAR(500) NOT NULL DEFAULT '',
    `fromName` TEXT NOT NULL DEFAULT (''),
    `fromAddr` TEXT NOT NULL DEFAULT (''),
    `toAddrs` TEXT NOT NULL DEFAULT (''),
    `ccAddrs` TEXT NOT NULL DEFAULT (''),
    `subject` TEXT NOT NULL DEFAULT (''),
    `snippet` TEXT NOT NULL DEFAULT (''),
    `sentAt` DATETIME(3) NOT NULL,
    `size` INTEGER NOT NULL DEFAULT 0,
    `seen` BOOLEAN NOT NULL DEFAULT false,
    `flagged` BOOLEAN NOT NULL DEFAULT false,
    `answered` BOOLEAN NOT NULL DEFAULT false,
    `draft` BOOLEAN NOT NULL DEFAULT false,
    `hasFiles` BOOLEAN NOT NULL DEFAULT false,
    `searchText` TEXT NOT NULL DEFAULT (''),
    `bodyText` LONGTEXT NULL,
    `bodyHtml` LONGTEXT NULL,
    `bodyAt` DATETIME(3) NULL,

    INDEX `MailMessage_accountId_threadKey_idx`(`accountId`, `threadKey`),
    INDEX `MailMessage_folderId_sentAt_idx`(`folderId`, `sentAt`),
    INDEX `MailMessage_accountId_seen_idx`(`accountId`, `seen`),
    UNIQUE INDEX `MailMessage_folderId_uid_key`(`folderId`, `uid`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailAttachment` (
    `id` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(191) NOT NULL,
    `partId` VARCHAR(191) NOT NULL DEFAULT '',
    `fileName` TEXT NOT NULL DEFAULT (''),
    `filePath` TEXT NOT NULL DEFAULT (''),
    `size` INTEGER NOT NULL DEFAULT 0,
    `mimeType` VARCHAR(191) NOT NULL DEFAULT '',
    `contentId` VARCHAR(191) NOT NULL DEFAULT '',
    `inline` BOOLEAN NOT NULL DEFAULT false,

    INDEX `MailAttachment_messageId_idx`(`messageId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailDraft` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `ownerId` VARCHAR(191) NOT NULL,
    `toAddrs` TEXT NOT NULL DEFAULT (''),
    `ccAddrs` TEXT NOT NULL DEFAULT (''),
    `bccAddrs` TEXT NOT NULL DEFAULT (''),
    `subject` TEXT NOT NULL DEFAULT (''),
    `bodyHtml` LONGTEXT NOT NULL DEFAULT (''),
    `inReplyToId` VARCHAR(191) NOT NULL DEFAULT '',
    `mode` VARCHAR(191) NOT NULL DEFAULT 'NEW',
    `files` TEXT NOT NULL DEFAULT ('[]'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `MailDraft_ownerId_idx`(`ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailSignature` (
    `id` VARCHAR(191) NOT NULL,
    `ownerId` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL DEFAULT '',
    `name` TEXT NOT NULL DEFAULT ('Подпись'),
    `html` LONGTEXT NOT NULL DEFAULT (''),
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `MailSignature_ownerId_idx`(`ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailSignatureImage` (
    `id` VARCHAR(191) NOT NULL,
    `ownerId` VARCHAR(191) NOT NULL,
    `fileName` TEXT NOT NULL DEFAULT (''),
    `filePath` TEXT NOT NULL DEFAULT (''),
    `mimeType` VARCHAR(191) NOT NULL DEFAULT '',
    `size` INTEGER NOT NULL DEFAULT 0,
    `width` INTEGER NOT NULL DEFAULT 0,
    `data` LONGBLOB NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MailSignatureImage_ownerId_idx`(`ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailSeenLocal` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `msgKey` VARCHAR(380) NOT NULL,
    `seenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MailSeenLocal_accountId_userId_idx`(`accountId`, `userId`),
    UNIQUE INDEX `MailSeenLocal_accountId_userId_msgKey_key`(`accountId`, `userId`, `msgKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailThreadState` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `threadKey` VARCHAR(500) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'NEW',
    `claimedById` VARCHAR(191) NOT NULL DEFAULT '',
    `claimedByName` TEXT NOT NULL DEFAULT (''),
    `claimedAt` DATETIME(3) NULL,
    `repliedById` VARCHAR(191) NOT NULL DEFAULT '',
    `repliedByName` TEXT NOT NULL DEFAULT (''),
    `repliedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `MailThreadState_accountId_status_idx`(`accountId`, `status`),
    UNIQUE INDEX `MailThreadState_accountId_threadKey_key`(`accountId`, `threadKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MailActivity` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `threadKey` VARCHAR(500) NOT NULL,
    `userId` VARCHAR(191) NOT NULL DEFAULT '',
    `userName` TEXT NOT NULL DEFAULT (''),
    `kind` VARCHAR(191) NOT NULL DEFAULT 'NOTE',
    `note` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MailActivity_accountId_threadKey_idx`(`accountId`, `threadKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TermEntry` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `ru` TEXT NOT NULL DEFAULT (''),
    `en` TEXT NOT NULL DEFAULT (''),
    `zh` TEXT NOT NULL DEFAULT (''),
    `note` TEXT NOT NULL DEFAULT (''),
    `source` VARCHAR(191) NOT NULL DEFAULT 'hand',
    `locked` BOOLEAN NOT NULL DEFAULT false,
    `authorId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `TermEntry_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TmUnit` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `fromLang` VARCHAR(191) NOT NULL DEFAULT 'ru',
    `toLang` VARCHAR(191) NOT NULL DEFAULT 'en',
    `srcKey` TEXT NOT NULL DEFAULT (''),
    `src` TEXT NOT NULL DEFAULT (''),
    `dst` TEXT NOT NULL DEFAULT (''),
    `origin` VARCHAR(191) NOT NULL DEFAULT 'hand',
    `docId` VARCHAR(191) NULL,
    `authorId` VARCHAR(191) NULL,
    `usedCount` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `TmUnit_fromLang_toLang_srcKey_idx`(`fromLang`, `toLang`, `srcKey`(191)),
    INDEX `TmUnit_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TransLink` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `sourceDocId` VARCHAR(191) NOT NULL,
    `targetDocId` VARCHAR(191) NOT NULL DEFAULT '',
    `mode` VARCHAR(191) NOT NULL DEFAULT 'file',
    `fingerprint` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `TransLink_projectId_idx`(`projectId`),
    INDEX `TransLink_sourceDocId_idx`(`sourceDocId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CalEvent` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'meeting',
    `title` TEXT NOT NULL DEFAULT (''),
    `description` TEXT NOT NULL DEFAULT (''),
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `allDay` BOOLEAN NOT NULL DEFAULT false,
    `rrule` TEXT NOT NULL DEFAULT (''),
    `place` TEXT NOT NULL DEFAULT (''),
    `joinUrl` TEXT NOT NULL DEFAULT (''),
    `createdBy` VARCHAR(191) NOT NULL DEFAULT '',
    `source` VARCHAR(191) NOT NULL DEFAULT 'hand',
    `sourceId` VARCHAR(191) NOT NULL DEFAULT '',
    `visibility` VARCHAR(191) NOT NULL DEFAULT 'project',
    `remindMin` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CalEvent_projectId_startsAt_idx`(`projectId`, `startsAt`),
    INDEX `CalEvent_createdBy_idx`(`createdBy`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CalGuest` (
    `id` VARCHAR(191) NOT NULL,
    `eventId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'invited',

    INDEX `CalGuest_userId_idx`(`userId`),
    UNIQUE INDEX `CalGuest_eventId_userId_key`(`eventId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProjectMember` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `addedBy` TEXT NOT NULL DEFAULT (''),
    `addedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ProjectMember_userId_idx`(`userId`),
    UNIQUE INDEX `ProjectMember_projectId_userId_key`(`projectId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Department` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `shortName` TEXT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'division',
    `city` TEXT NULL,
    `timezone` VARCHAR(191) NULL,
    `parentId` VARCHAR(191) NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdBy` TEXT NOT NULL DEFAULT (''),

    INDEX `Department_parentId_idx`(`parentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UserDepartmentHistory` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `fromId` VARCHAR(191) NULL,
    `toId` VARCHAR(191) NULL,
    `by` TEXT NOT NULL DEFAULT (''),
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `reason` TEXT NULL,
    `batchId` VARCHAR(191) NOT NULL DEFAULT '',

    INDEX `UserDepartmentHistory_userId_at_idx`(`userId`, `at`),
    INDEX `UserDepartmentHistory_batchId_idx`(`batchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AssistantChat` (
    `id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'assistant',
    `ownerId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL DEFAULT '',
    `title` TEXT NOT NULL DEFAULT (''),
    `preview` TEXT NOT NULL DEFAULT (''),
    `messages` LONGTEXT NOT NULL DEFAULT ('[]'),
    `search` LONGTEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `archivedAt` DATETIME(3) NULL,

    INDEX `AssistantChat_ownerId_projectId_idx`(`ownerId`, `projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GuideReply` (
    `id` VARCHAR(191) NOT NULL,
    `messageId` VARCHAR(191) NOT NULL,
    `requestMessageId` VARCHAR(191) NULL,
    `projectId` VARCHAR(191) NOT NULL DEFAULT '',
    `kind` VARCHAR(191) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `GuideReply_messageId_key`(`messageId`),
    UNIQUE INDEX `GuideReply_requestMessageId_key`(`requestMessageId`),
    INDEX `GuideReply_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Presence` (
    `userId` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Presence_at_idx`(`at`),
    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OpenRecord` (
    `id` VARCHAR(191) NOT NULL,
    `model` VARCHAR(191) NOT NULL,
    `recordId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `holderKey` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OpenRecord_holderKey_idx`(`holderKey`),
    INDEX `OpenRecord_at_idx`(`at`),
    UNIQUE INDEX `OpenRecord_model_recordId_holderKey_key`(`model`, `recordId`, `holderKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LiveEvent` (
    `seq` INTEGER NOT NULL AUTO_INCREMENT,
    `origin` VARCHAR(64) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `event` VARCHAR(64) NOT NULL,
    `payload` LONGTEXT NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`seq`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ChangeFeed` (
    `seq` INTEGER NOT NULL AUTO_INCREMENT,
    `projectId` VARCHAR(191) NULL,
    `model` VARCHAR(191) NOT NULL,
    `recordId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `userName` TEXT NOT NULL DEFAULT (''),
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChangeFeed_model_recordId_seq_idx`(`model`, `recordId`, `seq`),
    INDEX `ChangeFeed_projectId_seq_idx`(`projectId`, `seq`),
    INDEX `ChangeFeed_at_idx`(`at`),
    PRIMARY KEY (`seq`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AppUpdateChunk` (
    `id` VARCHAR(191) NOT NULL,
    `version` VARCHAR(191) NOT NULL,
    `idx` INTEGER NOT NULL,
    `data` LONGBLOB NOT NULL,

    INDEX `AppUpdateChunk_version_idx`(`version`),
    UNIQUE INDEX `AppUpdateChunk_version_idx_key`(`version`, `idx`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ActionLog` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL DEFAULT '',
    `userName` TEXT NOT NULL DEFAULT (''),
    `what` VARCHAR(191) NOT NULL DEFAULT '',
    `target` VARCHAR(191) NOT NULL DEFAULT '',
    `route` VARCHAR(191) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ActionLog_createdAt_idx`(`createdAt`),
    INDEX `ActionLog_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FileChunk` (
    `id` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `idx` INTEGER NOT NULL,
    `data` LONGBLOB NOT NULL,

    INDEX `FileChunk_fileId_idx`(`fileId`),
    UNIQUE INDEX `FileChunk_fileId_idx_key`(`fileId`, `idx`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FileVersion` (
    `id` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `size` INTEGER NOT NULL DEFAULT 0,
    `sha256` VARCHAR(191) NOT NULL DEFAULT '',
    `data` LONGBLOB NOT NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FileVersion_fileId_version_idx`(`fileId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OfficeDocumentRevision` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `parentRevisionId` VARCHAR(191) NULL,
    `revision` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL,
    `sha256` VARCHAR(191) NOT NULL,
    `sourceSha` VARCHAR(191) NOT NULL,
    `sourceKind` VARCHAR(191) NULL,
    `sourceRevision` VARCHAR(191) NULL,
    `schemaVersion` INTEGER NOT NULL DEFAULT 1,
    `data` LONGBLOB NOT NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OfficeDocumentRevision_fileId_status_idx`(`fileId`, `status`),
    UNIQUE INDEX `OfficeDocumentRevision_documentId_revision_status_key`(`documentId`, `revision`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PdfMarkupTransfer` (
    `markupId` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `sha256` VARCHAR(191) NOT NULL DEFAULT '',
    `transferredById` VARCHAR(191) NULL,
    `transferredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PdfMarkupTransfer_fileId_idx`(`fileId`),
    PRIMARY KEY (`markupId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OfficeBlock` (
    `id` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `query` LONGTEXT NOT NULL DEFAULT ('{}'),
    `layout` LONGTEXT NOT NULL DEFAULT ('{}'),
    `fingerprint` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `OfficeBlock_fileId_idx`(`fileId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackReport` (
    `id` VARCHAR(191) NOT NULL,
    `number` INTEGER NOT NULL,
    `authorId` VARCHAR(191) NOT NULL,
    `authorDisplayNameSnapshot` TEXT NOT NULL,
    `clientRequestId` VARCHAR(191) NOT NULL,
    `submitHash` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL DEFAULT 'BUG',
    `title` TEXT NOT NULL,
    `description` LONGTEXT NOT NULL,
    `reproductionJson` TEXT NOT NULL DEFAULT ('[]'),
    `expected` TEXT NOT NULL DEFAULT (''),
    `actual` TEXT NOT NULL DEFAULT (''),
    `benefit` TEXT NOT NULL DEFAULT (''),
    `frequency` VARCHAR(191) NOT NULL DEFAULT 'UNKNOWN',
    `impact` VARCHAR(191) NOT NULL DEFAULT 'NORMAL',
    `sectionKey` VARCHAR(191) NOT NULL DEFAULT '',
    `moduleId` VARCHAR(191) NULL,
    `moduleVersion` VARCHAR(191) NULL,
    `moduleChannel` VARCHAR(191) NULL,
    `moduleApiVersion` VARCHAR(191) NULL,
    `moduleDeveloper` TEXT NULL,
    `moduleDiagnosticsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `moduleForwarded` BOOLEAN NOT NULL DEFAULT false,
    `moduleKnown` BOOLEAN NOT NULL DEFAULT false,
    `moduleWorkaround` LONGTEXT NOT NULL DEFAULT (''),
    `projectId` VARCHAR(191) NULL,
    `incidentAt` DATETIME(3) NOT NULL,
    `submittedAt` DATETIME(3) NULL,
    `snapshotId` VARCHAR(191) NULL,
    `buildId` VARCHAR(191) NULL,
    `appVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `status` VARCHAR(191) NOT NULL DEFAULT 'NEW',
    `resumeStatus` VARCHAR(191) NULL,
    `priority` VARCHAR(191) NOT NULL DEFAULT 'P2',
    `assigneeId` VARCHAR(191) NULL,
    `resolution` TEXT NOT NULL DEFAULT (''),
    `resolvedVersion` VARCHAR(191) NULL,
    `duplicateOfId` VARCHAR(191) NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `closedAt` DATETIME(3) NULL,
    `firstResponseAt` DATETIME(3) NULL,
    `lastPublicAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastInternalAt` DATETIME(3) NULL,

    UNIQUE INDEX `FeedbackReport_number_key`(`number`),
    INDEX `FeedbackReport_authorId_createdAt_idx`(`authorId`, `createdAt`),
    INDEX `FeedbackReport_status_priority_createdAt_idx`(`status`, `priority`, `createdAt`),
    INDEX `FeedbackReport_assigneeId_status_idx`(`assigneeId`, `status`),
    INDEX `FeedbackReport_sectionKey_appVersion_idx`(`sectionKey`, `appVersion`),
    INDEX `FeedbackReport_duplicateOfId_idx`(`duplicateOfId`),
    UNIQUE INDEX `FeedbackReport_authorId_clientRequestId_key`(`authorId`, `clientRequestId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackCounter` (
    `key` VARCHAR(191) NOT NULL,
    `value` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackRateWindow` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `windowStart` DATETIME(3) NOT NULL,
    `count` INTEGER NOT NULL DEFAULT 0,

    INDEX `FeedbackRateWindow_windowStart_idx`(`windowStart`),
    UNIQUE INDEX `FeedbackRateWindow_actorId_kind_windowStart_key`(`actorId`, `kind`, `windowStart`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackComment` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `authorId` VARCHAR(191) NOT NULL,
    `clientRequestId` VARCHAR(191) NOT NULL,
    `visibility` VARCHAR(191) NOT NULL DEFAULT 'PUBLIC',
    `text` LONGTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `redactedAt` DATETIME(3) NULL,
    `redactionReason` TEXT NULL,

    INDEX `FeedbackComment_reportId_createdAt_idx`(`reportId`, `createdAt`),
    UNIQUE INDEX `FeedbackComment_authorId_clientRequestId_key`(`authorId`, `clientRequestId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackEvent` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `kind` VARCHAR(191) NOT NULL,
    `visibility` VARCHAR(191) NOT NULL DEFAULT 'PUBLIC',
    `revision` INTEGER NOT NULL,
    `dataJson` TEXT NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FeedbackEvent_reportId_createdAt_idx`(`reportId`, `createdAt`),
    UNIQUE INDEX `FeedbackEvent_reportId_revision_key`(`reportId`, `revision`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackUpload` (
    `id` VARCHAR(191) NOT NULL,
    `ownerId` VARCHAR(191) NOT NULL,
    `clientRequestId` VARCHAR(191) NOT NULL,
    `draftId` VARCHAR(191) NOT NULL DEFAULT '',
    `kind` VARCHAR(191) NOT NULL DEFAULT 'FILE',
    `originalName` TEXT NOT NULL,
    `verifiedMime` VARCHAR(191) NULL,
    `declaredBytes` INTEGER NOT NULL DEFAULT 0,
    `sha256` VARCHAR(191) NOT NULL,
    `chunkSize` INTEGER NOT NULL DEFAULT 0,
    `chunkCount` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revision` INTEGER NOT NULL DEFAULT 1,
    `reportId` VARCHAR(191) NULL,
    `processingLeaseUntil` DATETIME(3) NULL,
    `processingLeaseOwner` VARCHAR(191) NULL,

    INDEX `FeedbackUpload_status_expiresAt_idx`(`status`, `expiresAt`),
    INDEX `FeedbackUpload_reportId_idx`(`reportId`),
    UNIQUE INDEX `FeedbackUpload_ownerId_clientRequestId_key`(`ownerId`, `clientRequestId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackUploadChunk` (
    `id` VARCHAR(191) NOT NULL,
    `uploadId` VARCHAR(191) NOT NULL,
    `index` INTEGER NOT NULL,
    `sha256` VARCHAR(191) NOT NULL,
    `bytes` LONGBLOB NOT NULL,
    `byteLength` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FeedbackUploadChunk_uploadId_idx`(`uploadId`),
    UNIQUE INDEX `FeedbackUploadChunk_uploadId_index_key`(`uploadId`, `index`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackAttachment` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `uploadId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'FILE',
    `displayName` TEXT NOT NULL,
    `mime` TEXT NOT NULL DEFAULT ('application/octet-stream'),
    `byteLength` INTEGER NOT NULL DEFAULT 0,
    `sha256` VARCHAR(191) NOT NULL,
    `width` INTEGER NULL,
    `height` INTEGER NULL,
    `thumbnailOfId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NULL,
    `expiredAt` DATETIME(3) NULL,

    UNIQUE INDEX `FeedbackAttachment_uploadId_key`(`uploadId`),
    INDEX `FeedbackAttachment_reportId_idx`(`reportId`),
    INDEX `FeedbackAttachment_thumbnailOfId_idx`(`thumbnailOfId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackDiagnosticBundle` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `attachmentId` VARCHAR(191) NOT NULL,
    `manifestJson` TEXT NOT NULL DEFAULT ('{}'),
    `summaryJson` TEXT NOT NULL DEFAULT ('{}'),
    `fingerprint` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `state` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `snapshotId` VARCHAR(191) NULL,
    `schemaVer` INTEGER NOT NULL DEFAULT 1,
    `buildId` VARCHAR(191) NULL,
    `sessionId` VARCHAR(191) NULL,
    `attempt` INTEGER NOT NULL DEFAULT 0,
    `availableAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `leaseUntil` DATETIME(3) NULL,
    `leaseOwner` VARCHAR(191) NULL,

    UNIQUE INDEX `FeedbackDiagnosticBundle_attachmentId_key`(`attachmentId`),
    INDEX `FeedbackDiagnosticBundle_reportId_idx`(`reportId`),
    INDEX `FeedbackDiagnosticBundle_state_availableAt_idx`(`state`, `availableAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackReadState` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `lastPublicRevision` INTEGER NOT NULL DEFAULT 0,
    `lastInternalRevision` INTEGER NOT NULL DEFAULT 0,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FeedbackReadState_userId_idx`(`userId`),
    UNIQUE INDEX `FeedbackReadState_reportId_userId_key`(`reportId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackMutationReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `clientRequestId` VARCHAR(191) NOT NULL,
    `requestHash` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `resultRevision` INTEGER NOT NULL DEFAULT 0,
    `resultJson` TEXT NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FeedbackMutationReceipt_createdAt_idx`(`createdAt`),
    UNIQUE INDEX `FeedbackMutationReceipt_actorId_clientRequestId_key`(`actorId`, `clientRequestId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OpReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `opId` VARCHAR(191) NOT NULL,
    `requestHash` VARCHAR(191) NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `status` INTEGER NOT NULL DEFAULT 0,
    `body` LONGTEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OpReceipt_createdAt_idx`(`createdAt`),
    UNIQUE INDEX `OpReceipt_actorId_opId_key`(`actorId`, `opId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackOutbox` (
    `id` VARCHAR(191) NOT NULL,
    `dedupeKey` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `recipientId` VARCHAR(191) NOT NULL,
    `publicRevision` INTEGER NOT NULL DEFAULT 0,
    `kind` VARCHAR(191) NOT NULL,
    `payloadJson` TEXT NOT NULL DEFAULT ('{}'),
    `state` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `attempt` INTEGER NOT NULL DEFAULT 0,
    `availableAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `leaseUntil` DATETIME(3) NULL,
    `leaseOwner` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `FeedbackOutbox_dedupeKey_key`(`dedupeKey`),
    INDEX `FeedbackOutbox_state_availableAt_idx`(`state`, `availableAt`),
    INDEX `FeedbackOutbox_reportId_idx`(`reportId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `FeedbackChange` (
    `id` VARCHAR(191) NOT NULL,
    `reportId` VARCHAR(191) NOT NULL,
    `revision` INTEGER NOT NULL,
    `visibility` VARCHAR(191) NOT NULL DEFAULT 'PUBLIC',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `FeedbackChange_createdAt_idx`(`createdAt`),
    UNIQUE INDEX `FeedbackChange_reportId_revision_key`(`reportId`, `revision`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TableTemplate` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `scope` VARCHAR(191) NOT NULL DEFAULT 'SHARED',
    `ownerId` VARCHAR(191) NULL,
    `grain` VARCHAR(191) NOT NULL DEFAULT 'tag',
    `columnsJson` LONGTEXT NOT NULL DEFAULT ('[]'),
    `filtersJson` LONGTEXT NOT NULL DEFAULT ('[]'),
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `TableTemplate_scope_ownerId_idx`(`scope`, `ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EquipmentViewTemplate` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `scope` VARCHAR(191) NOT NULL DEFAULT 'SHARED',
    `ownerId` VARCHAR(191) NULL,
    `role` VARCHAR(191) NOT NULL DEFAULT '',
    `fieldsJson` LONGTEXT NOT NULL DEFAULT ('[]'),
    `specJson` LONGTEXT NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `EquipmentViewTemplate_scope_ownerId_idx`(`scope`, `ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ImportBatch` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL,
    `title` TEXT NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'RUNNING',
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ImportBatch_projectId_createdAt_idx`(`projectId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ImportJob` (
    `id` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL,
    `fileName` TEXT NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'QUEUED',
    `payloadJson` LONGTEXT NOT NULL,
    `summaryJson` LONGTEXT NULL,
    `error` TEXT NULL,
    `attempt` INTEGER NOT NULL DEFAULT 0,
    `availableAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `leaseUntil` DATETIME(3) NULL,
    `leaseOwner` VARCHAR(191) NULL,
    `idemKey` VARCHAR(191) NOT NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ImportJob_idemKey_key`(`idemKey`),
    INDEX `ImportJob_state_availableAt_idx`(`state`, `availableAt`),
    INDEX `ImportJob_batchId_idx`(`batchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProjectTagPolicy` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `policyJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `version` INTEGER NOT NULL DEFAULT 1,
    `updatedById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ProjectTagPolicy_projectId_key`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagChange` (
    `id` VARCHAR(191) NOT NULL,
    `tagId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `userId` VARCHAR(191) NULL,
    `source` VARCHAR(191) NOT NULL DEFAULT '',
    `kind` VARCHAR(191) NOT NULL,
    `field` TEXT NOT NULL DEFAULT (''),
    `before` TEXT NULL,
    `after` TEXT NULL,

    INDEX `TagChange_tagId_at_idx`(`tagId`, `at`),
    INDEX `TagChange_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogClass` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `dataJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `sort` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CatalogClass_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogManufacturer` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `dataJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogFamily` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `basedOnFamilyId` VARCHAR(191) NULL,
    `basedOnRevision` VARCHAR(191) NULL,
    `baseDataJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `overridesJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `classId` VARCHAR(191) NOT NULL,
    `manufacturerId` VARCHAR(191) NOT NULL,
    `code` TEXT NOT NULL,
    `dataJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `status` VARCHAR(191) NOT NULL DEFAULT 'draft',
    `seedVersion` INTEGER NOT NULL DEFAULT 0,
    `edited` BOOLEAN NOT NULL DEFAULT false,
    `sort` INTEGER NOT NULL DEFAULT 0,
    `updatedById` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CatalogFamily_projectId_idx`(`projectId`),
    INDEX `CatalogFamily_classId_idx`(`classId`),
    UNIQUE INDEX `CatalogFamily_projectId_basedOnFamilyId_key`(`projectId`, `basedOnFamilyId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogComponent` (
    `id` VARCHAR(191) NOT NULL,
    `classId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'other',
    `code` TEXT NOT NULL,
    `dataJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CatalogComponent_classId_idx`(`classId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogTagRule` (
    `id` VARCHAR(191) NOT NULL,
    `classId` VARCHAR(191) NOT NULL,
    `code` TEXT NOT NULL,
    `dataJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CatalogTagRule_classId_idx`(`classId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogLearn` (
    `id` VARCHAR(191) NOT NULL,
    `classId` VARCHAR(191) NOT NULL,
    `signature` TEXT NOT NULL,
    `familyId` VARCHAR(191) NOT NULL,
    `valuesJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `count` INTEGER NOT NULL DEFAULT 1,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CatalogLearn_classId_signature_idx`(`classId`, `signature`(191)),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogRevision` (
    `id` VARCHAR(191) NOT NULL,
    `entity` VARCHAR(191) NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `action` TEXT NOT NULL DEFAULT ('update'),
    `snapshotJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `userId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CatalogRevision_entity_entityId_idx`(`entity`, `entityId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BlankTemplate` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `classId` VARCHAR(191) NULL,
    `scope` VARCHAR(191) NOT NULL DEFAULT 'SHARED',
    `ownerId` VARCHAR(191) NULL,
    `layoutJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `BlankTemplate_scope_ownerId_idx`(`scope`, `ownerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ImportProfile` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `signature` TEXT NOT NULL,
    `mappingJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ImportProfile_signature_idx`(`signature`(191)),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SelectionList` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `classId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL DEFAULT ('Ведомость'),
    `headerJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `orderNosJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `templateId` VARCHAR(191) NULL,
    `lang` VARCHAR(191) NOT NULL DEFAULT 'ru',
    `createdById` VARCHAR(191) NULL,
    `updatedById` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SelectionList_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SelectionItem` (
    `id` VARCHAR(191) NOT NULL,
    `listId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `dataJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `tagsText` TEXT NOT NULL DEFAULT (''),
    `familyId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'draft',
    `sort` INTEGER NOT NULL DEFAULT 0,
    `updatedById` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SelectionItem_listId_idx`(`listId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SelectionIssue` (
    `id` VARCHAR(191) NOT NULL,
    `listId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `rev` VARCHAR(191) NOT NULL,
    `date` TEXT NOT NULL DEFAULT (''),
    `reason` TEXT NOT NULL DEFAULT (''),
    `prepared` TEXT NOT NULL DEFAULT (''),
    `checked` TEXT NOT NULL DEFAULT (''),
    `approved` TEXT NOT NULL DEFAULT (''),
    `snapshotJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `diffText` LONGTEXT NOT NULL DEFAULT (''),
    `fileId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SelectionIssue_listId_idx`(`listId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SelectionBatch` (
    `id` VARCHAR(191) NOT NULL,
    `listId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `title` TEXT NOT NULL,
    `beforeJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `undone` BOOLEAN NOT NULL DEFAULT false,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SelectionBatch_listId_idx`(`listId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OfficeSession` (
    `fileId` VARCHAR(191) NOT NULL,
    `app` VARCHAR(191) NOT NULL DEFAULT '',
    `key` TEXT NOT NULL,
    `baseData` LONGBLOB NULL,
    `baseSha` VARCHAR(191) NOT NULL DEFAULT '',
    `savedSha` VARCHAR(191) NOT NULL DEFAULT '',
    `savedSeq` INTEGER NOT NULL DEFAULT 0,
    `lastSeq` INTEGER NOT NULL DEFAULT 0,
    `dataSeq` INTEGER NOT NULL DEFAULT 0,
    `seeded` BOOLEAN NOT NULL DEFAULT false,
    `seederSocket` VARCHAR(191) NULL,
    `seederAt` DATETIME(3) NULL,
    `snapshot` LONGBLOB NULL,
    `snapshotSeq` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OfficeSession_updatedAt_idx`(`updatedAt`),
    PRIMARY KEY (`fileId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OfficeEvent` (
    `id` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `seq` INTEGER NOT NULL,
    `sessionKey` VARCHAR(191) NOT NULL DEFAULT '',
    `kind` VARCHAR(191) NOT NULL,
    `fromSocket` VARCHAR(191) NULL,
    `fromServer` VARCHAR(191) NOT NULL DEFAULT '',
    `toSocket` VARCHAR(191) NULL,
    `data` LONGBLOB NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OfficeEvent_createdAt_idx`(`createdAt`),
    UNIQUE INDEX `OfficeEvent_fileId_seq_key`(`fileId`, `seq`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OfficePeer` (
    `socketId` VARCHAR(191) NOT NULL,
    `fileId` VARCHAR(191) NOT NULL,
    `serverId` VARCHAR(191) NOT NULL,
    `clientId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL DEFAULT (''),
    `color` VARCHAR(191) NOT NULL DEFAULT '',
    `mayWrite` BOOLEAN NOT NULL DEFAULT false,
    `app` VARCHAR(191) NOT NULL DEFAULT '',
    `since` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `beatAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OfficePeer_fileId_idx`(`fileId`),
    INDEX `OfficePeer_serverId_idx`(`serverId`),
    PRIMARY KEY (`socketId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OfficeHolder` (
    `fileId` VARCHAR(191) NOT NULL,
    `collab` BOOLEAN NOT NULL DEFAULT false,
    `freed` BOOLEAN NOT NULL DEFAULT false,
    `socketId` VARCHAR(191) NOT NULL DEFAULT '',
    `clientId` VARCHAR(191) NOT NULL DEFAULT '',
    `userId` VARCHAR(191) NOT NULL DEFAULT '',
    `name` TEXT NOT NULL DEFAULT (''),
    `color` VARCHAR(191) NOT NULL DEFAULT '',
    `lostAt` DATETIME(3) NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`fileId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `E3Project` (
    `id` VARCHAR(191) NOT NULL,
    `fluxProjectId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL DEFAULT (''),
    `path` TEXT NOT NULL DEFAULT (''),
    `e3Version` VARCHAR(191) NOT NULL DEFAULT '',
    `partsDb` TEXT NOT NULL DEFAULT (''),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `E3Project_fluxProjectId_idx`(`fluxProjectId`),
    UNIQUE INDEX `E3Project_fluxProjectId_key_key`(`fluxProjectId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `E3Export` (
    `id` VARCHAR(191) NOT NULL,
    `e3ProjectId` VARCHAR(191) NOT NULL,
    `sheet` TEXT NOT NULL DEFAULT (''),
    `by` TEXT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `state` VARCHAR(191) NOT NULL DEFAULT 'PLANNED',
    `classifierVersion` INTEGER NOT NULL DEFAULT 0,
    `profileJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `planJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `journalJson` LONGTEXT NOT NULL DEFAULT ('[]'),
    `reportJson` LONGTEXT NOT NULL DEFAULT ('{}'),

    INDEX `E3Export_e3ProjectId_idx`(`e3ProjectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `E3Binding` (
    `id` VARCHAR(191) NOT NULL,
    `e3ProjectId` VARCHAR(191) NOT NULL,
    `elementId` VARCHAR(191) NOT NULL,
    `solutionId` VARCHAR(191) NOT NULL DEFAULT '',
    `answersJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `manualSolution` BOOLEAN NOT NULL DEFAULT false,
    `designation` TEXT NOT NULL DEFAULT (''),
    `sheet` TEXT NOT NULL DEFAULT (''),
    `x` DOUBLE NOT NULL DEFAULT 0,
    `y` DOUBLE NOT NULL DEFAULT 0,
    `rotation` DOUBLE NOT NULL DEFAULT 0,
    `sentVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `sentAttrsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `overridesJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `state` VARCHAR(191) NOT NULL DEFAULT 'PLACED',
    `lastExportId` VARCHAR(191) NOT NULL DEFAULT '',
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `E3Binding_e3ProjectId_idx`(`e3ProjectId`),
    UNIQUE INDEX `E3Binding_e3ProjectId_elementId_key`(`e3ProjectId`, `elementId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleRequest` (
    `id` VARCHAR(191) NOT NULL,
    `moduleId` VARCHAR(191) NOT NULL,
    `version` VARCHAR(191) NOT NULL,
    `signature` LONGTEXT NOT NULL,
    `signatureHash` VARCHAR(191) NOT NULL,
    `authorKey` VARCHAR(191) NOT NULL,
    `authorId` VARCHAR(191) NOT NULL DEFAULT '',
    `byOwner` BOOLEAN NOT NULL DEFAULT false,
    `parentId` VARCHAR(191) NULL,
    `baseRelease` TEXT NULL,
    `size` INTEGER NOT NULL,
    `sha256` VARCHAR(191) NOT NULL,
    `chunkCount` INTEGER NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `review` LONGTEXT NOT NULL DEFAULT (''),
    `decidedBy` TEXT NOT NULL DEFAULT (''),
    `decidedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ModuleRequest_signatureHash_key`(`signatureHash`),
    INDEX `ModuleRequest_moduleId_idx`(`moduleId`),
    INDEX `ModuleRequest_state_idx`(`state`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleRelease` (
    `id` VARCHAR(191) NOT NULL,
    `moduleId` VARCHAR(191) NOT NULL,
    `version` VARCHAR(191) NOT NULL,
    `channel` VARCHAR(191) NOT NULL DEFAULT 'production',
    `signature` LONGTEXT NOT NULL,
    `requestId` VARCHAR(191) NOT NULL,
    `blobId` VARCHAR(191) NOT NULL,
    `size` INTEGER NOT NULL,
    `sha256` VARCHAR(191) NOT NULL,
    `chunkCount` INTEGER NOT NULL,
    `state` VARCHAR(191) NOT NULL DEFAULT 'published',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ModuleRelease_moduleId_idx`(`moduleId`),
    UNIQUE INDEX `ModuleRelease_moduleId_version_key`(`moduleId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleChunk` (
    `id` VARCHAR(191) NOT NULL,
    `blobId` VARCHAR(191) NOT NULL,
    `idx` INTEGER NOT NULL,
    `data` LONGBLOB NOT NULL,

    INDEX `ModuleChunk_blobId_idx`(`blobId`),
    UNIQUE INDEX `ModuleChunk_blobId_idx_key`(`blobId`, `idx`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleCertificate` (
    `id` VARCHAR(191) NOT NULL,
    `keyHex` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL DEFAULT (''),
    `signature` LONGTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ModuleCertificate_keyHex_key`(`keyHex`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleRevocation` (
    `id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `target` VARCHAR(191) NOT NULL,
    `reason` LONGTEXT NOT NULL DEFAULT (''),
    `signature` LONGTEXT NOT NULL,
    `signatureHash` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ModuleRevocation_signatureHash_key`(`signatureHash`),
    INDEX `ModuleRevocation_target_idx`(`target`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleChannelPin` (
    `id` VARCHAR(191) NOT NULL,
    `moduleId` VARCHAR(191) NOT NULL,
    `channel` VARCHAR(191) NOT NULL,
    `version` VARCHAR(191) NOT NULL DEFAULT '',
    `reason` LONGTEXT NOT NULL DEFAULT (''),
    `signature` LONGTEXT NOT NULL,
    `signatureHash` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ModuleChannelPin_signatureHash_key`(`signatureHash`),
    INDEX `ModuleChannelPin_moduleId_channel_idx`(`moduleId`, `channel`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleStoreEntry` (
    `id` VARCHAR(191) NOT NULL,
    `moduleId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `deprecated` BOOLEAN NOT NULL DEFAULT false,
    `pinVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `pinRoles` LONGTEXT NOT NULL DEFAULT ('[]'),
    `requiredRoles` LONGTEXT NOT NULL DEFAULT ('[]'),
    `requiredVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `note` LONGTEXT NOT NULL DEFAULT (''),
    `updatedBy` TEXT NOT NULL DEFAULT (''),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ModuleStoreEntry_moduleId_key`(`moduleId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleInstall` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `moduleId` VARCHAR(191) NOT NULL,
    `version` VARCHAR(191) NOT NULL,
    `source` VARCHAR(191) NOT NULL DEFAULT 'user',
    `autoUpdate` TEXT NOT NULL DEFAULT (''),
    `installedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ModuleInstall_moduleId_idx`(`moduleId`),
    UNIQUE INDEX `ModuleInstall_userId_moduleId_key`(`userId`, `moduleId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleJournal` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `userName` TEXT NOT NULL DEFAULT (''),
    `moduleId` VARCHAR(191) NOT NULL,
    `version` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL,
    `level` VARCHAR(191) NOT NULL,
    `event` TEXT NOT NULL,
    `detail` VARCHAR(255) NOT NULL DEFAULT '',
    `outcome` TEXT NOT NULL DEFAULT (''),
    `ms` INTEGER NOT NULL DEFAULT 0,
    `bytesIn` INTEGER NOT NULL DEFAULT 0,
    `bytesOut` INTEGER NOT NULL DEFAULT 0,
    `at` DATETIME(3) NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ModuleJournal_moduleId_at_idx`(`moduleId`, `at`),
    INDEX `ModuleJournal_userId_at_idx`(`userId`, `at`),
    INDEX `ModuleJournal_at_idx`(`at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleStoreLog` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `userName` TEXT NOT NULL DEFAULT (''),
    `moduleId` VARCHAR(191) NOT NULL,
    `action` TEXT NOT NULL,
    `fromVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `toVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `detail` LONGTEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ModuleStoreLog_moduleId_createdAt_idx`(`moduleId`, `createdAt`),
    INDEX `ModuleStoreLog_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ModuleReview` (
    `id` VARCHAR(191) NOT NULL,
    `moduleId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `userName` TEXT NOT NULL DEFAULT (''),
    `rating` INTEGER NOT NULL,
    `text` LONGTEXT NOT NULL DEFAULT (''),
    `version` VARCHAR(191) NOT NULL DEFAULT '',
    `reports` INTEGER NOT NULL DEFAULT 0,
    `hidden` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ModuleReview_moduleId_idx`(`moduleId`),
    UNIQUE INDEX `ModuleReview_moduleId_userId_key`(`moduleId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagScheme` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `objectType` VARCHAR(191) NOT NULL DEFAULT '',
    `extendsId` VARCHAR(191) NULL,
    `extendsVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `overlayJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `archived` BOOLEAN NOT NULL DEFAULT false,
    `rev` INTEGER NOT NULL DEFAULT 1,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagScheme_projectId_idx`(`projectId`),
    UNIQUE INDEX `TagScheme_projectId_code_key`(`projectId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagSchemeVersion` (
    `id` VARCHAR(191) NOT NULL,
    `schemeId` VARCHAR(191) NOT NULL,
    `version` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'draft',
    `definitionJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `changelog` TEXT NOT NULL DEFAULT (''),
    `approvalRef` TEXT NOT NULL DEFAULT (''),
    `checksum` TEXT NOT NULL DEFAULT (''),
    `rev` INTEGER NOT NULL DEFAULT 1,
    `createdById` VARCHAR(191) NULL,
    `publishedById` VARCHAR(191) NULL,
    `publishedAt` DATETIME(3) NULL,
    `lastEditedById` VARCHAR(191) NULL,
    `submittedById` VARCHAR(191) NULL,
    `submittedAt` DATETIME(3) NULL,
    `reviewNote` TEXT NOT NULL DEFAULT (''),
    `reviewedById` VARCHAR(191) NULL,
    `reviewedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagSchemeVersion_schemeId_status_idx`(`schemeId`, `status`),
    UNIQUE INDEX `TagSchemeVersion_schemeId_version_key`(`schemeId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagSettings` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `fourEyes` BOOLEAN NOT NULL DEFAULT false,
    `tagBoxes` BOOLEAN NOT NULL DEFAULT false,
    `tagLights` BOOLEAN NOT NULL DEFAULT false,
    `nuclear` BOOLEAN NOT NULL DEFAULT false,
    `drainage` BOOLEAN NOT NULL DEFAULT false,
    `rev` INTEGER NOT NULL DEFAULT 1,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TagSettings_projectId_key`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagDict` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `external` BOOLEAN NOT NULL DEFAULT false,
    `rev` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagDict_projectId_idx`(`projectId`),
    UNIQUE INDEX `TagDict_projectId_code_key`(`projectId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagDictItem` (
    `id` VARCHAR(191) NOT NULL,
    `dictId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL DEFAULT (''),
    `nameEn` TEXT NOT NULL DEFAULT (''),
    `parentCode` TEXT NOT NULL DEFAULT (''),
    `groupName` TEXT NOT NULL DEFAULT (''),
    `validFrom` TEXT NOT NULL DEFAULT (''),
    `validTo` TEXT NOT NULL DEFAULT (''),
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `aliasesJson` LONGTEXT NOT NULL DEFAULT ('[]'),
    `replacedBy` TEXT NOT NULL DEFAULT (''),
    `sort` INTEGER NOT NULL DEFAULT 0,

    INDEX `TagDictItem_dictId_idx`(`dictId`),
    UNIQUE INDEX `TagDictItem_dictId_code_key`(`dictId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagBinding` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `objectType` VARCHAR(191) NOT NULL,
    `discipline` VARCHAR(191) NOT NULL DEFAULT '',
    `schemeId` VARCHAR(191) NOT NULL,
    `pinnedVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `isDefault` BOOLEAN NOT NULL DEFAULT false,

    INDEX `TagBinding_projectId_idx`(`projectId`),
    UNIQUE INDEX `TagBinding_projectId_objectType_discipline_key`(`projectId`, `objectType`, `discipline`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagSandboxItem` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `objectType` VARCHAR(191) NOT NULL DEFAULT '',
    `schemeId` VARCHAR(191) NULL,
    `schemeVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `attrsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `valuesJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `tag` TEXT NOT NULL DEFAULT (''),
    `tagKey` VARCHAR(191) NOT NULL DEFAULT '',
    `parentId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `overrideJson` LONGTEXT NOT NULL DEFAULT (''),
    `docs` INTEGER NOT NULL DEFAULT 0,
    `rev` INTEGER NOT NULL DEFAULT 1,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagSandboxItem_projectId_idx`(`projectId`),
    INDEX `TagSandboxItem_projectId_tagKey_idx`(`projectId`, `tagKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagAlias` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `source` VARCHAR(191) NOT NULL DEFAULT 'sandbox',
    `itemId` VARCHAR(191) NOT NULL,
    `oldCode` TEXT NOT NULL,
    `oldKey` VARCHAR(191) NOT NULL,
    `newCode` TEXT NOT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'renamed',
    `migrationId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagAlias_projectId_oldKey_idx`(`projectId`, `oldKey`),
    INDEX `TagAlias_itemId_idx`(`itemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagCounter` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `scopeKey` VARCHAR(191) NOT NULL,
    `next` INTEGER NOT NULL DEFAULT 1,
    `reservedJson` LONGTEXT NOT NULL DEFAULT ('[]'),
    `rev` INTEGER NOT NULL DEFAULT 1,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TagCounter_projectId_scopeKey_key`(`projectId`, `scopeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagMigration` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `schemeId` VARCHAR(191) NOT NULL,
    `fromVersion` VARCHAR(191) NOT NULL,
    `toVersion` VARCHAR(191) NOT NULL,
    `source` VARCHAR(191) NOT NULL DEFAULT 'sandbox',
    `status` VARCHAR(191) NOT NULL DEFAULT 'planned',
    `optionsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `planJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `summaryJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `createdById` VARCHAR(191) NULL,
    `appliedById` VARCHAR(191) NULL,
    `appliedAt` DATETIME(3) NULL,
    `rolledBackAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagMigration_projectId_createdAt_idx`(`projectId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagHistory` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `userId` VARCHAR(191) NULL,
    `userName` TEXT NOT NULL DEFAULT (''),
    `kind` VARCHAR(191) NOT NULL,
    `beforeJson` LONGTEXT NOT NULL DEFAULT (''),
    `afterJson` LONGTEXT NOT NULL DEFAULT (''),
    `reason` TEXT NOT NULL DEFAULT (''),
    `migrationId` VARCHAR(191) NULL,

    INDEX `TagHistory_itemId_at_idx`(`itemId`, `at`),
    INDEX `TagHistory_projectId_at_idx`(`projectId`, `at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagClassCode` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `rule` TEXT NOT NULL,
    `name` TEXT NOT NULL,
    `level` VARCHAR(191) NOT NULL DEFAULT 'aggregate',
    `tagged` BOOLEAN NOT NULL DEFAULT true,
    `matchJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `mapJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `replacedBy` TEXT NOT NULL DEFAULT (''),
    `note` TEXT NOT NULL DEFAULT (''),
    `sort` INTEGER NOT NULL DEFAULT 0,
    `rev` INTEGER NOT NULL DEFAULT 1,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TagClassCode_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagKipRule` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `ownerClass` TEXT NOT NULL DEFAULT (''),
    `ownerKind` VARCHAR(191) NOT NULL DEFAULT '',
    `ownerUnder` TEXT NOT NULL DEFAULT (''),
    `kipCode` TEXT NOT NULL,
    `purpose` TEXT NOT NULL,
    `place` TEXT NOT NULL DEFAULT (''),
    `required` BOOLEAN NOT NULL DEFAULT false,
    `requiredWhen` TEXT NOT NULL DEFAULT (''),
    `projectWhen` TEXT NOT NULL DEFAULT (''),
    `airPos` TEXT NOT NULL DEFAULT (''),
    `why` LONGTEXT NOT NULL DEFAULT (''),
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `sort` INTEGER NOT NULL DEFAULT 0,
    `rev` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TagKipRule_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagPosition` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `level` VARCHAR(191) NOT NULL,
    `unitNo` INTEGER NOT NULL,
    `classCode` TEXT NOT NULL DEFAULT (''),
    `seq` INTEGER NOT NULL DEFAULT 0,
    `parentId` VARCHAR(191) NULL,
    `code` TEXT NOT NULL,
    `codeKey` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'draft',
    `source` VARCHAR(191) NOT NULL DEFAULT 'manual',
    `systemId` VARCHAR(191) NULL,
    `elementId` VARCHAR(191) NULL,
    `tagId` VARCHAR(191) NULL,
    `name` TEXT NOT NULL DEFAULT (''),
    `airOrder` INTEGER NOT NULL DEFAULT 0,
    `line` TEXT NOT NULL DEFAULT (''),
    `attrsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `paramsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `paramsPrint` TEXT NOT NULL DEFAULT (''),
    `projectTag` TEXT NOT NULL DEFAULT (''),
    `approvedAt` DATETIME(3) NULL,
    `approvedById` VARCHAR(191) NULL,
    `approvedByName` TEXT NOT NULL DEFAULT (''),
    `issuedAt` DATETIME(3) NULL,
    `voidAt` DATETIME(3) NULL,
    `voidReason` TEXT NOT NULL DEFAULT (''),
    `createdById` VARCHAR(191) NULL,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `rev` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagPosition_projectId_unitNo_idx`(`projectId`, `unitNo`),
    INDEX `TagPosition_elementId_idx`(`elementId`),
    UNIQUE INDEX `TagPosition_projectId_codeKey_key`(`projectId`, `codeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagDesignation` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `positionId` VARCHAR(191) NOT NULL,
    `scheme` TEXT NOT NULL,
    `value` TEXT NOT NULL,
    `valueNorm` TEXT NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'confirmed',
    `uniqueKey` VARCHAR(191) NULL,
    `batchId` VARCHAR(191) NULL,
    `note` TEXT NOT NULL DEFAULT (''),
    `createdById` VARCHAR(191) NULL,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `validTo` DATETIME(3) NULL,
    `importRowId` VARCHAR(191) NULL,
    `registryId` VARCHAR(191) NULL,
    `sourcesJson` TEXT NOT NULL DEFAULT ('[]'),

    INDEX `TagDesignation_positionId_idx`(`positionId`),
    INDEX `TagDesignation_batchId_idx`(`batchId`),
    UNIQUE INDEX `TagDesignation_projectId_uniqueKey_key`(`projectId`, `uniqueKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagIssueBatch` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `external` BOOLEAN NOT NULL DEFAULT true,
    `target` TEXT NOT NULL DEFAULT (''),
    `docRef` TEXT NOT NULL DEFAULT (''),
    `total` INTEGER NOT NULL DEFAULT 0,
    `drafts` INTEGER NOT NULL DEFAULT 0,
    `createdById` VARCHAR(191) NULL,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `reissue` BOOLEAN NOT NULL DEFAULT false,
    `reissueNote` TEXT NOT NULL DEFAULT (''),

    INDEX `TagIssueBatch_projectId_createdAt_idx`(`projectId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagIssue` (
    `id` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `positionId` VARCHAR(191) NOT NULL,
    `code` TEXT NOT NULL,
    `projectTag` TEXT NOT NULL DEFAULT (''),
    `statusAt` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagIssue_positionId_idx`(`positionId`),
    INDEX `TagIssue_batchId_idx`(`batchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagAck` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `positionId` VARCHAR(191) NOT NULL DEFAULT '',
    `checkCode` TEXT NOT NULL,
    `fingerprint` VARCHAR(191) NOT NULL,
    `comment` TEXT NOT NULL,
    `userId` VARCHAR(191) NULL,
    `userName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TagAck_projectId_fingerprint_idx`(`projectId`, `fingerprint`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagImportBatch` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL DEFAULT 'registry',
    `fileName` TEXT NOT NULL DEFAULT (''),
    `sha256` VARCHAR(191) NOT NULL DEFAULT '',
    `status` VARCHAR(191) NOT NULL DEFAULT 'planned',
    `summaryJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `createdById` VARCHAR(191) NULL,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `appliedById` VARCHAR(191) NULL,
    `appliedAt` DATETIME(3) NULL,
    `rolledBackAt` DATETIME(3) NULL,
    `rev` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `registryId` VARCHAR(191) NULL,
    `revision` TEXT NOT NULL DEFAULT (''),
    `scope` VARCHAR(191) NOT NULL DEFAULT '',
    `scopeJson` TEXT NOT NULL DEFAULT ('{}'),
    `maskVersion` INTEGER NOT NULL DEFAULT 0,
    `holderId` VARCHAR(191) NULL,
    `holderName` TEXT NOT NULL DEFAULT (''),
    `lastActionAt` DATETIME(3) NULL,
    `snapshotJson` LONGTEXT NOT NULL DEFAULT (''),
    `comment` TEXT NOT NULL DEFAULT (''),
    `appliedByName` TEXT NOT NULL DEFAULT (''),
    `rollbackComment` TEXT NOT NULL DEFAULT (''),
    `rolledBackByName` TEXT NOT NULL DEFAULT (''),
    `fileBase64` LONGTEXT NOT NULL DEFAULT (''),
    `fileSize` INTEGER NOT NULL DEFAULT 0,

    INDEX `TagImportBatch_projectId_createdAt_idx`(`projectId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagImportRow` (
    `id` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(191) NOT NULL,
    `rowNo` INTEGER NOT NULL,
    `sheet` TEXT NOT NULL DEFAULT (''),
    `rawValue` TEXT NOT NULL DEFAULT (''),
    `valueNorm` TEXT NOT NULL DEFAULT (''),
    `fieldsJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `findingsJson` LONGTEXT NOT NULL DEFAULT ('[]'),
    `candidatesJson` LONGTEXT NOT NULL DEFAULT ('[]'),
    `positionId` VARCHAR(191) NULL,
    `rule` TEXT NOT NULL DEFAULT (''),
    `why` TEXT NOT NULL DEFAULT (''),
    `score` DOUBLE NOT NULL DEFAULT 0,
    `color` VARCHAR(191) NOT NULL DEFAULT 'red',
    `decision` VARCHAR(191) NOT NULL DEFAULT 'proposed',
    `decidedById` VARCHAR(191) NULL,
    `decidedByName` TEXT NOT NULL DEFAULT (''),
    `reason` TEXT NOT NULL DEFAULT (''),
    `change` TEXT NOT NULL DEFAULT (''),
    `currentTag` TEXT NOT NULL DEFAULT (''),
    `question` TEXT NOT NULL DEFAULT (''),
    `questionState` TEXT NOT NULL DEFAULT (''),
    `answer` TEXT NOT NULL DEFAULT (''),
    `answerNote` TEXT NOT NULL DEFAULT (''),
    `answeredAt` DATETIME(3) NULL,
    `decidedAt` DATETIME(3) NULL,
    `ownerId` VARCHAR(191) NULL,
    `classCode` TEXT NOT NULL DEFAULT (''),
    `createdPositionId` VARCHAR(191) NULL,
    `nuclear` BOOLEAN NOT NULL DEFAULT false,
    `positionRev` INTEGER NOT NULL DEFAULT 0,

    INDEX `TagImportRow_batchId_idx`(`batchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagRegistry` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `designer` TEXT NOT NULL DEFAULT (''),
    `discipline` TEXT NOT NULL DEFAULT (''),
    `scopeJson` TEXT NOT NULL DEFAULT ('{}'),
    `createdById` VARCHAR(191) NULL,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `rev` INTEGER NOT NULL DEFAULT 1,

    INDEX `TagRegistry_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TagRegistryMask` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `version` INTEGER NOT NULL,
    `shapesJson` TEXT NOT NULL DEFAULT ('[]'),
    `sampleJson` TEXT NOT NULL DEFAULT ('[]'),
    `note` TEXT NOT NULL DEFAULT (''),
    `createdById` VARCHAR(191) NULL,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TagRegistryMask_projectId_version_key`(`projectId`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BlankDocTemplate` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `note` TEXT NOT NULL DEFAULT (''),
    `shelf` TEXT NOT NULL DEFAULT (''),
    `format` VARCHAR(191) NOT NULL DEFAULT 'word',
    `rules` TEXT NOT NULL DEFAULT ('{}'),
    `script` LONGTEXT NOT NULL DEFAULT (''),
    `rulesRev` INTEGER NOT NULL DEFAULT 1,
    `rev` INTEGER NOT NULL DEFAULT 0,
    `sha` VARCHAR(191) NOT NULL DEFAULT '',
    `size` INTEGER NOT NULL DEFAULT 0,
    `createdById` VARCHAR(191) NULL,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `updatedByName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `archivedAt` DATETIME(3) NULL,

    INDEX `BlankDocTemplate_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BlankDocBody` (
    `id` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `rev` INTEGER NOT NULL,
    `idx` INTEGER NOT NULL,
    `data` LONGBLOB NOT NULL,
    `sha` VARCHAR(191) NOT NULL DEFAULT '',
    `size` INTEGER NOT NULL DEFAULT 0,
    `byName` TEXT NOT NULL DEFAULT (''),
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `BlankDocBody_templateId_rev_idx_key`(`templateId`, `rev`, `idx`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BlankMade` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `templateId` VARCHAR(191) NOT NULL,
    `templateName` TEXT NOT NULL DEFAULT (''),
    `templateSha` VARCHAR(191) NOT NULL DEFAULT '',
    `itemKey` VARCHAR(191) NOT NULL DEFAULT '',
    `itemTitle` TEXT NOT NULL DEFAULT (''),
    `itemKeys` LONGTEXT NOT NULL DEFAULT ('[]'),
    `name` TEXT NOT NULL DEFAULT (''),
    `host` VARCHAR(191) NOT NULL DEFAULT '',
    `path` TEXT NOT NULL DEFAULT (''),
    `ref` TEXT NOT NULL DEFAULT ('{}'),
    `pathHash` VARCHAR(191) NOT NULL DEFAULT '',
    `fileSha` VARCHAR(191) NOT NULL DEFAULT '',
    `answers` LONGTEXT NOT NULL DEFAULT ('{}'),
    `values` LONGTEXT NOT NULL DEFAULT ('[]'),
    `onEmpty` VARCHAR(191) NOT NULL DEFAULT 'stop',
    `issuedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `BlankMade_projectId_createdAt_idx`(`projectId`, `createdAt`),
    INDEX `BlankMade_pathHash_idx`(`pathHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PositionLink` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `fromKey` VARCHAR(191) NOT NULL,
    `toKey` VARCHAR(191) NOT NULL,
    `off` BOOLEAN NOT NULL DEFAULT false,
    `createdByName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `PositionLink_projectId_fromKey_toKey_key`(`projectId`, `fromKey`, `toKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EquipmentRecord` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `ord` INTEGER NOT NULL DEFAULT 0,
    `rev` VARCHAR(191) NOT NULL,
    `body` LONGTEXT NOT NULL DEFAULT ('{}'),
    `updatedByName` TEXT NOT NULL DEFAULT (''),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `EquipmentRecord_projectId_key_key`(`projectId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CatalogProduct` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NULL,
    `baseId` VARCHAR(191) NULL,
    `brand` TEXT NOT NULL DEFAULT (''),
    `title` TEXT NOT NULL DEFAULT (''),
    `maker` TEXT NOT NULL DEFAULT (''),
    `section` TEXT NOT NULL DEFAULT (''),
    `subsection` TEXT NOT NULL DEFAULT (''),
    `note` TEXT NOT NULL DEFAULT (''),
    `url` TEXT NOT NULL DEFAULT (''),
    `dataJson` LONGTEXT NOT NULL DEFAULT ('{}'),
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdById` VARCHAR(191) NULL,
    `updatedById` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CatalogProduct_projectId_idx`(`projectId`),
    UNIQUE INDEX `CatalogProduct_projectId_baseId_key`(`projectId`, `baseId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProgramError` (
    `id` VARCHAR(191) NOT NULL,
    `fingerprint` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `level` VARCHAR(191) NOT NULL,
    `section` VARCHAR(191) NOT NULL,
    `title` TEXT NOT NULL DEFAULT (''),
    `status` VARCHAR(191) NOT NULL DEFAULT 'new',
    `count` INTEGER NOT NULL DEFAULT 0,
    `maxMs` INTEGER NOT NULL DEFAULT 0,
    `firstAt` DATETIME(3) NOT NULL,
    `lastAt` DATETIME(3) NOT NULL,
    `lastUser` VARCHAR(191) NOT NULL DEFAULT '',
    `lastComputer` VARCHAR(191) NOT NULL DEFAULT '',
    `lastVersion` VARCHAR(191) NOT NULL DEFAULT '',
    `comment` TEXT NOT NULL DEFAULT (''),
    `changedBy` VARCHAR(191) NOT NULL DEFAULT '',
    `changedAt` DATETIME(3) NULL,
    `resolvedVersion` VARCHAR(191) NOT NULL DEFAULT '',

    UNIQUE INDEX `ProgramError_fingerprint_key`(`fingerprint`),
    INDEX `ProgramError_lastAt_idx`(`lastAt`),
    INDEX `ProgramError_section_lastAt_idx`(`section`, `lastAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProgramLog` (
    `id` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL,
    `savedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `level` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `section` VARCHAR(191) NOT NULL,
    `source` VARCHAR(191) NOT NULL DEFAULT '',
    `title` TEXT NOT NULL DEFAULT (''),
    `route` VARCHAR(191) NOT NULL DEFAULT '',
    `status` INTEGER NOT NULL DEFAULT 0,
    `code` VARCHAR(191) NOT NULL DEFAULT '',
    `durationMs` INTEGER NOT NULL DEFAULT 0,
    `repeats` INTEGER NOT NULL DEFAULT 1,
    `userId` VARCHAR(191) NOT NULL DEFAULT '',
    `userName` VARCHAR(191) NOT NULL DEFAULT '',
    `computer` VARCHAR(191) NOT NULL DEFAULT '',
    `version` VARCHAR(191) NOT NULL DEFAULT '',
    `trace` VARCHAR(191) NOT NULL DEFAULT '',
    `errorId` VARCHAR(191) NOT NULL DEFAULT '',
    `details` LONGTEXT NOT NULL DEFAULT (''),

    INDEX `ProgramLog_at_idx`(`at`),
    INDEX `ProgramLog_kind_at_idx`(`kind`, `at`),
    INDEX `ProgramLog_section_at_idx`(`section`, `at`),
    INDEX `ProgramLog_errorId_at_idx`(`errorId`, `at`),
    INDEX `ProgramLog_trace_idx`(`trace`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `_FileMainTags` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_FileMainTags_AB_unique`(`A`, `B`),
    INDEX `_FileMainTags_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `_FileAdditionalTags` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_FileAdditionalTags_AB_unique`(`A`, `B`),
    INDEX `_FileAdditionalTags_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `_ComponentElementToTag` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_ComponentElementToTag_AB_unique`(`A`, `B`),
    INDEX `_ComponentElementToTag_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `_GroupMembers` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_GroupMembers_AB_unique`(`A`, `B`),
    INDEX `_GroupMembers_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ConstructorDoc` ADD CONSTRAINT `ConstructorDoc_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ConstructorDocVersion` ADD CONSTRAINT `ConstructorDocVersion_docId_fkey` FOREIGN KEY (`docId`) REFERENCES `ConstructorDoc`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocRegisterItem` ADD CONSTRAINT `DocRegisterItem_registerId_fkey` FOREIGN KEY (`registerId`) REFERENCES `DocRegister`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocflowKitRow` ADD CONSTRAINT `DocflowKitRow_itemId_fkey` FOREIGN KEY (`itemId`) REFERENCES `DocRegisterItem`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Dictionary` ADD CONSTRAINT `Dictionary_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DictionaryItem` ADD CONSTRAINT `DictionaryItem_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `DictionaryItem`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DictionaryItem` ADD CONSTRAINT `DictionaryItem_dictionaryId_fkey` FOREIGN KEY (`dictionaryId`) REFERENCES `Dictionary`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TagTemplate` ADD CONSTRAINT `TagTemplate_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Folder` ADD CONSTRAINT `Folder_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Folder` ADD CONSTRAINT `Folder_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `Folder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FileNode` ADD CONSTRAINT `FileNode_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FileNode` ADD CONSTRAINT `FileNode_updatedById_fkey` FOREIGN KEY (`updatedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FileNode` ADD CONSTRAINT `FileNode_folderId_fkey` FOREIGN KEY (`folderId`) REFERENCES `Folder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PdfMarkup` ADD CONSTRAINT `PdfMarkup_fileId_fkey` FOREIGN KEY (`fileId`) REFERENCES `FileNode`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PdfMarkup` ADD CONSTRAINT `PdfMarkup_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Tag` ADD CONSTRAINT `Tag_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Tag` ADD CONSTRAINT `Tag_equipmentId_fkey` FOREIGN KEY (`equipmentId`) REFERENCES `Equipment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `EquipmentSystem` ADD CONSTRAINT `EquipmentSystem_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Monoblock` ADD CONSTRAINT `Monoblock_systemId_fkey` FOREIGN KEY (`systemId`) REFERENCES `EquipmentSystem`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ComponentElement` ADD CONSTRAINT `ComponentElement_monoblockId_fkey` FOREIGN KEY (`monoblockId`) REFERENCES `Monoblock`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `EquipmentHistory` ADD CONSTRAINT `EquipmentHistory_elementId_fkey` FOREIGN KEY (`elementId`) REFERENCES `ComponentElement`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `EquipmentXmlCandidate` ADD CONSTRAINT `EquipmentXmlCandidate_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `EquipmentXmlSource`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `EquipmentXmlApplication` ADD CONSTRAINT `EquipmentXmlApplication_candidateId_fkey` FOREIGN KEY (`candidateId`) REFERENCES `EquipmentXmlCandidate`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatGroup` ADD CONSTRAINT `ChatGroup_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatTopic` ADD CONSTRAINT `ChatTopic_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `ChatGroup`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatMessage` ADD CONSTRAINT `ChatMessage_topicId_fkey` FOREIGN KEY (`topicId`) REFERENCES `ChatTopic`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatMessage` ADD CONSTRAINT `ChatMessage_senderId_fkey` FOREIGN KEY (`senderId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatMessage` ADD CONSTRAINT `ChatMessage_receiverId_fkey` FOREIGN KEY (`receiverId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatMessage` ADD CONSTRAINT `ChatMessage_chatGroupId_fkey` FOREIGN KEY (`chatGroupId`) REFERENCES `ChatGroup`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatMessage` ADD CONSTRAINT `ChatMessage_linkedElementId_fkey` FOREIGN KEY (`linkedElementId`) REFERENCES `ComponentElement`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatMessage` ADD CONSTRAINT `ChatMessage_linkedProjectId_fkey` FOREIGN KEY (`linkedProjectId`) REFERENCES `Project`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatMessage` ADD CONSTRAINT `ChatMessage_replyToId_fkey` FOREIGN KEY (`replyToId`) REFERENCES `ChatMessage`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatAttachment` ADD CONSTRAINT `ChatAttachment_messageId_fkey` FOREIGN KEY (`messageId`) REFERENCES `ChatMessage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserShellState` ADD CONSTRAINT `UserShellState_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CalGuest` ADD CONSTRAINT `CalGuest_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `CalEvent`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GuideReply` ADD CONSTRAINT `GuideReply_messageId_fkey` FOREIGN KEY (`messageId`) REFERENCES `ChatMessage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FileChunk` ADD CONSTRAINT `FileChunk_fileId_fkey` FOREIGN KEY (`fileId`) REFERENCES `FileNode`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FeedbackUploadChunk` ADD CONSTRAINT `FeedbackUploadChunk_uploadId_fkey` FOREIGN KEY (`uploadId`) REFERENCES `FeedbackUpload`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_FileMainTags` ADD CONSTRAINT `_FileMainTags_A_fkey` FOREIGN KEY (`A`) REFERENCES `FileNode`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_FileMainTags` ADD CONSTRAINT `_FileMainTags_B_fkey` FOREIGN KEY (`B`) REFERENCES `Tag`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_FileAdditionalTags` ADD CONSTRAINT `_FileAdditionalTags_A_fkey` FOREIGN KEY (`A`) REFERENCES `FileNode`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_FileAdditionalTags` ADD CONSTRAINT `_FileAdditionalTags_B_fkey` FOREIGN KEY (`B`) REFERENCES `Tag`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_ComponentElementToTag` ADD CONSTRAINT `_ComponentElementToTag_A_fkey` FOREIGN KEY (`A`) REFERENCES `ComponentElement`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_ComponentElementToTag` ADD CONSTRAINT `_ComponentElementToTag_B_fkey` FOREIGN KEY (`B`) REFERENCES `Tag`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_GroupMembers` ADD CONSTRAINT `_GroupMembers_A_fkey` FOREIGN KEY (`A`) REFERENCES `ChatGroup`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_GroupMembers` ADD CONSTRAINT `_GroupMembers_B_fkey` FOREIGN KEY (`B`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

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
