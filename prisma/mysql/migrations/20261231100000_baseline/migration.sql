-- MySQL/MariaDB baseline (ADR-0018 §5), applied by `npx prisma migrate deploy --config prisma.mysql.config.ts`.
-- Section 1 is the DDL `prisma migrate diff --from-empty --to-schema prisma/mysql/schema.prisma --script` writes, with
-- every table utf8mb4_bin (exact comparisons and unique keys, like PostgreSQL) and the columns the code filters
-- through caseInsensitive() utf8mb4_unicode_520_ci, which ignores case and accents (MariaDB lacks utf8mb4_0900_ai_ci).
-- Sections 2-6 hold what Prisma cannot model: prisma/mysql/emulation.json lists it, `npm run drift:mysql` checks it.
-- No triggers, functions or procedures: shared hosts may refuse them (ADR-0018 §6).

ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
-- UTC timestamps for the rows inserted below, as the application's sessions write them
SET time_zone = '+00:00';

-- 1. Tables, indexes and foreign keys (Prisma)

-- CreateTable
CREATE TABLE `User` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT COLLATE utf8mb4_unicode_520_ci NULL,
    `email` VARCHAR(254) COLLATE utf8mb4_unicode_520_ci NOT NULL,
    `password` TEXT NULL,
    `phoneNumber` VARCHAR(191) NULL,
    `role` ENUM('USER', 'ADMIN', 'SUPER_ADMIN') NOT NULL DEFAULT 'USER',
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `closedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `lastLoginAt` DATETIME(3) NULL,
    `profilePicture` TEXT NULL,
    `failedLoginAttempts` INTEGER NOT NULL DEFAULT 0,
    `lockedUntil` DATETIME(3) NULL,
    `passwordResetToken` TEXT NULL,
    `passwordResetTokenExp` DATETIME(3) NULL,
    `emailVerifiedAt` DATETIME(3) NULL,
    `pendingEmail` TEXT NULL,
    `emailVerificationToken` VARCHAR(191) NULL,
    `emailVerificationTokenExp` DATETIME(3) NULL,
    `referralCode` VARCHAR(16) NULL,
    `mfaSecret` TEXT NULL,
    `mfaEnabledAt` DATETIME(3) NULL,
    `mfaLastUsedStep` INTEGER NULL,
    `phoneVerifiedAt` DATETIME(3) NULL,
    `phoneVerifiedNumber` TEXT NULL,

    UNIQUE INDEX `User_email_key`(`email`),
    UNIQUE INDEX `User_phoneNumber_key`(`phoneNumber`),
    UNIQUE INDEX `User_emailVerificationToken_key`(`emailVerificationToken`),
    UNIQUE INDEX `User_referralCode_key`(`referralCode`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `MfaRecoveryCode` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `codeHash` VARCHAR(191) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `MfaRecoveryCode_codeHash_key`(`codeHash`),
    INDEX `MfaRecoveryCode_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `RefreshToken` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `tokenHash` VARCHAR(191) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `revoked` BOOLEAN NOT NULL DEFAULT false,
    `rotatedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `RefreshToken_tokenHash_key`(`tokenHash`),
    INDEX `RefreshToken_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AuthProvider` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(191) NOT NULL,
    `providerId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `AuthProvider_providerId_key`(`providerId`),
    UNIQUE INDEX `AuthProvider_provider_providerId_key`(`provider`, `providerId`),
    UNIQUE INDEX `AuthProvider_userId_provider_key`(`userId`, `provider`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Address` (
    `id` VARCHAR(191) NOT NULL,
    `recipientName` TEXT NULL,
    `phone` TEXT NULL,
    `region` ENUM('AHAFO', 'ASHANTI', 'BONO', 'BONO_EAST', 'CENTRAL', 'EASTERN', 'GREATER_ACCRA', 'NORTH_EAST', 'NORTHERN', 'OTI', 'SAVANNAH', 'UPPER_EAST', 'UPPER_WEST', 'VOLTA', 'WESTERN', 'WESTERN_NORTH') NULL,
    `street` TEXT NOT NULL,
    `city` TEXT NOT NULL,
    `area` TEXT NULL,
    `landmark` TEXT NULL,
    `ghanaPostGps` TEXT NULL,
    `latitude` DECIMAL(9, 6) NULL,
    `longitude` DECIMAL(9, 6) NULL,
    `zipCode` TEXT NULL,
    `country` TEXT NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Address_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Category` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) COLLATE utf8mb4_unicode_520_ci NOT NULL,
    `description` MEDIUMTEXT NULL,
    `image` TEXT NULL,
    `slug` VARCHAR(100) NOT NULL DEFAULT '',
    `metaTitle` VARCHAR(120) NULL,
    `metaDescription` VARCHAR(320) NULL,
    `ogImageUrl` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Category_name_key`(`name`),
    UNIQUE INDEX `Category_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SubCategory` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) COLLATE utf8mb4_unicode_520_ci NOT NULL,
    `description` MEDIUMTEXT NULL,
    `image` TEXT NULL,
    `categoryId` VARCHAR(191) NOT NULL,
    `slug` VARCHAR(100) NOT NULL DEFAULT '',
    `metaTitle` VARCHAR(120) NULL,
    `metaDescription` VARCHAR(320) NULL,
    `ogImageUrl` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `SubCategory_slug_key`(`slug`),
    UNIQUE INDEX `SubCategory_name_categoryId_key`(`name`, `categoryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Brand` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `description` MEDIUMTEXT NULL,
    `logo` TEXT NULL,
    `slug` VARCHAR(100) NOT NULL DEFAULT '',
    `metaTitle` VARCHAR(120) NULL,
    `metaDescription` VARCHAR(320) NULL,
    `ogImageUrl` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Brand_name_key`(`name`),
    UNIQUE INDEX `Brand_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Tag` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Tag_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Variant` (
    `id` VARCHAR(191) NOT NULL,
    `sku` VARCHAR(191) COLLATE utf8mb4_unicode_520_ci NOT NULL,
    `barcode` VARCHAR(191) NULL,
    `optionValues` JSON NOT NULL,
    `optionsKey` VARCHAR(12599) NOT NULL DEFAULT '',
    `price` DECIMAL(14, 2) NULL,
    `basePrice` DECIMAL(14, 2) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `weightGrams` INTEGER NULL,
    `lengthMm` INTEGER NULL,
    `widthMm` INTEGER NULL,
    `heightMm` INTEGER NULL,
    `image` TEXT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `lowStockThreshold` INTEGER NULL DEFAULT 5,
    `costPrice` DECIMAL(14, 4) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Variant_sku_key`(`sku`),
    UNIQUE INDEX `Variant_barcode_key`(`barcode`),
    INDEX `Variant_productId_idx`(`productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ProductType` (
    `id` VARCHAR(191) NOT NULL,
    `key` VARCHAR(50) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `description` VARCHAR(500) NULL,
    `isSystem` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `returnable` BOOLEAN NOT NULL DEFAULT true,
    `returnWindowDays` INTEGER NULL,

    UNIQUE INDEX `ProductType_key_key`(`key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AttributeDefinition` (
    `id` VARCHAR(191) NOT NULL,
    `productTypeId` VARCHAR(191) NOT NULL,
    `key` VARCHAR(50) NOT NULL,
    `label` VARCHAR(100) NOT NULL,
    `dataType` ENUM('TEXT', 'NUMBER', 'BOOLEAN') NOT NULL,
    `unit` VARCHAR(20) NULL,
    `isRequired` BOOLEAN NOT NULL DEFAULT false,
    `allowedValues` JSON NULL,
    `isVariantAxis` BOOLEAN NOT NULL DEFAULT false,
    `isFilterable` BOOLEAN NOT NULL DEFAULT false,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `AttributeDefinition_productTypeId_key_key`(`productTypeId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Product` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `description` MEDIUMTEXT NULL,
    `shortDescription` VARCHAR(500) NULL,
    `currency` ENUM('GHS', 'USD', 'EUR', 'GBP', 'NGN') NULL DEFAULT 'GHS',
    `isTaxable` BOOLEAN NOT NULL DEFAULT false,
    `images` JSON NULL,
    `attachments` JSON NULL,
    `status` ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED') NOT NULL DEFAULT 'DRAFT',
    `publishedAt` DATETIME(3) NULL,
    `deliveryOptions` JSON NULL,
    `selectedDeliveryRegions` JSON NULL,
    `expiryDate` DATETIME(3) NULL,
    `productTypeId` VARCHAR(191) NOT NULL DEFAULT 'product_type_general',
    `attributes` JSON NOT NULL,
    `requiresPrescription` BOOLEAN NOT NULL DEFAULT false,
    `isPerishable` BOOLEAN NOT NULL DEFAULT false,
    `shelfLifeDays` INTEGER NULL,
    `trackLots` BOOLEAN NOT NULL DEFAULT false,
    `trackSerials` BOOLEAN NOT NULL DEFAULT false,
    `serialFormat` ENUM('FREE_TEXT', 'IMEI') NOT NULL DEFAULT 'FREE_TEXT',
    `warrantyMonths` INTEGER NULL,
    `fulfilmentKind` ENUM('PHYSICAL', 'DIGITAL', 'SERVICE') NOT NULL DEFAULT 'PHYSICAL',
    `unitOfMeasure` ENUM('EACH', 'KG', 'G', 'L', 'ML', 'M') NOT NULL DEFAULT 'EACH',
    `ratingCount` INTEGER NOT NULL DEFAULT 0,
    `ratingAverage` DECIMAL(3, 2) NULL,
    `rating1Count` INTEGER NOT NULL DEFAULT 0,
    `rating2Count` INTEGER NOT NULL DEFAULT 0,
    `rating3Count` INTEGER NOT NULL DEFAULT 0,
    `rating4Count` INTEGER NOT NULL DEFAULT 0,
    `rating5Count` INTEGER NOT NULL DEFAULT 0,
    `slug` VARCHAR(100) NOT NULL DEFAULT '',
    `metaTitle` VARCHAR(120) NULL,
    `metaDescription` VARCHAR(320) NULL,
    `ogImageUrl` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `categoryId` VARCHAR(191) NULL,
    `subcategoryId` VARCHAR(191) NULL,
    `brandId` VARCHAR(191) NULL,
    `searchText` MEDIUMTEXT NULL,

    UNIQUE INDEX `Product_slug_key`(`slug`),
    INDEX `Product_brandId_idx`(`brandId`),
    INDEX `Product_categoryId_idx`(`categoryId`),
    INDEX `Product_subcategoryId_idx`(`subcategoryId`),
    INDEX `Product_status_idx`(`status`),
    INDEX `Product_productTypeId_idx`(`productTypeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ProductRelation` (
    `productId` VARCHAR(191) NOT NULL,
    `kind` ENUM('RELATED', 'ACCESSORY') NOT NULL,
    `relatedProductId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ProductRelation_relatedProductId_idx`(`relatedProductId`),
    UNIQUE INDEX `ProductRelation_productId_kind_position_key`(`productId`, `kind`, `position`),
    PRIMARY KEY (`productId`, `kind`, `relatedProductId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Review` (
    `id` VARCHAR(191) NOT NULL,
    `score` INTEGER NOT NULL,
    `title` VARCHAR(120) NULL,
    `comment` TEXT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `status` ENUM('PUBLISHED', 'HIDDEN') NOT NULL DEFAULT 'PUBLISHED',
    `verifiedPurchase` BOOLEAN NOT NULL DEFAULT false,
    `orderItemId` VARCHAR(191) NULL,
    `hiddenReason` TEXT NULL,
    `hiddenAt` DATETIME(3) NULL,
    `reply` TEXT NULL,
    `repliedAt` DATETIME(3) NULL,
    `editedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Review_productId_status_createdAt_idx`(`productId`, `status`, `createdAt`),
    INDEX `Review_orderItemId_idx`(`orderItemId`),
    UNIQUE INDEX `Review_userId_productId_key`(`userId`, `productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ReviewPhoto` (
    `id` VARCHAR(191) NOT NULL,
    `reviewId` VARCHAR(191) NOT NULL,
    `publicId` TEXT NOT NULL,
    `url` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ReviewPhoto_reviewId_idx`(`reviewId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ReviewReport` (
    `id` VARCHAR(191) NOT NULL,
    `reviewId` VARCHAR(191) NOT NULL,
    `reporterId` VARCHAR(191) NOT NULL,
    `reason` ENUM('SPAM', 'OFFENSIVE', 'OFF_TOPIC', 'FAKE', 'PERSONAL_INFORMATION', 'OTHER') NOT NULL,
    `note` VARCHAR(500) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ReviewReport_reporterId_idx`(`reporterId`),
    UNIQUE INDEX `ReviewReport_reviewId_reporterId_key`(`reviewId`, `reporterId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ProductQuestion` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `body` VARCHAR(1000) NOT NULL,
    `answer` VARCHAR(2000) NULL,
    `answeredAt` DATETIME(3) NULL,
    `status` ENUM('PUBLISHED', 'HIDDEN') NOT NULL DEFAULT 'PUBLISHED',
    `hiddenReason` TEXT NULL,
    `hiddenAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ProductQuestion_productId_status_answeredAt_idx`(`productId`, `status`, `answeredAt`),
    INDEX `ProductQuestion_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ProductQuestionReport` (
    `id` VARCHAR(191) NOT NULL,
    `questionId` VARCHAR(191) NOT NULL,
    `reporterId` VARCHAR(191) NOT NULL,
    `reason` ENUM('SPAM', 'OFFENSIVE', 'OFF_TOPIC', 'FAKE', 'PERSONAL_INFORMATION', 'OTHER') NOT NULL,
    `note` VARCHAR(500) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ProductQuestionReport_reporterId_idx`(`reporterId`),
    UNIQUE INDEX `ProductQuestionReport_questionId_reporterId_key`(`questionId`, `reporterId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SupportThread` (
    `id` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NULL,
    `subject` VARCHAR(120) NOT NULL,
    `status` ENUM('OPEN', 'AWAITING_CUSTOMER', 'CLOSED') NOT NULL DEFAULT 'OPEN',
    `lastCustomerMessageAt` DATETIME(3) NOT NULL,
    `lastStaffMessageAt` DATETIME(3) NULL,
    `customerReadAt` DATETIME(3) NULL,
    `closedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SupportThread_customerId_createdAt_idx`(`customerId`, `createdAt`),
    INDEX `SupportThread_status_lastCustomerMessageAt_idx`(`status`, `lastCustomerMessageAt`),
    INDEX `SupportThread_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SupportMessage` (
    `id` VARCHAR(191) NOT NULL,
    `threadId` VARCHAR(191) NOT NULL,
    `authorType` ENUM('CUSTOMER', 'STAFF') NOT NULL,
    `staffId` VARCHAR(191) NULL,
    `staffDisplayName` VARCHAR(100) NULL,
    `body` VARCHAR(2000) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SupportMessage_threadId_createdAt_idx`(`threadId`, `createdAt`),
    INDEX `SupportMessage_staffId_idx`(`staffId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `RecentlyViewedProduct` (
    `userId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `viewedAt` DATETIME(3) NOT NULL,

    INDEX `RecentlyViewedProduct_userId_viewedAt_idx`(`userId`, `viewedAt`),
    INDEX `RecentlyViewedProduct_productId_idx`(`productId`),
    PRIMARY KEY (`userId`, `productId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Cart` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `guestTokenHash` VARCHAR(191) NULL,
    `guestExpiresAt` DATETIME(3) NULL,
    `guestPhone` TEXT NULL,
    `guestPhoneVerifiedAt` DATETIME(3) NULL,

    UNIQUE INDEX `Cart_userId_key`(`userId`),
    UNIQUE INDEX `Cart_guestTokenHash_key`(`guestTokenHash`),
    INDEX `Cart_guestExpiresAt_idx`(`guestExpiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CartItem` (
    `id` VARCHAR(191) NOT NULL,
    `cartId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL DEFAULT 1,
    `originalPrice` DECIMAL(14, 2) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CartItem_cartId_variantId_idx`(`cartId`, `variantId`),
    INDEX `CartItem_variantId_idx`(`variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Order` (
    `id` VARCHAR(191) NOT NULL,
    `orderNumber` INTEGER NOT NULL,
    `userId` VARCHAR(191) NULL,
    `currency` ENUM('GHS', 'USD', 'EUR', 'GBP', 'NGN') NOT NULL,
    `pricingVersion` INTEGER NOT NULL,
    `subtotal` DECIMAL(14, 2) NULL,
    `discountTotal` DECIMAL(14, 2) NULL,
    `taxTotal` DECIMAL(14, 2) NULL,
    `shippingTotal` DECIMAL(14, 2) NULL,
    `grandTotal` DECIMAL(14, 2) NOT NULL,
    `status` ENUM('PLACED', 'CONFIRMED', 'IN_FULFILMENT', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'PAYMENT_REVIEW') NOT NULL DEFAULT 'PLACED',
    `fulfillmentType` ENUM('DELIVERY', 'PICKUP') NOT NULL DEFAULT 'DELIVERY',
    `shippingAddressId` VARCHAR(191) NULL,
    `pickupLocationId` VARCHAR(191) NULL,
    `shippingAddressSnapshot` JSON NULL,
    `pickupLocationSnapshot` JSON NULL,
    `couponCodeId` VARCHAR(191) NULL,
    `paymentMethod` ENUM('ONLINE', 'CASH_ON_DELIVERY', 'IN_STORE') NOT NULL DEFAULT 'ONLINE',
    `contactEmail` TEXT COLLATE utf8mb4_unicode_520_ci NULL,
    `contactPhone` VARCHAR(191) NULL,
    `placedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deleted` BOOLEAN NOT NULL DEFAULT false,
    `deletedAt` DATETIME(3) NULL,
    `codPhone` VARCHAR(191) NULL,
    `stockLocationId` VARCHAR(191) NULL,
    `shippingZoneId` TEXT NULL,
    `shippingZoneName` TEXT NULL,
    `rateRuleId` TEXT NULL,
    `serviceLevel` ENUM('STANDARD', 'EXPRESS') NULL,
    `shippingFee` DECIMAL(14, 2) NULL,
    `deliverySlotId` TEXT NULL,
    `deliveryDate` DATE NULL,
    `deliveryWindowStart` INTEGER NULL,
    `deliveryWindowEnd` INTEGER NULL,
    `deliverySlotReleasedAt` DATETIME(3) NULL,
    `guestPhone` VARCHAR(191) NULL,
    `guestPhoneVerifiedAt` DATETIME(3) NULL,
    `contactName` TEXT COLLATE utf8mb4_unicode_520_ci NULL,
    `loyaltyPointsRedeemed` INTEGER NOT NULL DEFAULT 0,
    `invoiceNumber` INTEGER NULL,
    `placementKey` VARCHAR(191) NULL,

    UNIQUE INDEX `Order_orderNumber_key`(`orderNumber`),
    UNIQUE INDEX `Order_invoiceNumber_key`(`invoiceNumber`),
    UNIQUE INDEX `Order_placementKey_key`(`placementKey`),
    INDEX `Order_userId_status_idx`(`userId`, `status`),
    INDEX `Order_guestPhone_idx`(`guestPhone`),
    INDEX `Order_codPhone_idx`(`codPhone`),
    INDEX `Order_contactPhone_idx`(`contactPhone`),
    INDEX `Order_createdAt_idx`(`createdAt`),
    INDEX `Order_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `Order_deliveryDate_idx`(`deliveryDate`),
    INDEX `Order_placedById_createdAt_idx`(`placedById`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `OrderItem` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `productName` TEXT NOT NULL,
    `sku` TEXT NULL,
    `optionValues` JSON NULL,
    `quantity` INTEGER NOT NULL DEFAULT 1,
    `unitListPrice` DECIMAL(14, 2) NOT NULL,
    `unitDiscount` DECIMAL(14, 2) NOT NULL,
    `unitNet` DECIMAL(14, 2) NULL,
    `unitTax` DECIMAL(14, 2) NULL,
    `lineTotal` DECIMAL(14, 2) NOT NULL,
    `orderAdjustmentShare` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `priceListId` TEXT NULL,
    `unitCost` DECIMAL(14, 4) NULL,
    `costRecordedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OrderItem_orderId_idx`(`orderId`),
    INDEX `OrderItem_productId_orderId_idx`(`productId`, `orderId`),
    INDEX `OrderItem_variantId_idx`(`variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `OrderAdjustment` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NULL,
    `type` ENUM('DISCOUNT', 'COUPON', 'LOYALTY_POINTS') NOT NULL,
    `target` ENUM('MERCHANDISE', 'SHIPPING') NOT NULL DEFAULT 'MERCHANDISE',
    `sourceId` TEXT NULL,
    `code` TEXT NULL,
    `promotionName` TEXT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OrderAdjustment_orderId_idx`(`orderId`),
    INDEX `OrderAdjustment_orderItemId_idx`(`orderItemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `OrderLineTax` (
    `id` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NOT NULL,
    `taxId` TEXT NULL,
    `name` TEXT NOT NULL,
    `rate` DECIMAL(9, 6) NOT NULL,
    `base` DECIMAL(14, 2) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OrderLineTax_orderItemId_idx`(`orderItemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PaymentIntent` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `currency` VARCHAR(191) NOT NULL DEFAULT 'GHS',
    `status` ENUM('PENDING', 'CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PaymentIntent_orderId_key`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PaymentAttempt` (
    `id` VARCHAR(191) NOT NULL,
    `intentId` VARCHAR(191) NOT NULL,
    `provider` ENUM('PAYSTACK', 'CASH_ON_DELIVERY', 'IN_STORE') NOT NULL,
    `reference` VARCHAR(191) NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `currency` VARCHAR(191) NOT NULL DEFAULT 'GHS',
    `status` ENUM('PENDING', 'CAPTURED', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `rawStatus` TEXT NULL,
    `reviewReason` ENUM('AMOUNT_MISMATCH', 'CURRENCY_MISMATCH', 'ORDER_NOT_PAYABLE', 'ALREADY_PAID') NULL,
    `channel` ENUM('CARD', 'MOBILE_MONEY', 'CASH') NULL,
    `legacyChannel` TEXT NULL,
    `providerDetails` JSON NULL,
    `idempotencyKey` VARCHAR(255) NULL,
    `authorizationUrl` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deleted` BOOLEAN NOT NULL DEFAULT false,
    `deletedAt` DATETIME(3) NULL,

    UNIQUE INDEX `PaymentAttempt_reference_key`(`reference`),
    INDEX `PaymentAttempt_intentId_idx`(`intentId`),
    INDEX `PaymentAttempt_status_createdAt_idx`(`status`, `createdAt`),
    UNIQUE INDEX `PaymentAttempt_intentId_idempotencyKey_key`(`intentId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Refund` (
    `id` VARCHAR(191) NOT NULL,
    `attemptId` VARCHAR(191) NOT NULL,
    `returnRequestId` VARCHAR(191) NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `taxAmount` DECIMAL(14, 2) NULL,
    `currency` VARCHAR(191) NOT NULL DEFAULT 'GHS',
    `status` ENUM('PENDING', 'SENDING', 'PROCESSED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `providerRef` VARCHAR(191) NULL,
    `providerStatus` TEXT NULL,
    `providerCheckedAt` DATETIME(3) NULL,
    `failureReason` TEXT NULL,
    `idempotencyKey` VARCHAR(191) NOT NULL,
    `reason` ENUM('CUSTOMER_REQUEST', 'DAMAGED', 'WRONG_ITEM', 'NOT_DELIVERED', 'PRICE_ADJUSTMENT', 'DUPLICATE_CHARGE', 'OTHER', 'RETURN', 'PAYMENT_NOT_ACCEPTED', 'ORDER_CANCELLED') NOT NULL,
    `note` MEDIUMTEXT NULL,
    `method` ENUM('PROVIDER', 'CASH') NOT NULL DEFAULT 'PROVIDER',
    `shippingAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `createdById` TEXT NULL,
    `creditNoteNumber` INTEGER NULL,
    `creditNoteIssuedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Refund_returnRequestId_key`(`returnRequestId`),
    UNIQUE INDEX `Refund_providerRef_key`(`providerRef`),
    UNIQUE INDEX `Refund_idempotencyKey_key`(`idempotencyKey`),
    UNIQUE INDEX `Refund_creditNoteNumber_key`(`creditNoteNumber`),
    INDEX `Refund_attemptId_idx`(`attemptId`),
    INDEX `Refund_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CashRefundPayout` (
    `id` VARCHAR(191) NOT NULL,
    `refundId` VARCHAR(191) NOT NULL,
    `paidOutById` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `currency` TEXT NOT NULL,
    `paidOutAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `remittanceId` VARCHAR(191) NULL,

    UNIQUE INDEX `CashRefundPayout_refundId_key`(`refundId`),
    INDEX `CashRefundPayout_paidOutById_paidOutAt_idx`(`paidOutById`, `paidOutAt`),
    INDEX `CashRefundPayout_remittanceId_idx`(`remittanceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `RefundLine` (
    `id` VARCHAR(191) NOT NULL,
    `refundId` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,

    INDEX `RefundLine_orderItemId_idx`(`orderItemId`),
    UNIQUE INDEX `RefundLine_refundId_orderItemId_key`(`refundId`, `orderItemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `WebhookEvent` (
    `id` VARCHAR(191) NOT NULL,
    `provider` ENUM('PAYSTACK', 'CASH_ON_DELIVERY', 'IN_STORE') NOT NULL,
    `eventKey` VARCHAR(191) NOT NULL,
    `event` TEXT NOT NULL,
    `reference` TEXT NULL,
    `payload` JSON NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processedAt` DATETIME(3) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `lastError` TEXT NULL,

    INDEX `WebhookEvent_processedAt_receivedAt_idx`(`processedAt`, `receivedAt`),
    UNIQUE INDEX `WebhookEvent_provider_eventKey_key`(`provider`, `eventKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CashCollection` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `attemptId` VARCHAR(191) NULL,
    `riderId` VARCHAR(191) NULL,
    `recordedById` TEXT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `amountTendered` DECIMAL(14, 2) NULL,
    `currency` VARCHAR(191) NOT NULL DEFAULT 'GHS',
    `collectedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `remittanceId` VARCHAR(191) NULL,

    UNIQUE INDEX `CashCollection_attemptId_key`(`attemptId`),
    INDEX `CashCollection_orderId_idx`(`orderId`),
    INDEX `CashCollection_riderId_collectedAt_idx`(`riderId`, `collectedAt`),
    INDEX `CashCollection_remittanceId_idx`(`remittanceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CashRemittance` (
    `id` VARCHAR(191) NOT NULL,
    `riderId` VARCHAR(191) NOT NULL,
    `receivedById` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `expectedAmount` DECIMAL(14, 2) NOT NULL,
    `discrepancy` DECIMAL(14, 2) NOT NULL,
    `currency` TEXT NOT NULL,
    `note` TEXT NULL,
    `receivedAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CashRemittance_riderId_receivedAt_idx`(`riderId`, `receivedAt`),
    INDEX `CashRemittance_receivedAt_idx`(`receivedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `WishList` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `WishList_userId_key`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `OutboxEvent` (
    `id` VARCHAR(191) NOT NULL,
    `type` TEXT NOT NULL,
    `aggregateId` TEXT NOT NULL,
    `payload` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `publishedAt` DATETIME(3) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `lastError` TEXT NULL,
    `requestId` TEXT NULL,

    INDEX `OutboxEvent_publishedAt_createdAt_idx`(`publishedAt`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BackgroundJob` (
    `queue` VARCHAR(191) NOT NULL,
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `data` JSON NOT NULL,
    `status` ENUM('WAITING', 'ACTIVE', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'WAITING',
    `attemptsMade` INTEGER NOT NULL DEFAULT 0,
    `maxAttempts` INTEGER NOT NULL,
    `backoffDelayMs` INTEGER NULL,
    `removeOnComplete` JSON NULL,
    `removeOnFail` JSON NULL,
    `runAt` DATETIME(3) NOT NULL,
    `leaseToken` TEXT NULL,
    `leaseUntil` DATETIME(3) NULL,
    `lastError` TEXT NULL,
    `finishedAt` DATETIME(3) NULL,
    `expiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `BackgroundJob_queue_status_runAt_idx`(`queue`, `status`, `runAt`),
    INDEX `BackgroundJob_status_leaseUntil_idx`(`status`, `leaseUntil`),
    INDEX `BackgroundJob_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`queue`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `JobSchedule` (
    `name` VARCHAR(191) NOT NULL,
    `queue` TEXT NOT NULL,
    `pattern` TEXT NOT NULL,
    `nextRunAt` DATETIME(3) NOT NULL,
    `lastRunAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `JobSchedule_nextRunAt_idx`(`nextRunAt`),
    PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AuditLog` (
    `id` VARCHAR(191) NOT NULL,
    `entity` VARCHAR(191) COLLATE utf8mb4_unicode_520_ci NOT NULL,
    `entityId` VARCHAR(191) NOT NULL,
    `action` TEXT COLLATE utf8mb4_unicode_520_ci NOT NULL,
    `userId` VARCHAR(191) NULL,
    `details` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AuditLog_entity_entityId_idx`(`entity`, `entityId`),
    INDEX `AuditLog_createdAt_id_idx`(`createdAt`, `id`),
    INDEX `AuditLog_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Shipment` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `status` ENUM('PENDING', 'PICKING', 'PACKED', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_DELIVERY', 'RETURNED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `carrier` TEXT NULL,
    `trackingNumber` TEXT NULL,
    `dispatchedAt` DATETIME(3) NULL,
    `deliveredAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `riderId` VARCHAR(191) NULL,
    `assignedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Shipment_orderId_idx`(`orderId`),
    INDEX `Shipment_riderId_status_idx`(`riderId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ProofOfDelivery` (
    `id` VARCHAR(191) NOT NULL,
    `shipmentId` VARCHAR(191) NOT NULL,
    `method` ENUM('CODE', 'OVERRIDE') NOT NULL,
    `overrideReason` TEXT NULL,
    `deliveredById` VARCHAR(191) NOT NULL,
    `deliveredAt` DATETIME(3) NOT NULL,
    `photoUrl` TEXT NULL,
    `photoPublicId` TEXT NULL,
    `recipientName` TEXT NULL,
    `latitude` DECIMAL(9, 6) NULL,
    `longitude` DECIMAL(9, 6) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ProofOfDelivery_shipmentId_key`(`shipmentId`),
    INDEX `ProofOfDelivery_deliveredById_idx`(`deliveredById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ShipmentItem` (
    `id` VARCHAR(191) NOT NULL,
    `shipmentId` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ShipmentItem_orderItemId_idx`(`orderItemId`),
    UNIQUE INDEX `ShipmentItem_shipmentId_orderItemId_key`(`shipmentId`, `orderItemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `OrderStatusEvent` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `from` ENUM('PLACED', 'CONFIRMED', 'IN_FULFILMENT', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'PAYMENT_REVIEW') NULL,
    `to` ENUM('PLACED', 'CONFIRMED', 'IN_FULFILMENT', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'PAYMENT_REVIEW') NOT NULL,
    `actorId` TEXT NULL,
    `reason` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OrderStatusEvent_orderId_createdAt_idx`(`orderId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ShipmentStatusEvent` (
    `id` VARCHAR(191) NOT NULL,
    `shipmentId` VARCHAR(191) NOT NULL,
    `from` ENUM('PENDING', 'PICKING', 'PACKED', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_DELIVERY', 'RETURNED', 'CANCELLED') NULL,
    `to` ENUM('PENDING', 'PICKING', 'PACKED', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_DELIVERY', 'RETURNED', 'CANCELLED') NOT NULL,
    `actorId` TEXT NULL,
    `reason` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ShipmentStatusEvent_shipmentId_createdAt_idx`(`shipmentId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ReturnRequest` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `reason` MEDIUMTEXT NULL,
    `status` ENUM('REQUESTED', 'APPROVED', 'REJECTED', 'RECEIVED', 'INSPECTED', 'REFUND_PENDING', 'REFUNDED', 'EXCHANGED', 'CANCELLED') NOT NULL DEFAULT 'REQUESTED',
    `resolution` ENUM('REFUND', 'EXCHANGE') NOT NULL DEFAULT 'REFUND',
    `refundAmount` DECIMAL(14, 2) NULL,
    `staffNote` MEDIUMTEXT NULL,
    `rejectionReason` MEDIUMTEXT NULL,
    `policyOverrideReason` MEDIUMTEXT NULL,
    `createdById` TEXT NULL,
    `replacementOrderId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ReturnRequest_replacementOrderId_key`(`replacementOrderId`),
    INDEX `ReturnRequest_orderId_idx`(`orderId`),
    INDEX `ReturnRequest_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `ReturnRequest_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `ReturnRequest_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ReturnLine` (
    `id` VARCHAR(191) NOT NULL,
    `returnRequestId` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `reason` ENUM('DAMAGED', 'DEFECTIVE', 'WRONG_ITEM', 'NOT_AS_DESCRIBED', 'CHANGED_MIND', 'SIZE_FIT', 'OTHER') NOT NULL,
    `note` MEDIUMTEXT NULL,
    `photoPublicIds` JSON NULL,
    `exchangeVariantId` VARCHAR(191) NULL,
    `receivedQuantity` INTEGER NULL,
    `restockQuantity` INTEGER NULL,
    `writeOffQuantity` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ReturnLine_orderItemId_idx`(`orderItemId`),
    INDEX `ReturnLine_exchangeVariantId_idx`(`exchangeVariantId`),
    UNIQUE INDEX `ReturnLine_returnRequestId_orderItemId_key`(`returnRequestId`, `orderItemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ReturnStatusEvent` (
    `id` VARCHAR(191) NOT NULL,
    `returnRequestId` VARCHAR(191) NOT NULL,
    `from` ENUM('REQUESTED', 'APPROVED', 'REJECTED', 'RECEIVED', 'INSPECTED', 'REFUND_PENDING', 'REFUNDED', 'EXCHANGED', 'CANCELLED') NULL,
    `to` ENUM('REQUESTED', 'APPROVED', 'REJECTED', 'RECEIVED', 'INSPECTED', 'REFUND_PENDING', 'REFUNDED', 'EXCHANGED', 'CANCELLED') NOT NULL,
    `actorId` TEXT NULL,
    `note` MEDIUMTEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ReturnStatusEvent_returnRequestId_createdAt_idx`(`returnRequestId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PickupLocation` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `address` TEXT NOT NULL,
    `city` TEXT NOT NULL,
    `region` ENUM('AHAFO', 'ASHANTI', 'BONO', 'BONO_EAST', 'CENTRAL', 'EASTERN', 'GREATER_ACCRA', 'NORTH_EAST', 'NORTHERN', 'OTI', 'SAVANNAH', 'UPPER_EAST', 'UPPER_WEST', 'VOLTA', 'WESTERN', 'WESTERN_NORTH') NULL,
    `country` TEXT NOT NULL,
    `contactPhone` TEXT NULL,
    `instructions` TEXT NULL,
    `ghanaPostGps` TEXT NULL,
    `latitude` DECIMAL(9, 6) NULL,
    `longitude` DECIMAL(9, 6) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PickupLocation_isActive_idx`(`isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PickupOpeningHours` (
    `pickupLocationId` VARCHAR(191) NOT NULL,
    `weekday` ENUM('MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY') NOT NULL,
    `opensMinute` INTEGER NOT NULL,
    `closesMinute` INTEGER NOT NULL,

    PRIMARY KEY (`pickupLocationId`, `weekday`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ShippingZone` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `codEnabled` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ShippingZone_name_key`(`name`),
    INDEX `ShippingZone_isActive_idx`(`isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ZoneArea` (
    `id` VARCHAR(191) NOT NULL,
    `zoneId` VARCHAR(191) NOT NULL,
    `level` ENUM('REGION', 'TOWN', 'AREA') NOT NULL,
    `region` ENUM('AHAFO', 'ASHANTI', 'BONO', 'BONO_EAST', 'CENTRAL', 'EASTERN', 'GREATER_ACCRA', 'NORTH_EAST', 'NORTHERN', 'OTI', 'SAVANNAH', 'UPPER_EAST', 'UPPER_WEST', 'VOLTA', 'WESTERN', 'WESTERN_NORTH') NULL,
    `town` TEXT NULL,
    `area` TEXT NULL,
    `townName` VARCHAR(100) NULL,
    `areaName` VARCHAR(100) NULL,
    `matchKey` VARCHAR(255) NOT NULL,

    UNIQUE INDEX `ZoneArea_matchKey_key`(`matchKey`),
    INDEX `ZoneArea_zoneId_idx`(`zoneId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `RateRule` (
    `id` VARCHAR(191) NOT NULL,
    `zoneId` VARCHAR(191) NOT NULL,
    `serviceLevel` ENUM('STANDARD', 'EXPRESS') NOT NULL,
    `baseFee` DECIMAL(14, 2) NOT NULL,
    `freeAbove` DECIMAL(14, 2) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `RateRule_zoneId_idx`(`zoneId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `DeliverySlot` (
    `id` VARCHAR(191) NOT NULL,
    `zoneId` VARCHAR(191) NOT NULL,
    `weekday` ENUM('MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY') NOT NULL,
    `startMinute` INTEGER NOT NULL,
    `endMinute` INTEGER NOT NULL,
    `capacity` INTEGER NOT NULL,
    `cutoffHours` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DeliverySlot_zoneId_idx`(`zoneId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `DeliverySlotBooking` (
    `id` VARCHAR(191) NOT NULL,
    `slotId` VARCHAR(191) NOT NULL,
    `date` DATE NOT NULL,
    `booked` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `DeliverySlotBooking_slotId_date_key`(`slotId`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `DeliveryClosure` (
    `id` VARCHAR(191) NOT NULL,
    `zoneId` VARCHAR(191) NOT NULL,
    `date` DATE NOT NULL,
    `reason` TEXT NULL,

    UNIQUE INDEX `DeliveryClosure_zoneId_date_key`(`zoneId`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `RateWeightBand` (
    `id` VARCHAR(191) NOT NULL,
    `rateRuleId` VARCHAR(191) NOT NULL,
    `fromGrams` INTEGER NOT NULL,
    `fee` DECIMAL(14, 2) NOT NULL,

    UNIQUE INDEX `RateWeightBand_rateRuleId_fromGrams_key`(`rateRuleId`, `fromGrams`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Store` (
    `id` VARCHAR(191) NOT NULL,
    `singleton` BOOLEAN NOT NULL DEFAULT true,
    `legalName` TEXT NOT NULL,
    `tradingName` TEXT NOT NULL,
    `tin` TEXT NULL,
    `vatRegistered` BOOLEAN NOT NULL DEFAULT false,
    `pricesIncludeTax` BOOLEAN NOT NULL DEFAULT true,
    `currency` ENUM('GHS', 'USD', 'EUR', 'GBP', 'NGN') NOT NULL DEFAULT 'GHS',
    `supportEmail` TEXT NULL,
    `supportPhone` TEXT NULL,
    `addressStreet` TEXT NULL,
    `addressArea` TEXT NULL,
    `addressCity` TEXT NULL,
    `addressRegion` ENUM('AHAFO', 'ASHANTI', 'BONO', 'BONO_EAST', 'CENTRAL', 'EASTERN', 'GREATER_ACCRA', 'NORTH_EAST', 'NORTHERN', 'OTI', 'SAVANNAH', 'UPPER_EAST', 'UPPER_WEST', 'VOLTA', 'WESTERN', 'WESTERN_NORTH') NULL,
    `addressGhanaPostGps` TEXT NULL,
    `logoUrl` TEXT NULL,
    `nextOrderNumber` INTEGER NOT NULL DEFAULT 10001,
    `nextInvoiceNumber` INTEGER NOT NULL DEFAULT 1,
    `nextCreditNoteNumber` INTEGER NOT NULL DEFAULT 1,
    `cardPaymentsEnabled` BOOLEAN NOT NULL DEFAULT true,
    `mobileMoneyPaymentsEnabled` BOOLEAN NOT NULL DEFAULT true,
    `cashOnDeliveryEnabled` BOOLEAN NOT NULL DEFAULT true,
    `cardPaymentProvider` ENUM('PAYSTACK', 'CASH_ON_DELIVERY', 'IN_STORE') NOT NULL DEFAULT 'PAYSTACK',
    `mobileMoneyPaymentProvider` ENUM('PAYSTACK', 'CASH_ON_DELIVERY', 'IN_STORE') NOT NULL DEFAULT 'PAYSTACK',
    `codMaxOpenOrdersPerPhone` INTEGER NOT NULL DEFAULT 2,
    `codMaxOrderTotal` DECIMAL(14, 2) NOT NULL DEFAULT 2000,
    `returnWindowDays` INTEGER NOT NULL DEFAULT 14,
    `abandonedCartReminderDelayHours` INTEGER NOT NULL DEFAULT 4,
    `loyaltyEarnPointsPerCedi` INTEGER NOT NULL DEFAULT 1,
    `loyaltyRedeemPointsPerCedi` INTEGER NOT NULL DEFAULT 100,
    `loyaltyMinRedeemPoints` INTEGER NOT NULL DEFAULT 500,
    `loyaltyMaxRedeemPercent` INTEGER NOT NULL DEFAULT 50,
    `loyaltyPointsExpiryMonths` INTEGER NOT NULL DEFAULT 12,
    `referralReferrerPoints` INTEGER NOT NULL DEFAULT 500,
    `referralNewCustomerPoints` INTEGER NOT NULL DEFAULT 500,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Store_singleton_key`(`singleton`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PaymentProviderConfig` (
    `id` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(191) NOT NULL,
    `provider` ENUM('PAYSTACK', 'CASH_ON_DELIVERY', 'IN_STORE') NOT NULL,
    `mode` ENUM('TEST', 'LIVE') NOT NULL,
    `encryptedSecretKey` TEXT NOT NULL,
    `secretKeyLast4` TEXT NOT NULL,
    `publicKey` TEXT NULL,
    `callbackUrl` TEXT NULL,
    `updatedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PaymentProviderConfig_storeId_provider_key`(`storeId`, `provider`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `VelocityLimit` (
    `id` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(191) NOT NULL,
    `rule` ENUM('ORDERS_PER_CUSTOMER_1H', 'ORDERS_PER_CUSTOMER_24H', 'ORDERS_PER_PHONE_24H', 'ORDERS_PER_IP_1H', 'ORDERS_PER_IP_24H', 'PAYMENT_ATTEMPTS_PER_CUSTOMER_1H', 'PAYMENT_ATTEMPTS_PER_IP_1H', 'FAILED_PAYMENTS_PER_CUSTOMER_24H', 'FAILED_PAYMENTS_PER_CARD_24H', 'REFERRALS_PER_REFERRER_24H') NOT NULL,
    `softLimit` INTEGER NOT NULL,
    `hardLimit` INTEGER NOT NULL,
    `updatedById` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `VelocityLimit_storeId_rule_key`(`storeId`, `rule`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `OrderReviewFlag` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `rule` ENUM('ORDERS_PER_CUSTOMER_1H', 'ORDERS_PER_CUSTOMER_24H', 'ORDERS_PER_PHONE_24H', 'ORDERS_PER_IP_1H', 'ORDERS_PER_IP_24H', 'PAYMENT_ATTEMPTS_PER_CUSTOMER_1H', 'PAYMENT_ATTEMPTS_PER_IP_1H', 'FAILED_PAYMENTS_PER_CUSTOMER_24H', 'FAILED_PAYMENTS_PER_CARD_24H', 'REFERRALS_PER_REFERRER_24H') NOT NULL,
    `level` ENUM('SOFT', 'HARD') NOT NULL,
    `count` INTEGER NOT NULL,
    `limit` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `clearedAt` DATETIME(3) NULL,
    `clearedById` TEXT NULL,
    `clearNote` TEXT NULL,

    INDEX `OrderReviewFlag_clearedAt_createdAt_idx`(`clearedAt`, `createdAt`),
    INDEX `OrderReviewFlag_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Dispute` (
    `id` VARCHAR(191) NOT NULL,
    `attemptId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `provider` ENUM('PAYSTACK', 'CASH_ON_DELIVERY', 'IN_STORE') NOT NULL,
    `providerDisputeId` VARCHAR(191) NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `currency` TEXT NOT NULL,
    `category` TEXT NULL,
    `reason` TEXT NULL,
    `status` ENUM('OPEN', 'AWAITING_EVIDENCE', 'UNDER_REVIEW', 'WON', 'LOST', 'ACCEPTED') NOT NULL DEFAULT 'OPEN',
    `source` ENUM('PROVIDER', 'STAFF') NOT NULL,
    `evidenceDueAt` DATETIME(3) NULL,
    `openedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolvedAt` DATETIME(3) NULL,
    `createdById` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Dispute_attemptId_status_idx`(`attemptId`, `status`),
    INDEX `Dispute_orderId_idx`(`orderId`),
    INDEX `Dispute_status_openedAt_idx`(`status`, `openedAt`),
    UNIQUE INDEX `Dispute_provider_providerDisputeId_key`(`provider`, `providerDisputeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `DisputeNote` (
    `id` VARCHAR(191) NOT NULL,
    `disputeId` VARCHAR(191) NOT NULL,
    `authorId` TEXT NOT NULL,
    `body` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `DisputeNote_disputeId_createdAt_idx`(`disputeId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `DisputeEvent` (
    `id` VARCHAR(191) NOT NULL,
    `disputeId` VARCHAR(191) NOT NULL,
    `fromStatus` ENUM('OPEN', 'AWAITING_EVIDENCE', 'UNDER_REVIEW', 'WON', 'LOST', 'ACCEPTED') NULL,
    `toStatus` ENUM('OPEN', 'AWAITING_EVIDENCE', 'UNDER_REVIEW', 'WON', 'LOST', 'ACCEPTED') NOT NULL,
    `source` ENUM('PROVIDER', 'STAFF') NOT NULL,
    `actorId` TEXT NULL,
    `providerStatus` TEXT NULL,
    `webhookEventId` TEXT NULL,
    `note` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `DisputeEvent_disputeId_createdAt_idx`(`disputeId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StaffRole` (
    `id` VARCHAR(191) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `permissions` JSON NULL,
    `isSystem` BOOLEAN NOT NULL DEFAULT false,
    `mfaRequired` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `StaffRole_key_key`(`key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StoreMembership` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(191) NOT NULL,
    `roleId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StoreMembership_roleId_idx`(`roleId`),
    UNIQUE INDEX `StoreMembership_userId_storeId_key`(`userId`, `storeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Tax` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `rate` DECIMAL(9, 6) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Tax_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StockLocation` (
    `id` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `type` ENUM('WAREHOUSE', 'BRANCH', 'PICKUP_POINT') NOT NULL DEFAULT 'WAREHOUSE',
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StockLevel` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `onHand` INTEGER NOT NULL DEFAULT 0,
    `reserved` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StockLevel_locationId_idx`(`locationId`),
    UNIQUE INDEX `StockLevel_variantId_locationId_key`(`variantId`, `locationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StockReservation` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `status` ENUM('ACTIVE', 'CONSUMED', 'RELEASED') NOT NULL DEFAULT 'ACTIVE',
    `expiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StockReservation_orderId_idx`(`orderId`),
    INDEX `StockReservation_variantId_locationId_status_idx`(`variantId`, `locationId`, `status`),
    UNIQUE INDEX `StockReservation_orderItemId_locationId_key`(`orderItemId`, `locationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ShippingZoneStockLocation` (
    `shippingZoneId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `priority` INTEGER NOT NULL,

    INDEX `ShippingZoneStockLocation_locationId_idx`(`locationId`),
    UNIQUE INDEX `ShippingZoneStockLocation_shippingZoneId_priority_key`(`shippingZoneId`, `priority`),
    PRIMARY KEY (`shippingZoneId`, `locationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PickupLocationStockLocation` (
    `pickupLocationId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `priority` INTEGER NOT NULL,

    INDEX `PickupLocationStockLocation_locationId_idx`(`locationId`),
    UNIQUE INDEX `PickupLocationStockLocation_pickupLocationId_priority_key`(`pickupLocationId`, `priority`),
    PRIMARY KEY (`pickupLocationId`, `locationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StockTransfer` (
    `id` VARCHAR(191) NOT NULL,
    `fromLocationId` VARCHAR(191) NOT NULL,
    `toLocationId` VARCHAR(191) NOT NULL,
    `status` ENUM('DRAFT', 'DISPATCHED', 'RECEIVED', 'PARTIALLY_RECEIVED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `note` TEXT NULL,
    `createdById` TEXT NOT NULL,
    `dispatchedById` TEXT NULL,
    `dispatchedAt` DATETIME(3) NULL,
    `receivedById` TEXT NULL,
    `receivedAt` DATETIME(3) NULL,
    `cancelledById` TEXT NULL,
    `cancelledAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StockTransfer_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `StockTransfer_fromLocationId_idx`(`fromLocationId`),
    INDEX `StockTransfer_toLocationId_idx`(`toLocationId`),
    INDEX `StockTransfer_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StockTransferLine` (
    `id` VARCHAR(191) NOT NULL,
    `transferId` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `receivedQuantity` INTEGER NULL,
    `varianceNote` TEXT NULL,

    INDEX `StockTransferLine_variantId_idx`(`variantId`),
    UNIQUE INDEX `StockTransferLine_transferId_variantId_key`(`transferId`, `variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StockMovement` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `onHandDelta` INTEGER NOT NULL,
    `reservedDelta` INTEGER NOT NULL DEFAULT 0,
    `reason` ENUM('OPENING_BALANCE', 'RECEIPT', 'SALE', 'RETURN_RESTOCK', 'ADJUSTMENT', 'TRANSFER', 'RESERVE', 'RELEASE') NOT NULL,
    `refType` VARCHAR(191) NULL,
    `refId` VARCHAR(191) NULL,
    `actorId` TEXT NULL,
    `note` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `adjustmentReason` ENUM('DAMAGED', 'LOST', 'FOUND', 'EXPIRED', 'CORRECTION', 'STOCK_TAKE', 'OTHER') NULL,
    `lotId` VARCHAR(191) NULL,
    `unitCost` DECIMAL(14, 4) NULL,

    INDEX `StockMovement_variantId_createdAt_idx`(`variantId`, `createdAt`),
    INDEX `StockMovement_lotId_idx`(`lotId`),
    INDEX `StockMovement_locationId_idx`(`locationId`),
    INDEX `StockMovement_refType_refId_idx`(`refType`, `refId`),
    INDEX `StockMovement_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Lot` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `lotNumber` VARCHAR(100) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `manufacturedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Lot_expiresAt_idx`(`expiresAt`),
    UNIQUE INDEX `Lot_variantId_lotNumber_key`(`variantId`, `lotNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `LotStock` (
    `id` VARCHAR(191) NOT NULL,
    `lotId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `onHand` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `LotStock_locationId_idx`(`locationId`),
    UNIQUE INDEX `LotStock_lotId_locationId_key`(`lotId`, `locationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StockTake` (
    `id` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `status` ENUM('OPEN', 'SUBMITTED', 'APPROVED', 'CANCELLED') NOT NULL DEFAULT 'OPEN',
    `categoryId` TEXT NULL,
    `note` TEXT NULL,
    `openedById` TEXT NOT NULL,
    `openedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `submittedById` TEXT NULL,
    `submittedAt` DATETIME(3) NULL,
    `approvedById` TEXT NULL,
    `approvedAt` DATETIME(3) NULL,
    `cancelledById` TEXT NULL,
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StockTake_status_openedAt_idx`(`status`, `openedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StockTakeLine` (
    `id` VARCHAR(191) NOT NULL,
    `stockTakeId` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `expectedAtOpen` INTEGER NOT NULL,
    `expectedQuantity` INTEGER NULL,
    `countedQuantity` INTEGER NULL,
    `variance` INTEGER NULL,
    `countedById` TEXT NULL,
    `countedAt` DATETIME(3) NULL,
    `movementId` TEXT NULL,

    INDEX `StockTakeLine_variantId_idx`(`variantId`),
    UNIQUE INDEX `StockTakeLine_stockTakeId_variantId_key`(`stockTakeId`, `variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `LowStockAlert` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `eventId` VARCHAR(191) NOT NULL,
    `availableAtAlert` INTEGER NOT NULL,
    `status` ENUM('PENDING', 'SENT', 'DROPPED') NOT NULL DEFAULT 'PENDING',
    `digestId` VARCHAR(191) NULL,
    `availableAtDigest` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolvedAt` DATETIME(3) NULL,

    UNIQUE INDEX `LowStockAlert_eventId_key`(`eventId`),
    INDEX `LowStockAlert_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `LowStockAlert_digestId_idx`(`digestId`),
    INDEX `LowStockAlert_locationId_idx`(`locationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PriceChange` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `field` ENUM('PRICE', 'BASE_PRICE') NOT NULL,
    `oldValue` DECIMAL(14, 2) NULL,
    `newValue` DECIMAL(14, 2) NOT NULL,
    `currency` ENUM('GHS', 'USD', 'EUR', 'GBP', 'NGN') NOT NULL,
    `source` ENUM('ADMIN_EDIT', 'VARIANT_CREATED', 'TAX_RATE_CHANGE', 'MIGRATION', 'IMPORT') NOT NULL,
    `reason` TEXT NULL,
    `actorId` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PriceChange_variantId_createdAt_idx`(`variantId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PromotionTier` (
    `id` VARCHAR(191) NOT NULL,
    `promotionId` VARCHAR(191) NOT NULL,
    `minimumQuantity` INTEGER NULL,
    `minimumSpend` DECIMAL(14, 2) NULL,
    `value` DECIMAL(14, 2) NOT NULL,

    INDEX `PromotionTier_promotionId_idx`(`promotionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Promotion` (
    `id` VARCHAR(191) NOT NULL,
    `name` TEXT NOT NULL,
    `description` TEXT NULL,
    `scope` ENUM('SKU', 'PRODUCT', 'CATEGORY', 'BRAND', 'CART') NOT NULL,
    `type` ENUM('PERCENT', 'AMOUNT_OFF', 'FIXED_PRICE', 'BXGY', 'TIERED', 'FREE_SHIPPING') NOT NULL,
    `value` DECIMAL(14, 2) NULL,
    `buyQuantity` INTEGER NULL,
    `getQuantity` INTEGER NULL,
    `maxApplications` INTEGER NULL,
    `tierValueType` ENUM('PERCENT', 'AMOUNT_OFF', 'FIXED_PRICE', 'BXGY', 'TIERED', 'FREE_SHIPPING') NULL,
    `minimumSpend` DECIMAL(14, 2) NULL,
    `minimumQuantity` INTEGER NULL,
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT false,
    `priority` INTEGER NOT NULL DEFAULT 0,
    `stackingGroup` VARCHAR(191) NOT NULL DEFAULT 'default',
    `exclusive` BOOLEAN NOT NULL DEFAULT false,
    `requiresCoupon` BOOLEAN NOT NULL DEFAULT false,
    `usageLimit` INTEGER NULL,
    `usedCount` INTEGER NOT NULL DEFAULT 0,
    `unitCap` INTEGER NULL,
    `unitsUsed` INTEGER NOT NULL DEFAULT 0,
    `perCustomerLimit` INTEGER NULL,
    `firstOrderOnly` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Promotion_isActive_startsAt_endsAt_idx`(`isActive`, `startsAt`, `endsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CouponCode` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(50) NOT NULL,
    `promotionId` VARCHAR(191) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `usageLimit` INTEGER NULL,
    `usedCount` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CouponCode_code_key`(`code`),
    INDEX `CouponCode_promotionId_idx`(`promotionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Redemption` (
    `id` VARCHAR(191) NOT NULL,
    `promotionId` VARCHAR(191) NOT NULL,
    `couponCodeId` VARCHAR(191) NULL,
    `customerId` VARCHAR(191) NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `status` ENUM('RESERVED', 'RELEASED') NOT NULL DEFAULT 'RESERVED',
    `units` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `releasedAt` DATETIME(3) NULL,

    INDEX `Redemption_promotionId_customerId_status_idx`(`promotionId`, `customerId`, `status`),
    INDEX `Redemption_couponCodeId_idx`(`couponCodeId`),
    INDEX `Redemption_customerId_idx`(`customerId`),
    INDEX `Redemption_orderId_idx`(`orderId`),
    UNIQUE INDEX `Redemption_promotionId_customerId_orderId_key`(`promotionId`, `customerId`, `orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CustomerGroup` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `description` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CustomerGroup_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CustomerGroupMember` (
    `groupId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CustomerGroupMember_userId_idx`(`userId`),
    PRIMARY KEY (`groupId`, `userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PriceList` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `description` TEXT NULL,
    `currency` ENUM('GHS', 'USD', 'EUR', 'GBP', 'NGN') NOT NULL DEFAULT 'GHS',
    `isActive` BOOLEAN NOT NULL DEFAULT false,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `priority` INTEGER NOT NULL DEFAULT 0,
    `allowPromotions` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PriceList_name_key`(`name`),
    INDEX `PriceList_isActive_idx`(`isActive`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PriceListEntry` (
    `id` VARCHAR(191) NOT NULL,
    `priceListId` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `price` DECIMAL(14, 2) NOT NULL,
    `minQuantity` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PriceListEntry_variantId_idx`(`variantId`),
    UNIQUE INDEX `PriceListEntry_priceListId_variantId_key`(`priceListId`, `variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PriceListTier` (
    `id` VARCHAR(191) NOT NULL,
    `entryId` VARCHAR(191) NOT NULL,
    `minQuantity` INTEGER NOT NULL,
    `price` DECIMAL(14, 2) NOT NULL,

    UNIQUE INDEX `PriceListTier_entryId_minQuantity_key`(`entryId`, `minQuantity`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CodBlacklistEntry` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('PHONE', 'GHANA_POST_GPS', 'STREET_ADDRESS') NOT NULL,
    `value` VARCHAR(301) NOT NULL,
    `reason` TEXT NOT NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `CodBlacklistEntry_kind_value_key`(`kind`, `value`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SerialUnit` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `serial` VARCHAR(191) NOT NULL,
    `status` ENUM('IN_STOCK', 'ASSIGNED', 'SOLD', 'IN_TRANSIT', 'WRITTEN_OFF') NOT NULL DEFAULT 'IN_STOCK',
    `locationId` VARCHAR(191) NULL,
    `orderItemId` VARCHAR(191) NULL,
    `shipmentItemId` VARCHAR(191) NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `soldAt` DATETIME(3) NULL,
    `warrantyStartsAt` DATETIME(3) NULL,
    `warrantyEndsAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SerialUnit_serial_idx`(`serial`),
    INDEX `SerialUnit_orderItemId_idx`(`orderItemId`),
    INDEX `SerialUnit_shipmentItemId_idx`(`shipmentItemId`),
    INDEX `SerialUnit_variantId_locationId_status_idx`(`variantId`, `locationId`, `status`),
    UNIQUE INDEX `SerialUnit_variantId_serial_key`(`variantId`, `serial`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SerialUnitEvent` (
    `id` VARCHAR(191) NOT NULL,
    `serialUnitId` VARCHAR(191) NOT NULL,
    `from` ENUM('IN_STOCK', 'ASSIGNED', 'SOLD', 'IN_TRANSIT', 'WRITTEN_OFF') NULL,
    `to` ENUM('IN_STOCK', 'ASSIGNED', 'SOLD', 'IN_TRANSIT', 'WRITTEN_OFF') NOT NULL,
    `locationId` TEXT NULL,
    `orderItemId` TEXT NULL,
    `movementId` TEXT NULL,
    `refType` VARCHAR(191) NULL,
    `refId` VARCHAR(191) NULL,
    `actorId` TEXT NULL,
    `note` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SerialUnitEvent_serialUnitId_createdAt_idx`(`serialUnitId`, `createdAt`),
    INDEX `SerialUnitEvent_refType_refId_idx`(`refType`, `refId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Supplier` (
    `id` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) COLLATE utf8mb4_unicode_520_ci NOT NULL,
    `nameKey` VARCHAR(200) NOT NULL,
    `contactName` VARCHAR(200) COLLATE utf8mb4_unicode_520_ci NULL,
    `phone` VARCHAR(50) COLLATE utf8mb4_unicode_520_ci NULL,
    `email` VARCHAR(320) COLLATE utf8mb4_unicode_520_ci NULL,
    `address` VARCHAR(1000) NULL,
    `notes` VARCHAR(2000) NULL,
    `currency` ENUM('GHS', 'USD', 'EUR', 'GBP', 'NGN') NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Supplier_storeId_nameKey_key`(`storeId`, `nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PurchaseOrder` (
    `id` VARCHAR(191) NOT NULL,
    `number` INTEGER NOT NULL AUTO_INCREMENT,
    `supplierId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `status` ENUM('DRAFT', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `currency` ENUM('GHS', 'USD', 'EUR', 'GBP', 'NGN') NOT NULL,
    `expectedAt` DATETIME(3) NULL,
    `note` VARCHAR(1000) NULL,
    `createdById` TEXT NOT NULL,
    `sentById` TEXT NULL,
    `sentAt` DATETIME(3) NULL,
    `closedById` TEXT NULL,
    `closedAt` DATETIME(3) NULL,
    `closeReason` VARCHAR(500) NULL,
    `cancelledById` TEXT NULL,
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PurchaseOrder_number_key`(`number`),
    INDEX `PurchaseOrder_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `PurchaseOrder_supplierId_idx`(`supplierId`),
    INDEX `PurchaseOrder_locationId_idx`(`locationId`),
    INDEX `PurchaseOrder_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PurchaseOrderLine` (
    `id` VARCHAR(191) NOT NULL,
    `purchaseOrderId` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `quantityOrdered` INTEGER NOT NULL,
    `unitCost` DECIMAL(14, 4) NOT NULL,
    `quantityReceived` INTEGER NOT NULL DEFAULT 0,

    INDEX `PurchaseOrderLine_variantId_idx`(`variantId`),
    UNIQUE INDEX `PurchaseOrderLine_purchaseOrderId_variantId_key`(`purchaseOrderId`, `variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PurchaseOrderReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `purchaseOrderId` VARCHAR(191) NOT NULL,
    `receivedById` TEXT NOT NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `note` VARCHAR(500) NULL,

    INDEX `PurchaseOrderReceipt_purchaseOrderId_idx`(`purchaseOrderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PurchaseOrderReceiptLine` (
    `id` VARCHAR(191) NOT NULL,
    `receiptId` VARCHAR(191) NOT NULL,
    `lineId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unitCost` DECIMAL(14, 4) NOT NULL,
    `lotId` VARCHAR(191) NULL,
    `movementId` TEXT NOT NULL,

    INDEX `PurchaseOrderReceiptLine_lineId_idx`(`lineId`),
    INDEX `PurchaseOrderReceiptLine_lotId_idx`(`lotId`),
    UNIQUE INDEX `PurchaseOrderReceiptLine_receiptId_lineId_key`(`receiptId`, `lineId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CostChange` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `oldValue` DECIMAL(14, 4) NULL,
    `newValue` DECIMAL(14, 4) NOT NULL,
    `currency` ENUM('GHS', 'USD', 'EUR', 'GBP', 'NGN') NOT NULL,
    `source` ENUM('PURCHASE_ORDER', 'MANUAL') NOT NULL,
    `refType` TEXT NULL,
    `refId` TEXT NULL,
    `reason` VARCHAR(500) NULL,
    `actorId` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CostChange_variantId_createdAt_idx`(`variantId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SearchSynonym` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('TWO_WAY', 'ONE_WAY') NOT NULL,
    `term` VARCHAR(100) NULL,
    `synonyms` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Notification` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `templateKey` TEXT NOT NULL,
    `templateVersion` INTEGER NOT NULL,
    `locale` VARCHAR(191) NOT NULL DEFAULT 'en',
    `category` ENUM('TRANSACTIONAL', 'MARKETING') NOT NULL,
    `channel` ENUM('EMAIL', 'SMS', 'IN_APP') NOT NULL,
    `status` ENUM('QUEUED', 'SENT', 'FAILED', 'SKIPPED') NOT NULL DEFAULT 'QUEUED',
    `dedupeKey` VARCHAR(191) NOT NULL,
    `providerMessageId` TEXT NULL,
    `providerStatus` TEXT NULL,
    `errorCode` TEXT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `sentAt` DATETIME(3) NULL,
    `title` TEXT NULL,
    `body` TEXT NULL,
    `refType` VARCHAR(191) NULL,
    `refId` VARCHAR(191) NULL,
    `readAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Notification_dedupeKey_key`(`dedupeKey`),
    INDEX `Notification_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `Notification_refType_refId_idx`(`refType`, `refId`),
    INDEX `Notification_createdAt_idx`(`createdAt`),
    INDEX `Notification_userId_channel_createdAt_id_idx`(`userId`, `channel`, `createdAt` DESC, `id` DESC),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `NotificationPreference` (
    `userId` VARCHAR(191) NOT NULL,
    `category` ENUM('TRANSACTIONAL', 'MARKETING') NOT NULL,
    `channel` ENUM('EMAIL', 'SMS', 'IN_APP') NOT NULL,
    `enabled` BOOLEAN NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`, `category`, `channel`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ConsentEvent` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `category` ENUM('TRANSACTIONAL', 'MARKETING') NOT NULL,
    `channel` ENUM('EMAIL', 'SMS', 'IN_APP') NOT NULL,
    `action` ENUM('GRANTED', 'WITHDRAWN') NOT NULL,
    `source` ENUM('CHECKOUT', 'ACCOUNT_SETTINGS', 'STAFF_REQUEST', 'EMAIL_LINK', 'ACCOUNT_CLOSED') NOT NULL,
    `actorId` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ConsentEvent_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SavedCartItem` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SavedCartItem_variantId_idx`(`variantId`),
    UNIQUE INDEX `SavedCartItem_userId_variantId_key`(`userId`, `variantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AbandonedCartReminder` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `cartStateHash` VARCHAR(191) NOT NULL,
    `sentAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AbandonedCartReminder_userId_sentAt_idx`(`userId`, `sentAt`),
    UNIQUE INDEX `AbandonedCartReminder_userId_cartStateHash_key`(`userId`, `cartStateHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `LoyaltyAccount` (
    `userId` VARCHAR(191) NOT NULL,
    `balance` INTEGER NOT NULL DEFAULT 0,
    `debt` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `LoyaltyLot` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `transactionId` VARCHAR(191) NOT NULL,
    `points` INTEGER NOT NULL,
    `remaining` INTEGER NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `expiryReminderSentAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `LoyaltyLot_transactionId_key`(`transactionId`),
    INDEX `LoyaltyLot_userId_expiresAt_idx`(`userId`, `expiresAt`),
    INDEX `LoyaltyLot_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `LoyaltyTransaction` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `type` ENUM('EARN', 'REDEEM', 'REDEEM_RETURN', 'REVERSE', 'EXPIRE', 'ADJUST', 'REFERRAL') NOT NULL,
    `points` INTEGER NOT NULL,
    `debtChange` INTEGER NOT NULL DEFAULT 0,
    `orderId` VARCHAR(191) NULL,
    `lotId` TEXT NULL,
    `draws` JSON NULL,
    `referralId` VARCHAR(191) NULL,
    `reason` VARCHAR(500) NULL,
    `actorId` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `LoyaltyTransaction_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `LoyaltyTransaction_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Referral` (
    `id` VARCHAR(191) NOT NULL,
    `referrerId` VARCHAR(191) NOT NULL,
    `refereeId` VARCHAR(191) NOT NULL,
    `status` ENUM('PENDING', 'REWARDED', 'REVERSED', 'DISQUALIFIED') NOT NULL DEFAULT 'PENDING',
    `orderId` TEXT NULL,
    `disqualifiedReason` VARCHAR(40) NULL,
    `velocityFlagged` BOOLEAN NOT NULL DEFAULT false,
    `referrerPoints` INTEGER NOT NULL DEFAULT 0,
    `refereePoints` INTEGER NOT NULL DEFAULT 0,
    `rewardedAt` DATETIME(3) NULL,
    `reversedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Referral_refereeId_key`(`refereeId`),
    INDEX `Referral_referrerId_createdAt_idx`(`referrerId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ImportJob` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('PRODUCTS', 'PRICES', 'STOCK') NOT NULL,
    `status` ENUM('QUEUED', 'VALIDATING', 'VALIDATED', 'APPLYING', 'COMPLETED', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'QUEUED',
    `format` ENUM('CSV', 'XLSX') NOT NULL,
    `fileName` VARCHAR(255) NOT NULL,
    `sheetName` VARCHAR(100) NULL,
    `fileSize` INTEGER NOT NULL,
    `file` LONGBLOB NULL,
    `applyAfterValidation` BOOLEAN NOT NULL DEFAULT false,
    `applyRuns` INTEGER NOT NULL DEFAULT 0,
    `totalRows` INTEGER NOT NULL DEFAULT 0,
    `validRows` INTEGER NOT NULL DEFAULT 0,
    `invalidRows` INTEGER NOT NULL DEFAULT 0,
    `appliedRows` INTEGER NOT NULL DEFAULT 0,
    `skippedRows` INTEGER NOT NULL DEFAULT 0,
    `failedRows` INTEGER NOT NULL DEFAULT 0,
    `error` VARCHAR(1000) NULL,
    `createdById` TEXT NOT NULL,
    `appliedById` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `validatedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,

    INDEX `ImportJob_kind_createdAt_idx`(`kind`, `createdAt`),
    INDEX `ImportJob_status_createdAt_idx`(`status`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ImportRow` (
    `id` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NOT NULL,
    `rowNumber` INTEGER NOT NULL,
    `sku` VARCHAR(255) NULL,
    `status` ENUM('VALID', 'INVALID', 'APPLIED', 'SKIPPED', 'FAILED') NOT NULL,
    `action` ENUM('CREATE', 'UPDATE', 'NONE') NOT NULL DEFAULT 'NONE',
    `values` JSON NOT NULL,
    `errors` JSON NULL,
    `warnings` JSON NULL,
    `entityId` TEXT NULL,
    `appliedAt` DATETIME(3) NULL,

    INDEX `ImportRow_jobId_status_idx`(`jobId`, `status`),
    UNIQUE INDEX `ImportRow_jobId_rowNumber_key`(`jobId`, `rowNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SlugRedirect` (
    `id` VARCHAR(191) NOT NULL,
    `entityType` ENUM('PRODUCT', 'CATEGORY', 'SUB_CATEGORY', 'BRAND', 'COLLECTION') NOT NULL,
    `fromSlug` VARCHAR(100) NOT NULL,
    `productId` VARCHAR(191) NULL,
    `categoryId` VARCHAR(191) NULL,
    `subCategoryId` VARCHAR(191) NULL,
    `brandId` VARCHAR(191) NULL,
    `collectionId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SlugRedirect_productId_idx`(`productId`),
    INDEX `SlugRedirect_categoryId_idx`(`categoryId`),
    INDEX `SlugRedirect_subCategoryId_idx`(`subCategoryId`),
    INDEX `SlugRedirect_brandId_idx`(`brandId`),
    INDEX `SlugRedirect_collectionId_idx`(`collectionId`),
    UNIQUE INDEX `SlugRedirect_entityType_fromSlug_key`(`entityType`, `fromSlug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Collection` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `slug` VARCHAR(100) NOT NULL DEFAULT '',
    `description` MEDIUMTEXT NULL,
    `imageUrl` TEXT NULL,
    `type` ENUM('MANUAL', 'RULE') NOT NULL,
    `rules` JSON NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `metaTitle` VARCHAR(120) NULL,
    `metaDescription` VARCHAR(320) NULL,
    `ogImageUrl` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Collection_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CollectionProduct` (
    `collectionId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,

    INDEX `CollectionProduct_productId_idx`(`productId`),
    UNIQUE INDEX `CollectionProduct_collectionId_position_key`(`collectionId`, `position`),
    PRIMARY KEY (`collectionId`, `productId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ContentPage` (
    `id` VARCHAR(191) NOT NULL,
    `path` VARCHAR(500) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `body` MEDIUMTEXT NOT NULL,
    `metaTitle` VARCHAR(120) NULL,
    `metaDescription` VARCHAR(320) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ContentPage_path_key`(`path`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Banner` (
    `id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(120) NOT NULL,
    `subtitle` VARCHAR(240) NULL,
    `altText` VARCHAR(240) NULL,
    `imageUrl` TEXT NOT NULL,
    `mobileImageUrl` TEXT NULL,
    `placement` VARCHAR(50) NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `linkProductId` VARCHAR(191) NULL,
    `linkCategoryId` VARCHAR(191) NULL,
    `linkCollectionId` VARCHAR(191) NULL,
    `linkPath` VARCHAR(500) NULL,
    `linkUrl` VARCHAR(2000) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Banner_placement_position_idx`(`placement`, `position`),
    INDEX `Banner_linkProductId_idx`(`linkProductId`),
    INDEX `Banner_linkCategoryId_idx`(`linkCategoryId`),
    INDEX `Banner_linkCollectionId_idx`(`linkCollectionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `HomepageSection` (
    `id` VARCHAR(191) NOT NULL,
    `type` ENUM('PRODUCT_CAROUSEL', 'CATEGORY_GRID', 'BANNER_STRIP', 'RICH_TEXT', 'BRAND_STRIP') NOT NULL,
    `title` VARCHAR(120) NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `config` JSON NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `HomepageSection_position_idx`(`position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PathRedirect` (
    `id` VARCHAR(191) NOT NULL,
    `fromPath` VARCHAR(500) NOT NULL,
    `toPath` VARCHAR(500) NOT NULL,
    `statusCode` INTEGER NOT NULL DEFAULT 301,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PathRedirect_fromPath_key`(`fromPath`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AnalyticsDailySales` (
    `day` DATE NOT NULL,
    `paidOrders` INTEGER NOT NULL,
    `unitsSold` INTEGER NOT NULL,
    `grossRevenue` DECIMAL(14, 2) NOT NULL,
    `itemSales` DECIMAL(14, 2) NOT NULL,
    `itemDiscounts` DECIMAL(14, 2) NOT NULL,
    `orderDiscounts` DECIMAL(14, 2) NOT NULL,
    `loyaltyDiscounts` DECIMAL(14, 2) NOT NULL,
    `shipping` DECIMAL(14, 2) NOT NULL,
    `shippingDiscounts` DECIMAL(14, 2) NOT NULL,
    `tax` DECIMAL(14, 2) NOT NULL,
    `refundCount` INTEGER NOT NULL,
    `refunds` DECIMAL(14, 2) NOT NULL,
    `refundedShipping` DECIMAL(14, 2) NOT NULL,
    `refundedTax` DECIMAL(14, 2) NOT NULL,
    `unallocatedRefunds` DECIMAL(14, 2) NOT NULL,
    `ordersPlaced` INTEGER NOT NULL,
    `cartsStarted` INTEGER NOT NULL DEFAULT 0,
    `checkoutQuotes` INTEGER NOT NULL DEFAULT 0,
    `computedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AnalyticsDailyVariant` (
    `day` DATE NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `unitsSold` INTEGER NOT NULL,
    `sales` DECIMAL(14, 2) NOT NULL,
    `unitsRefunded` INTEGER NOT NULL,
    `refunds` DECIMAL(14, 2) NOT NULL,
    `unitsRestocked` INTEGER NOT NULL,
    `costedNetSales` DECIMAL(14, 2) NOT NULL,
    `cogs` DECIMAL(16, 4) NOT NULL,
    `unknownCostUnits` INTEGER NOT NULL,
    `unknownCostNetSales` DECIMAL(14, 2) NOT NULL,

    INDEX `AnalyticsDailyVariant_productId_day_idx`(`productId`, `day`),
    PRIMARY KEY (`day`, `variantId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AnalyticsDailyPromotion` (
    `day` DATE NOT NULL,
    `promotionId` VARCHAR(191) NOT NULL,
    `couponCode` VARCHAR(191) NOT NULL DEFAULT '',
    `orders` INTEGER NOT NULL,
    `discount` DECIMAL(14, 2) NOT NULL,
    `revenue` DECIMAL(14, 2) NOT NULL,
    `units` INTEGER NOT NULL,

    INDEX `AnalyticsDailyPromotion_promotionId_day_idx`(`promotionId`, `day`),
    PRIMARY KEY (`day`, `promotionId`, `couponCode`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AnalyticsDailyCustomer` (
    `day` DATE NOT NULL,
    `customerKey` VARCHAR(191) NOT NULL,
    `orders` INTEGER NOT NULL,
    `revenue` DECIMAL(14, 2) NOT NULL,
    `refunds` DECIMAL(14, 2) NOT NULL,

    INDEX `AnalyticsDailyCustomer_customerKey_day_idx`(`customerKey`, `day`),
    PRIMARY KEY (`day`, `customerKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StoreFeature` (
    `id` VARCHAR(191) NOT NULL,
    `storeId` VARCHAR(191) NOT NULL,
    `key` ENUM('GUEST_CHECKOUT', 'LOYALTY', 'REFERRALS', 'REVIEWS', 'PRODUCT_QA', 'RECENTLY_VIEWED', 'RETURNS', 'ABANDONED_CART_REMINDERS', 'SAVED_FOR_LATER', 'WISHLIST', 'CASH_ON_DELIVERY') NOT NULL,
    `enabled` BOOLEAN NOT NULL,
    `updatedById` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `StoreFeature_storeId_key_key`(`storeId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `TransactionLock` (
    `id` INTEGER NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_CategoryToPromotion` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_CategoryToPromotion_AB_unique`(`A`, `B`),
    INDEX `_CategoryToPromotion_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_PromotionRewardCategories` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_PromotionRewardCategories_AB_unique`(`A`, `B`),
    INDEX `_PromotionRewardCategories_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_BrandToPromotion` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_BrandToPromotion_AB_unique`(`A`, `B`),
    INDEX `_BrandToPromotion_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_PromotionRewardBrands` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_PromotionRewardBrands_AB_unique`(`A`, `B`),
    INDEX `_PromotionRewardBrands_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_ProductToTag` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_ProductToTag_AB_unique`(`A`, `B`),
    INDEX `_ProductToTag_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_ProductToPromotion` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_ProductToPromotion_AB_unique`(`A`, `B`),
    INDEX `_ProductToPromotion_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_PromotionRewardProducts` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_PromotionRewardProducts_AB_unique`(`A`, `B`),
    INDEX `_PromotionRewardProducts_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_ProductToWishList` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_ProductToWishList_AB_unique`(`A`, `B`),
    INDEX `_ProductToWishList_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_PromotionToVariant` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_PromotionToVariant_AB_unique`(`A`, `B`),
    INDEX `_PromotionToVariant_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_PromotionRewardVariants` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_PromotionRewardVariants_AB_unique`(`A`, `B`),
    INDEX `_PromotionRewardVariants_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_PromotionToShippingZone` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_PromotionToShippingZone_AB_unique`(`A`, `B`),
    INDEX `_PromotionToShippingZone_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_CustomerGroupToPromotion` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_CustomerGroupToPromotion_AB_unique`(`A`, `B`),
    INDEX `_CustomerGroupToPromotion_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `_CustomerGroupToPriceList` (
    `A` VARCHAR(191) NOT NULL,
    `B` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `_CustomerGroupToPriceList_AB_unique`(`A`, `B`),
    INDEX `_CustomerGroupToPriceList_B_index`(`B`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `MfaRecoveryCode` ADD CONSTRAINT `MfaRecoveryCode_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `RefreshToken` ADD CONSTRAINT `RefreshToken_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `AuthProvider` ADD CONSTRAINT `AuthProvider_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Address` ADD CONSTRAINT `Address_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SubCategory` ADD CONSTRAINT `SubCategory_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `Category`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Variant` ADD CONSTRAINT `Variant_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `AttributeDefinition` ADD CONSTRAINT `AttributeDefinition_productTypeId_fkey` FOREIGN KEY (`productTypeId`) REFERENCES `ProductType`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Product` ADD CONSTRAINT `Product_productTypeId_fkey` FOREIGN KEY (`productTypeId`) REFERENCES `ProductType`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Product` ADD CONSTRAINT `Product_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `Category`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Product` ADD CONSTRAINT `Product_subcategoryId_fkey` FOREIGN KEY (`subcategoryId`) REFERENCES `SubCategory`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Product` ADD CONSTRAINT `Product_brandId_fkey` FOREIGN KEY (`brandId`) REFERENCES `Brand`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ProductRelation` ADD CONSTRAINT `ProductRelation_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ProductRelation` ADD CONSTRAINT `ProductRelation_relatedProductId_fkey` FOREIGN KEY (`relatedProductId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Review` ADD CONSTRAINT `Review_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Review` ADD CONSTRAINT `Review_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Review` ADD CONSTRAINT `Review_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReviewPhoto` ADD CONSTRAINT `ReviewPhoto_reviewId_fkey` FOREIGN KEY (`reviewId`) REFERENCES `Review`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReviewReport` ADD CONSTRAINT `ReviewReport_reviewId_fkey` FOREIGN KEY (`reviewId`) REFERENCES `Review`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReviewReport` ADD CONSTRAINT `ReviewReport_reporterId_fkey` FOREIGN KEY (`reporterId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ProductQuestion` ADD CONSTRAINT `ProductQuestion_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ProductQuestion` ADD CONSTRAINT `ProductQuestion_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ProductQuestionReport` ADD CONSTRAINT `ProductQuestionReport_questionId_fkey` FOREIGN KEY (`questionId`) REFERENCES `ProductQuestion`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ProductQuestionReport` ADD CONSTRAINT `ProductQuestionReport_reporterId_fkey` FOREIGN KEY (`reporterId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SupportThread` ADD CONSTRAINT `SupportThread_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SupportThread` ADD CONSTRAINT `SupportThread_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SupportMessage` ADD CONSTRAINT `SupportMessage_threadId_fkey` FOREIGN KEY (`threadId`) REFERENCES `SupportThread`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SupportMessage` ADD CONSTRAINT `SupportMessage_staffId_fkey` FOREIGN KEY (`staffId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `RecentlyViewedProduct` ADD CONSTRAINT `RecentlyViewedProduct_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `RecentlyViewedProduct` ADD CONSTRAINT `RecentlyViewedProduct_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Cart` ADD CONSTRAINT `Cart_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CartItem` ADD CONSTRAINT `CartItem_cartId_fkey` FOREIGN KEY (`cartId`) REFERENCES `Cart`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CartItem` ADD CONSTRAINT `CartItem_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CartItem` ADD CONSTRAINT `CartItem_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_shippingAddressId_fkey` FOREIGN KEY (`shippingAddressId`) REFERENCES `Address`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_pickupLocationId_fkey` FOREIGN KEY (`pickupLocationId`) REFERENCES `PickupLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_couponCodeId_fkey` FOREIGN KEY (`couponCodeId`) REFERENCES `CouponCode`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_placedById_fkey` FOREIGN KEY (`placedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_stockLocationId_fkey` FOREIGN KEY (`stockLocationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `OrderItem` ADD CONSTRAINT `OrderItem_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `OrderItem` ADD CONSTRAINT `OrderItem_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `OrderItem` ADD CONSTRAINT `OrderItem_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `OrderAdjustment` ADD CONSTRAINT `OrderAdjustment_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `OrderAdjustment` ADD CONSTRAINT `OrderAdjustment_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `OrderLineTax` ADD CONSTRAINT `OrderLineTax_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PaymentIntent` ADD CONSTRAINT `PaymentIntent_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PaymentAttempt` ADD CONSTRAINT `PaymentAttempt_intentId_fkey` FOREIGN KEY (`intentId`) REFERENCES `PaymentIntent`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Refund` ADD CONSTRAINT `Refund_attemptId_fkey` FOREIGN KEY (`attemptId`) REFERENCES `PaymentAttempt`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Refund` ADD CONSTRAINT `Refund_returnRequestId_fkey` FOREIGN KEY (`returnRequestId`) REFERENCES `ReturnRequest`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashRefundPayout` ADD CONSTRAINT `CashRefundPayout_refundId_fkey` FOREIGN KEY (`refundId`) REFERENCES `Refund`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashRefundPayout` ADD CONSTRAINT `CashRefundPayout_paidOutById_fkey` FOREIGN KEY (`paidOutById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashRefundPayout` ADD CONSTRAINT `CashRefundPayout_remittanceId_fkey` FOREIGN KEY (`remittanceId`) REFERENCES `CashRemittance`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `RefundLine` ADD CONSTRAINT `RefundLine_refundId_fkey` FOREIGN KEY (`refundId`) REFERENCES `Refund`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `RefundLine` ADD CONSTRAINT `RefundLine_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashCollection` ADD CONSTRAINT `CashCollection_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashCollection` ADD CONSTRAINT `CashCollection_attemptId_fkey` FOREIGN KEY (`attemptId`) REFERENCES `PaymentAttempt`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashCollection` ADD CONSTRAINT `CashCollection_riderId_fkey` FOREIGN KEY (`riderId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashCollection` ADD CONSTRAINT `CashCollection_remittanceId_fkey` FOREIGN KEY (`remittanceId`) REFERENCES `CashRemittance`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashRemittance` ADD CONSTRAINT `CashRemittance_riderId_fkey` FOREIGN KEY (`riderId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CashRemittance` ADD CONSTRAINT `CashRemittance_receivedById_fkey` FOREIGN KEY (`receivedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `WishList` ADD CONSTRAINT `WishList_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `AuditLog` ADD CONSTRAINT `AuditLog_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Shipment` ADD CONSTRAINT `Shipment_riderId_fkey` FOREIGN KEY (`riderId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Shipment` ADD CONSTRAINT `Shipment_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ProofOfDelivery` ADD CONSTRAINT `ProofOfDelivery_shipmentId_fkey` FOREIGN KEY (`shipmentId`) REFERENCES `Shipment`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ProofOfDelivery` ADD CONSTRAINT `ProofOfDelivery_deliveredById_fkey` FOREIGN KEY (`deliveredById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ShipmentItem` ADD CONSTRAINT `ShipmentItem_shipmentId_fkey` FOREIGN KEY (`shipmentId`) REFERENCES `Shipment`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ShipmentItem` ADD CONSTRAINT `ShipmentItem_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `OrderStatusEvent` ADD CONSTRAINT `OrderStatusEvent_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ShipmentStatusEvent` ADD CONSTRAINT `ShipmentStatusEvent_shipmentId_fkey` FOREIGN KEY (`shipmentId`) REFERENCES `Shipment`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReturnRequest` ADD CONSTRAINT `ReturnRequest_replacementOrderId_fkey` FOREIGN KEY (`replacementOrderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReturnRequest` ADD CONSTRAINT `ReturnRequest_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReturnRequest` ADD CONSTRAINT `ReturnRequest_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReturnLine` ADD CONSTRAINT `ReturnLine_returnRequestId_fkey` FOREIGN KEY (`returnRequestId`) REFERENCES `ReturnRequest`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReturnLine` ADD CONSTRAINT `ReturnLine_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReturnLine` ADD CONSTRAINT `ReturnLine_exchangeVariantId_fkey` FOREIGN KEY (`exchangeVariantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ReturnStatusEvent` ADD CONSTRAINT `ReturnStatusEvent_returnRequestId_fkey` FOREIGN KEY (`returnRequestId`) REFERENCES `ReturnRequest`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PickupOpeningHours` ADD CONSTRAINT `PickupOpeningHours_pickupLocationId_fkey` FOREIGN KEY (`pickupLocationId`) REFERENCES `PickupLocation`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ZoneArea` ADD CONSTRAINT `ZoneArea_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `ShippingZone`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `RateRule` ADD CONSTRAINT `RateRule_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `ShippingZone`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `DeliverySlot` ADD CONSTRAINT `DeliverySlot_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `ShippingZone`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `DeliverySlotBooking` ADD CONSTRAINT `DeliverySlotBooking_slotId_fkey` FOREIGN KEY (`slotId`) REFERENCES `DeliverySlot`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `DeliveryClosure` ADD CONSTRAINT `DeliveryClosure_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `ShippingZone`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `RateWeightBand` ADD CONSTRAINT `RateWeightBand_rateRuleId_fkey` FOREIGN KEY (`rateRuleId`) REFERENCES `RateRule`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PaymentProviderConfig` ADD CONSTRAINT `PaymentProviderConfig_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `Store`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PaymentProviderConfig` ADD CONSTRAINT `PaymentProviderConfig_updatedById_fkey` FOREIGN KEY (`updatedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `VelocityLimit` ADD CONSTRAINT `VelocityLimit_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `Store`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `OrderReviewFlag` ADD CONSTRAINT `OrderReviewFlag_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Dispute` ADD CONSTRAINT `Dispute_attemptId_fkey` FOREIGN KEY (`attemptId`) REFERENCES `PaymentAttempt`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Dispute` ADD CONSTRAINT `Dispute_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `DisputeNote` ADD CONSTRAINT `DisputeNote_disputeId_fkey` FOREIGN KEY (`disputeId`) REFERENCES `Dispute`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `DisputeEvent` ADD CONSTRAINT `DisputeEvent_disputeId_fkey` FOREIGN KEY (`disputeId`) REFERENCES `Dispute`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StoreMembership` ADD CONSTRAINT `StoreMembership_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StoreMembership` ADD CONSTRAINT `StoreMembership_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `Store`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StoreMembership` ADD CONSTRAINT `StoreMembership_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `StaffRole`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockLocation` ADD CONSTRAINT `StockLocation_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `Store`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockLevel` ADD CONSTRAINT `StockLevel_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockLevel` ADD CONSTRAINT `StockLevel_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockReservation` ADD CONSTRAINT `StockReservation_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockReservation` ADD CONSTRAINT `StockReservation_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockReservation` ADD CONSTRAINT `StockReservation_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockReservation` ADD CONSTRAINT `StockReservation_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ShippingZoneStockLocation` ADD CONSTRAINT `ShippingZoneStockLocation_shippingZoneId_fkey` FOREIGN KEY (`shippingZoneId`) REFERENCES `ShippingZone`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ShippingZoneStockLocation` ADD CONSTRAINT `ShippingZoneStockLocation_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PickupLocationStockLocation` ADD CONSTRAINT `PickupLocationStockLocation_pickupLocationId_fkey` FOREIGN KEY (`pickupLocationId`) REFERENCES `PickupLocation`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PickupLocationStockLocation` ADD CONSTRAINT `PickupLocationStockLocation_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockTransfer` ADD CONSTRAINT `StockTransfer_fromLocationId_fkey` FOREIGN KEY (`fromLocationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockTransfer` ADD CONSTRAINT `StockTransfer_toLocationId_fkey` FOREIGN KEY (`toLocationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockTransferLine` ADD CONSTRAINT `StockTransferLine_transferId_fkey` FOREIGN KEY (`transferId`) REFERENCES `StockTransfer`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockTransferLine` ADD CONSTRAINT `StockTransferLine_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_lotId_fkey` FOREIGN KEY (`lotId`) REFERENCES `Lot`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Lot` ADD CONSTRAINT `Lot_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `LotStock` ADD CONSTRAINT `LotStock_lotId_fkey` FOREIGN KEY (`lotId`) REFERENCES `Lot`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `LotStock` ADD CONSTRAINT `LotStock_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockTake` ADD CONSTRAINT `StockTake_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockTakeLine` ADD CONSTRAINT `StockTakeLine_stockTakeId_fkey` FOREIGN KEY (`stockTakeId`) REFERENCES `StockTake`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockTakeLine` ADD CONSTRAINT `StockTakeLine_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `LowStockAlert` ADD CONSTRAINT `LowStockAlert_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `LowStockAlert` ADD CONSTRAINT `LowStockAlert_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PriceChange` ADD CONSTRAINT `PriceChange_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PromotionTier` ADD CONSTRAINT `PromotionTier_promotionId_fkey` FOREIGN KEY (`promotionId`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CouponCode` ADD CONSTRAINT `CouponCode_promotionId_fkey` FOREIGN KEY (`promotionId`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Redemption` ADD CONSTRAINT `Redemption_promotionId_fkey` FOREIGN KEY (`promotionId`) REFERENCES `Promotion`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Redemption` ADD CONSTRAINT `Redemption_couponCodeId_fkey` FOREIGN KEY (`couponCodeId`) REFERENCES `CouponCode`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Redemption` ADD CONSTRAINT `Redemption_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Redemption` ADD CONSTRAINT `Redemption_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CustomerGroupMember` ADD CONSTRAINT `CustomerGroupMember_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `CustomerGroup`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CustomerGroupMember` ADD CONSTRAINT `CustomerGroupMember_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PriceListEntry` ADD CONSTRAINT `PriceListEntry_priceListId_fkey` FOREIGN KEY (`priceListId`) REFERENCES `PriceList`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PriceListEntry` ADD CONSTRAINT `PriceListEntry_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PriceListTier` ADD CONSTRAINT `PriceListTier_entryId_fkey` FOREIGN KEY (`entryId`) REFERENCES `PriceListEntry`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CodBlacklistEntry` ADD CONSTRAINT `CodBlacklistEntry_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SerialUnit` ADD CONSTRAINT `SerialUnit_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SerialUnit` ADD CONSTRAINT `SerialUnit_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SerialUnit` ADD CONSTRAINT `SerialUnit_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SerialUnit` ADD CONSTRAINT `SerialUnit_shipmentItemId_fkey` FOREIGN KEY (`shipmentItemId`) REFERENCES `ShipmentItem`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SerialUnitEvent` ADD CONSTRAINT `SerialUnitEvent_serialUnitId_fkey` FOREIGN KEY (`serialUnitId`) REFERENCES `SerialUnit`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Supplier` ADD CONSTRAINT `Supplier_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `Store`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseOrder` ADD CONSTRAINT `PurchaseOrder_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `Supplier`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseOrder` ADD CONSTRAINT `PurchaseOrder_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `StockLocation`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseOrderLine` ADD CONSTRAINT `PurchaseOrderLine_purchaseOrderId_fkey` FOREIGN KEY (`purchaseOrderId`) REFERENCES `PurchaseOrder`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseOrderLine` ADD CONSTRAINT `PurchaseOrderLine_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseOrderReceipt` ADD CONSTRAINT `PurchaseOrderReceipt_purchaseOrderId_fkey` FOREIGN KEY (`purchaseOrderId`) REFERENCES `PurchaseOrder`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseOrderReceiptLine` ADD CONSTRAINT `PurchaseOrderReceiptLine_receiptId_fkey` FOREIGN KEY (`receiptId`) REFERENCES `PurchaseOrderReceipt`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseOrderReceiptLine` ADD CONSTRAINT `PurchaseOrderReceiptLine_lineId_fkey` FOREIGN KEY (`lineId`) REFERENCES `PurchaseOrderLine`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseOrderReceiptLine` ADD CONSTRAINT `PurchaseOrderReceiptLine_lotId_fkey` FOREIGN KEY (`lotId`) REFERENCES `Lot`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CostChange` ADD CONSTRAINT `CostChange_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Notification` ADD CONSTRAINT `Notification_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `NotificationPreference` ADD CONSTRAINT `NotificationPreference_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ConsentEvent` ADD CONSTRAINT `ConsentEvent_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SavedCartItem` ADD CONSTRAINT `SavedCartItem_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SavedCartItem` ADD CONSTRAINT `SavedCartItem_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `Variant`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `AbandonedCartReminder` ADD CONSTRAINT `AbandonedCartReminder_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `LoyaltyAccount` ADD CONSTRAINT `LoyaltyAccount_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `LoyaltyLot` ADD CONSTRAINT `LoyaltyLot_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `LoyaltyAccount`(`userId`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `LoyaltyLot` ADD CONSTRAINT `LoyaltyLot_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `LoyaltyTransaction`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `LoyaltyTransaction` ADD CONSTRAINT `LoyaltyTransaction_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `LoyaltyAccount`(`userId`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Referral` ADD CONSTRAINT `Referral_referrerId_fkey` FOREIGN KEY (`referrerId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Referral` ADD CONSTRAINT `Referral_refereeId_fkey` FOREIGN KEY (`refereeId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ImportRow` ADD CONSTRAINT `ImportRow_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `ImportJob`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SlugRedirect` ADD CONSTRAINT `SlugRedirect_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SlugRedirect` ADD CONSTRAINT `SlugRedirect_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `Category`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SlugRedirect` ADD CONSTRAINT `SlugRedirect_subCategoryId_fkey` FOREIGN KEY (`subCategoryId`) REFERENCES `SubCategory`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SlugRedirect` ADD CONSTRAINT `SlugRedirect_brandId_fkey` FOREIGN KEY (`brandId`) REFERENCES `Brand`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `SlugRedirect` ADD CONSTRAINT `SlugRedirect_collectionId_fkey` FOREIGN KEY (`collectionId`) REFERENCES `Collection`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CollectionProduct` ADD CONSTRAINT `CollectionProduct_collectionId_fkey` FOREIGN KEY (`collectionId`) REFERENCES `Collection`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `CollectionProduct` ADD CONSTRAINT `CollectionProduct_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Banner` ADD CONSTRAINT `Banner_linkProductId_fkey` FOREIGN KEY (`linkProductId`) REFERENCES `Product`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Banner` ADD CONSTRAINT `Banner_linkCategoryId_fkey` FOREIGN KEY (`linkCategoryId`) REFERENCES `Category`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Banner` ADD CONSTRAINT `Banner_linkCollectionId_fkey` FOREIGN KEY (`linkCollectionId`) REFERENCES `Collection`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StoreFeature` ADD CONSTRAINT `StoreFeature_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `Store`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `_CategoryToPromotion` ADD CONSTRAINT `_CategoryToPromotion_A_fkey` FOREIGN KEY (`A`) REFERENCES `Category`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_CategoryToPromotion` ADD CONSTRAINT `_CategoryToPromotion_B_fkey` FOREIGN KEY (`B`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionRewardCategories` ADD CONSTRAINT `_PromotionRewardCategories_A_fkey` FOREIGN KEY (`A`) REFERENCES `Category`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionRewardCategories` ADD CONSTRAINT `_PromotionRewardCategories_B_fkey` FOREIGN KEY (`B`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_BrandToPromotion` ADD CONSTRAINT `_BrandToPromotion_A_fkey` FOREIGN KEY (`A`) REFERENCES `Brand`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_BrandToPromotion` ADD CONSTRAINT `_BrandToPromotion_B_fkey` FOREIGN KEY (`B`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionRewardBrands` ADD CONSTRAINT `_PromotionRewardBrands_A_fkey` FOREIGN KEY (`A`) REFERENCES `Brand`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionRewardBrands` ADD CONSTRAINT `_PromotionRewardBrands_B_fkey` FOREIGN KEY (`B`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_ProductToTag` ADD CONSTRAINT `_ProductToTag_A_fkey` FOREIGN KEY (`A`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_ProductToTag` ADD CONSTRAINT `_ProductToTag_B_fkey` FOREIGN KEY (`B`) REFERENCES `Tag`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_ProductToPromotion` ADD CONSTRAINT `_ProductToPromotion_A_fkey` FOREIGN KEY (`A`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_ProductToPromotion` ADD CONSTRAINT `_ProductToPromotion_B_fkey` FOREIGN KEY (`B`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionRewardProducts` ADD CONSTRAINT `_PromotionRewardProducts_A_fkey` FOREIGN KEY (`A`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionRewardProducts` ADD CONSTRAINT `_PromotionRewardProducts_B_fkey` FOREIGN KEY (`B`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_ProductToWishList` ADD CONSTRAINT `_ProductToWishList_A_fkey` FOREIGN KEY (`A`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_ProductToWishList` ADD CONSTRAINT `_ProductToWishList_B_fkey` FOREIGN KEY (`B`) REFERENCES `WishList`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionToVariant` ADD CONSTRAINT `_PromotionToVariant_A_fkey` FOREIGN KEY (`A`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionToVariant` ADD CONSTRAINT `_PromotionToVariant_B_fkey` FOREIGN KEY (`B`) REFERENCES `Variant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionRewardVariants` ADD CONSTRAINT `_PromotionRewardVariants_A_fkey` FOREIGN KEY (`A`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionRewardVariants` ADD CONSTRAINT `_PromotionRewardVariants_B_fkey` FOREIGN KEY (`B`) REFERENCES `Variant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionToShippingZone` ADD CONSTRAINT `_PromotionToShippingZone_A_fkey` FOREIGN KEY (`A`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_PromotionToShippingZone` ADD CONSTRAINT `_PromotionToShippingZone_B_fkey` FOREIGN KEY (`B`) REFERENCES `ShippingZone`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_CustomerGroupToPromotion` ADD CONSTRAINT `_CustomerGroupToPromotion_A_fkey` FOREIGN KEY (`A`) REFERENCES `CustomerGroup`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_CustomerGroupToPromotion` ADD CONSTRAINT `_CustomerGroupToPromotion_B_fkey` FOREIGN KEY (`B`) REFERENCES `Promotion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_CustomerGroupToPriceList` ADD CONSTRAINT `_CustomerGroupToPriceList_A_fkey` FOREIGN KEY (`A`) REFERENCES `CustomerGroup`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `_CustomerGroupToPriceList` ADD CONSTRAINT `_CustomerGroupToPriceList_B_fkey` FOREIGN KEY (`B`) REFERENCES `PriceList`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Partial unique indexes of prisma/schema.prisma (MySQL has no partial index). Each generated column is 1 (Variant:
-- the hash of optionsKey) while the row meets the index's condition and NULL otherwise; NULLs never collide, so the
-- unique index holds only among rows that meet it. The indexes keep their PostgreSQL names; the generated column
-- comes first so that no foreign key takes the index as its own (Prisma would then report the key as drift).
ALTER TABLE `Address`
  ADD COLUMN `isDefaultUnique` TINYINT AS (CASE WHEN `isDefault` THEN 1 END) STORED,
  ADD UNIQUE INDEX `Address_one_default_per_user` (`isDefaultUnique`, `userId`);

ALTER TABLE `LowStockAlert`
  ADD COLUMN `pendingUnique` TINYINT AS (CASE WHEN `status` = 'PENDING' THEN 1 END) STORED,
  ADD UNIQUE INDEX `LowStockAlert_one_pending_per_variant_location` (`pendingUnique`, `variantId`, `locationId`);

ALTER TABLE `LoyaltyTransaction`
  ADD COLUMN `earnUnique` TINYINT AS (CASE WHEN `type` = 'EARN' THEN 1 END) STORED,
  ADD COLUMN `redeemUnique` TINYINT AS (CASE WHEN `type` = 'REDEEM' THEN 1 END) STORED,
  ADD COLUMN `referralUnique` TINYINT AS (CASE WHEN `type` = 'REFERRAL' THEN 1 END) STORED,
  ADD UNIQUE INDEX `LoyaltyTransaction_earn_per_order_key` (`earnUnique`, `orderId`),
  ADD UNIQUE INDEX `LoyaltyTransaction_redeem_per_order_key` (`redeemUnique`, `orderId`),
  ADD UNIQUE INDEX `LoyaltyTransaction_referral_per_account_key` (`referralUnique`, `referralId`, `userId`);

ALTER TABLE `OrderReviewFlag`
  ADD COLUMN `openUnique` TINYINT AS (CASE WHEN `clearedAt` IS NULL THEN 1 END) STORED,
  ADD UNIQUE INDEX `OrderReviewFlag_one_open_per_rule` (`openUnique`, `orderId`, `rule`);

ALTER TABLE `RateRule`
  ADD COLUMN `activeUnique` TINYINT AS (CASE WHEN `isActive` THEN 1 END) STORED,
  ADD UNIQUE INDEX `RateRule_one_active_per_zone_level` (`activeUnique`, `zoneId`, `serviceLevel`);

ALTER TABLE `StockLocation`
  ADD COLUMN `isDefaultUnique` TINYINT AS (CASE WHEN `isDefault` THEN 1 END) STORED,
  ADD UNIQUE INDEX `StockLocation_one_default_per_store` (`isDefaultUnique`, `storeId`);

ALTER TABLE `StockTake`
  ADD COLUMN `openUnique` TINYINT AS (CASE WHEN `status` IN ('OPEN', 'SUBMITTED') THEN 1 END) STORED,
  ADD UNIQUE INDEX `StockTake_one_open_per_location` (`openUnique`, `locationId`);

-- optionsKey (up to 12,599 characters) is too long for an index key, so the index holds its SHA-256.
ALTER TABLE `Variant`
  ADD COLUMN `activeOptionsKeyHash` CHAR(64) AS (CASE WHEN `isActive` THEN SHA2(`optionsKey`, 256) END) STORED,
  ADD UNIQUE INDEX `Variant_productId_optionsKey_key` (`activeOptionsKeyHash`, `productId`);

-- 3. Full-text index for the MySQL product search (ADR-0018 §8); the application keeps searchText (P12-D.3).
ALTER TABLE `Product` ADD FULLTEXT INDEX `Product_searchText_idx` (`searchText`);

-- 4. CHECK constraints of the PostgreSQL migrations, rewritten for MySQL (as of 20261230100000). MySQL and MariaDB
-- refuse a CHECK on a column a foreign key action writes, which is why relations here do not cascade on update
-- (prisma/mysql/schema.prisma). One is left out for that reason: Banner_link_check, whose link columns are ON DELETE
-- SET NULL foreign keys. The banner-link rules (src/content/banners/banner-link.ts) set one link column at most.
ALTER TABLE `Banner`
  ADD CONSTRAINT `Banner_placement_check` CHECK (`placement` REGEXP '^[A-Z][A-Z0-9_]*$'),
  ADD CONSTRAINT `Banner_schedule_check` CHECK ((`startsAt` IS NULL) OR (`endsAt` IS NULL) OR (`endsAt` > `startsAt`));

ALTER TABLE `Brand`
  ADD CONSTRAINT `Brand_slug_check` CHECK (`slug` REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE `Cart`
  ADD CONSTRAINT `Cart_guest_phone_verified` CHECK ((`guestPhoneVerifiedAt` IS NULL) OR (`guestPhone` IS NOT NULL)),
  ADD CONSTRAINT `Cart_owner_or_guest` CHECK (((`userId` IS NOT NULL) AND (`guestTokenHash` IS NULL) AND (`guestExpiresAt` IS NULL) AND (`guestPhone` IS NULL) AND (`guestPhoneVerifiedAt` IS NULL)) OR ((`userId` IS NULL) AND (`guestTokenHash` IS NOT NULL) AND (`guestExpiresAt` IS NOT NULL)));

ALTER TABLE `CashCollection`
  ADD CONSTRAINT `CashCollection_amountTendered_check` CHECK ((`amountTendered` IS NULL) OR (`amountTendered` >= `amount`));

ALTER TABLE `CashRefundPayout`
  ADD CONSTRAINT `CashRefundPayout_amount_positive` CHECK (`amount` > 0);

ALTER TABLE `CashRemittance`
  ADD CONSTRAINT `CashRemittance_amounts_not_negative` CHECK ((`amount` >= 0) AND (`expectedAmount` >= 0)),
  ADD CONSTRAINT `CashRemittance_discrepancy` CHECK (`discrepancy` = (`amount` - `expectedAmount`)),
  ADD CONSTRAINT `CashRemittance_discrepancy_note` CHECK ((`discrepancy` = 0) OR (TRIM(COALESCE(`note`, '')) <> ''));

ALTER TABLE `Category`
  ADD CONSTRAINT `Category_slug_check` CHECK (`slug` REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE `Collection`
  ADD CONSTRAINT `Collection_rules_check` CHECK ((`type` = 'RULE') = (`rules` IS NOT NULL)),
  ADD CONSTRAINT `Collection_schedule_check` CHECK ((`startsAt` IS NULL) OR (`endsAt` IS NULL) OR (`endsAt` > `startsAt`)),
  ADD CONSTRAINT `Collection_slug_check` CHECK (`slug` REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE `CollectionProduct`
  ADD CONSTRAINT `CollectionProduct_position_check` CHECK (`position` >= 0);

ALTER TABLE `ConsentEvent`
  ADD CONSTRAINT `ConsentEvent_marketing_channel` CHECK ((`category` = 'MARKETING') AND (`channel` IN ('EMAIL', 'SMS')));

ALTER TABLE `ContentPage`
  ADD CONSTRAINT `ContentPage_body_check` CHECK ((CHAR_LENGTH(`body`) >= 1) AND (CHAR_LENGTH(`body`) <= 50000)),
  ADD CONSTRAINT `ContentPage_path_check` CHECK (`path` REGEXP '^/[^/?#[:space:]]' AND NOT (`path` REGEXP '/$')),
  ADD CONSTRAINT `ContentPage_schedule_check` CHECK ((`startsAt` IS NULL) OR (`endsAt` IS NULL) OR (`endsAt` > `startsAt`));

ALTER TABLE `CostChange`
  ADD CONSTRAINT `CostChange_values_not_negative` CHECK ((`newValue` >= 0) AND ((`oldValue` IS NULL) OR (`oldValue` >= 0)));

ALTER TABLE `CouponCode`
  ADD CONSTRAINT `CouponCode_code_upper_case` CHECK (`code` = UPPER(`code`)),
  ADD CONSTRAINT `CouponCode_counts_valid` CHECK ((`usedCount` >= 0) AND ((`usageLimit` IS NULL) OR (`usageLimit` >= 0)));

ALTER TABLE `DeliverySlot`
  ADD CONSTRAINT `DeliverySlot_values_check` CHECK ((`startMinute` >= 0) AND (`endMinute` <= 1440) AND (`startMinute` < `endMinute`) AND (`capacity` > 0) AND (`cutoffHours` >= 0));

ALTER TABLE `DeliverySlotBooking`
  ADD CONSTRAINT `DeliverySlotBooking_booked_check` CHECK (`booked` >= 0);

ALTER TABLE `Dispute`
  ADD CONSTRAINT `Dispute_amount_not_negative` CHECK (`amount` >= 0),
  ADD CONSTRAINT `Dispute_resolved_at` CHECK ((`resolvedAt` IS NOT NULL) = (`status` IN ('WON', 'LOST', 'ACCEPTED')));

ALTER TABLE `HomepageSection`
  ADD CONSTRAINT `HomepageSection_schedule_check` CHECK ((`startsAt` IS NULL) OR (`endsAt` IS NULL) OR (`endsAt` > `startsAt`));

ALTER TABLE `ImportJob`
  ADD CONSTRAINT `ImportJob_counts_non_negative` CHECK ((`fileSize` >= 0) AND (`applyRuns` >= 0) AND (`totalRows` >= 0) AND (`validRows` >= 0) AND (`invalidRows` >= 0) AND (`appliedRows` >= 0) AND (`skippedRows` >= 0) AND (`failedRows` >= 0));

ALTER TABLE `ImportRow`
  ADD CONSTRAINT `ImportRow_applied_at_iff_applied` CHECK ((`status` = 'APPLIED') = (`appliedAt` IS NOT NULL));

ALTER TABLE `Lot`
  ADD CONSTRAINT `Lot_lot_number_not_blank` CHECK (TRIM(`lotNumber`) <> ''),
  ADD CONSTRAINT `Lot_manufactured_before_expiry` CHECK ((`manufacturedAt` IS NULL) OR (`manufacturedAt` < `expiresAt`));

ALTER TABLE `LotStock`
  ADD CONSTRAINT `LotStock_onHand_non_negative` CHECK (`onHand` >= 0);

ALTER TABLE `LowStockAlert`
  ADD CONSTRAINT `LowStockAlert_resolution` CHECK (((`status` = 'PENDING') = (`resolvedAt` IS NULL)) AND ((`status` = 'SENT') = ((`digestId` IS NOT NULL) AND (`availableAtDigest` IS NOT NULL))));

ALTER TABLE `LoyaltyAccount`
  ADD CONSTRAINT `LoyaltyAccount_balance_check` CHECK (`balance` >= 0),
  ADD CONSTRAINT `LoyaltyAccount_debt_check` CHECK (`debt` >= 0);

ALTER TABLE `LoyaltyLot`
  ADD CONSTRAINT `LoyaltyLot_remaining_check` CHECK ((`points` > 0) AND (`remaining` >= 0) AND (`remaining` <= `points`));

ALTER TABLE `LoyaltyTransaction`
  ADD CONSTRAINT `LoyaltyTransaction_adjust_reason_check` CHECK ((`type` <> 'ADJUST') OR ((`reason` IS NOT NULL) AND (`actorId` IS NOT NULL))),
  ADD CONSTRAINT `LoyaltyTransaction_change_check` CHECK ((`points` <> 0) OR (`debtChange` <> 0));

ALTER TABLE `Notification`
  ADD CONSTRAINT `Notification_in_app_text` CHECK ((`channel` <> 'IN_APP') OR (`status` <> 'SENT') OR ((`title` IS NOT NULL) AND (`body` IS NOT NULL))),
  ADD CONSTRAINT `Notification_read_in_app` CHECK ((`readAt` IS NULL) OR (`channel` = 'IN_APP')),
  ADD CONSTRAINT `Notification_user_or_ref` CHECK ((`userId` IS NOT NULL) OR ((`refType` IS NOT NULL) AND (`refId` IS NOT NULL)));

ALTER TABLE `NotificationPreference`
  ADD CONSTRAINT `NotificationPreference_transactional_on` CHECK ((`category` <> 'TRANSACTIONAL') OR `enabled`);

ALTER TABLE `Order`
  ADD CONSTRAINT `Order_contact_email` CHECK ((`contactEmail` IS NOT NULL) OR (`guestPhone` IS NOT NULL) OR (`paymentMethod` = 'IN_STORE')),
  ADD CONSTRAINT `Order_contact_phone` CHECK ((`contactPhone` IS NOT NULL) OR (`paymentMethod` = 'IN_STORE')),
  ADD CONSTRAINT `Order_delivery_slot_check` CHECK (((`deliverySlotId` IS NULL) AND (`deliveryDate` IS NULL) AND (`deliveryWindowStart` IS NULL) AND (`deliveryWindowEnd` IS NULL) AND (`deliverySlotReleasedAt` IS NULL)) OR ((`deliverySlotId` IS NOT NULL) AND (`deliveryDate` IS NOT NULL) AND (`deliveryWindowStart` IS NOT NULL) AND (`deliveryWindowEnd` IS NOT NULL))),
  ADD CONSTRAINT `Order_grand_total_not_negative` CHECK (`grandTotal` >= 0),
  ADD CONSTRAINT `Order_guest_paid_online` CHECK ((`guestPhone` IS NULL) OR (`paymentMethod` = 'ONLINE')),
  ADD CONSTRAINT `Order_guest_phone_verified` CHECK ((`guestPhone` IS NULL) = (`guestPhoneVerifiedAt` IS NULL)),
  ADD CONSTRAINT `Order_guest_verified_phone` CHECK ((`userId` IS NOT NULL) OR (`paymentMethod` = 'IN_STORE') OR ((`guestPhone` IS NOT NULL) AND (`guestPhoneVerifiedAt` IS NOT NULL) AND (`contactName` IS NOT NULL))),
  ADD CONSTRAINT `Order_in_store_pickup` CHECK ((`paymentMethod` <> 'IN_STORE') OR (`fulfillmentType` = 'PICKUP')),
  ADD CONSTRAINT `Order_in_store_placed_by` CHECK ((`paymentMethod` = 'IN_STORE') = (`placedById` IS NOT NULL)),
  ADD CONSTRAINT `Order_loyaltyPointsRedeemed_check` CHECK (`loyaltyPointsRedeemed` >= 0),
  ADD CONSTRAINT `Order_priced_totals_complete` CHECK ((`pricingVersion` = 0) OR ((`subtotal` IS NOT NULL) AND (`discountTotal` IS NOT NULL) AND (`taxTotal` IS NOT NULL) AND (`shippingTotal` IS NOT NULL)));

ALTER TABLE `OrderAdjustment`
  ADD CONSTRAINT `OrderAdjustment_reduction_not_positive` CHECK (`amount` <= 0),
  ADD CONSTRAINT `OrderAdjustment_shipping_not_on_line` CHECK ((`target` = 'MERCHANDISE') OR (`orderItemId` IS NULL));

ALTER TABLE `OrderItem`
  ADD CONSTRAINT `OrderItem_unitCost_recorded` CHECK ((`unitCost` IS NULL) OR ((`costRecordedAt` IS NOT NULL) AND (`unitCost` >= 0)));

ALTER TABLE `OrderLineTax`
  ADD CONSTRAINT `OrderLineTax_amounts_not_negative` CHECK ((`amount` >= 0) AND (`base` >= 0) AND (`rate` >= 0));

ALTER TABLE `OrderReviewFlag`
  ADD CONSTRAINT `OrderReviewFlag_cleared_by` CHECK ((`clearedAt` IS NULL) = (`clearedById` IS NULL)),
  ADD CONSTRAINT `OrderReviewFlag_count_above_limit` CHECK ((`limit` >= 1) AND (`count` > `limit`));

ALTER TABLE `PathRedirect`
  ADD CONSTRAINT `PathRedirect_paths_check` CHECK (`fromPath` <> `toPath`),
  ADD CONSTRAINT `PathRedirect_statusCode_check` CHECK (`statusCode` IN (301, 302));

ALTER TABLE `PaymentAttempt`
  ADD CONSTRAINT `PaymentAttempt_channel_check` CHECK (((`channel` IS NULL) <> (`legacyChannel` IS NULL)) AND ((`channel` IS NULL) OR ((`provider` = 'PAYSTACK') AND (`channel` IN ('CARD', 'MOBILE_MONEY'))) OR ((`provider` = 'CASH_ON_DELIVERY') AND (`channel` = 'CASH')) OR ((`provider` = 'IN_STORE') AND (`channel` IN ('CASH', 'MOBILE_MONEY')))));

ALTER TABLE `PaymentProviderConfig`
  ADD CONSTRAINT `PaymentProviderConfig_provider_online` CHECK (`provider` NOT IN ('CASH_ON_DELIVERY', 'IN_STORE'));

ALTER TABLE `PickupLocationStockLocation`
  ADD CONSTRAINT `PickupLocationStockLocation_priority_non_negative` CHECK (`priority` >= 0);

ALTER TABLE `PickupOpeningHours`
  ADD CONSTRAINT `PickupOpeningHours_minutes_check` CHECK ((`opensMinute` >= 0) AND (`closesMinute` <= 1440) AND (`opensMinute` < `closesMinute`));

ALTER TABLE `PriceList`
  ADD CONSTRAINT `PriceList_schedule_valid` CHECK ((`startsAt` IS NULL) OR (`endsAt` IS NULL) OR (`endsAt` > `startsAt`));

ALTER TABLE `PriceListEntry`
  ADD CONSTRAINT `PriceListEntry_valid` CHECK ((`price` > 0) AND (`minQuantity` >= 1));

ALTER TABLE `PriceListTier`
  ADD CONSTRAINT `PriceListTier_valid` CHECK ((`price` > 0) AND (`minQuantity` >= 2));

ALTER TABLE `Product`
  ADD CONSTRAINT `Product_attributes_object` CHECK (JSON_TYPE(`attributes`) = 'OBJECT'),
  ADD CONSTRAINT `Product_rating` CHECK ((LEAST(`rating1Count`, `rating2Count`, `rating3Count`, `rating4Count`, `rating5Count`) >= 0) AND (`ratingCount` = ((((`rating1Count` + `rating2Count`) + `rating3Count`) + `rating4Count`) + `rating5Count`)) AND ((`ratingCount` = 0) = (`ratingAverage` IS NULL))),
  ADD CONSTRAINT `Product_shelfLifeDays_positive` CHECK ((`shelfLifeDays` IS NULL) OR (`shelfLifeDays` > 0)),
  ADD CONSTRAINT `Product_slug_check` CHECK (`slug` REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT `Product_warrantyMonths_range` CHECK ((`warrantyMonths` IS NULL) OR ((`warrantyMonths` >= 1) AND (`warrantyMonths` <= 120)));

ALTER TABLE `ProductQuestion`
  ADD CONSTRAINT `ProductQuestion_answer` CHECK (((`answer` IS NULL) = (`answeredAt` IS NULL)) AND ((`answer` IS NULL) OR (TRIM(`answer`) <> ''))),
  ADD CONSTRAINT `ProductQuestion_body` CHECK (TRIM(`body`) <> ''),
  ADD CONSTRAINT `ProductQuestion_hidden` CHECK ((`status` = 'HIDDEN') = ((`hiddenAt` IS NOT NULL) AND (`hiddenReason` IS NOT NULL)));

ALTER TABLE `ProductRelation`
  ADD CONSTRAINT `ProductRelation_not_self` CHECK (`productId` <> `relatedProductId`),
  ADD CONSTRAINT `ProductRelation_position_non_negative` CHECK (`position` >= 0);

ALTER TABLE `ProductType`
  ADD CONSTRAINT `ProductType_return_window_days_range` CHECK ((`returnWindowDays` IS NULL) OR ((`returnWindowDays` >= 0) AND (`returnWindowDays` <= 365)));

ALTER TABLE `Promotion`
  ADD CONSTRAINT `Promotion_bxgy_valid` CHECK (((`type` = 'BXGY') = ((`buyQuantity` IS NOT NULL) AND (`getQuantity` IS NOT NULL))) AND ((`buyQuantity` IS NULL) OR (`buyQuantity` >= 1)) AND ((`getQuantity` IS NULL) OR (`getQuantity` >= 1)) AND ((`maxApplications` IS NULL) OR ((`maxApplications` >= 1) AND (`type` = 'BXGY'))) AND (NOT ((`type` = 'BXGY') AND (`scope` = 'CART')))),
  ADD CONSTRAINT `Promotion_counts_valid` CHECK ((`usedCount` >= 0) AND ((`usageLimit` IS NULL) OR (`usageLimit` >= 0)) AND ((`perCustomerLimit` IS NULL) OR (`perCustomerLimit` >= 0)) AND ((`minimumSpend` IS NULL) OR (`minimumSpend` >= 0)) AND ((`minimumQuantity` IS NULL) OR (`minimumQuantity` >= 1))),
  ADD CONSTRAINT `Promotion_fixed_price_not_cart` CHECK (NOT ((`type` = 'FIXED_PRICE') AND (`scope` = 'CART'))),
  ADD CONSTRAINT `Promotion_free_shipping_valid` CHECK ((`type` <> 'FREE_SHIPPING') OR ((`scope` = 'CART') AND (`unitCap` IS NULL))),
  ADD CONSTRAINT `Promotion_tiers_valid` CHECK (((`type` = 'TIERED') = (`tierValueType` IS NOT NULL)) AND ((`tierValueType` IS NULL) OR (`tierValueType` IN ('PERCENT', 'AMOUNT_OFF', 'FIXED_PRICE'))) AND (NOT ((`tierValueType` = 'FIXED_PRICE') AND (`scope` = 'CART')))),
  ADD CONSTRAINT `Promotion_unit_cap_not_cart` CHECK (NOT ((`scope` = 'CART') AND (`unitCap` IS NOT NULL))),
  ADD CONSTRAINT `Promotion_units_valid` CHECK ((`unitsUsed` >= 0) AND ((`unitCap` IS NULL) OR (`unitCap` >= 1))),
  ADD CONSTRAINT `Promotion_value_valid` CHECK (((`value` IS NULL) OR ((`value` >= 0) AND ((`type` NOT IN ('PERCENT', 'BXGY')) OR (`value` <= 100)))) AND ((`value` IS NOT NULL) OR (`type` IN ('TIERED', 'FREE_SHIPPING'))) AND (NOT ((`type` = 'TIERED') AND (`value` IS NOT NULL))));

ALTER TABLE `PromotionTier`
  ADD CONSTRAINT `PromotionTier_valid` CHECK ((((`minimumQuantity` IS NOT NULL) + (`minimumSpend` IS NOT NULL)) = 1) AND ((`minimumQuantity` IS NULL) OR (`minimumQuantity` >= 1)) AND ((`minimumSpend` IS NULL) OR (`minimumSpend` >= 0)) AND (`value` >= 0));

ALTER TABLE `ProofOfDelivery`
  ADD CONSTRAINT `ProofOfDelivery_override_reason` CHECK ((`method` = 'OVERRIDE') = ((`overrideReason` IS NOT NULL) AND (TRIM(`overrideReason`) <> ''))),
  ADD CONSTRAINT `ProofOfDelivery_photo` CHECK ((`photoUrl` IS NULL) = (`photoPublicId` IS NULL)),
  ADD CONSTRAINT `ProofOfDelivery_position` CHECK (((`latitude` IS NULL) = (`longitude` IS NULL)) AND ((`latitude` IS NULL) OR ((`latitude` >= -90) AND (`latitude` <= 90))) AND ((`longitude` IS NULL) OR ((`longitude` >= -180) AND (`longitude` <= 180))));

ALTER TABLE `PurchaseOrder`
  ADD CONSTRAINT `PurchaseOrder_status_stamps` CHECK (((`status` IN ('DRAFT', 'CANCELLED')) OR ((`sentAt` IS NOT NULL) AND (`sentById` IS NOT NULL))) AND ((`status` <> 'DRAFT') OR ((`sentAt` IS NULL) AND (`sentById` IS NULL))) AND ((`status` = 'CLOSED') = ((`closedAt` IS NOT NULL) AND (`closedById` IS NOT NULL))) AND ((`status` = 'CANCELLED') = ((`cancelledAt` IS NOT NULL) AND (`cancelledById` IS NOT NULL))));

ALTER TABLE `PurchaseOrderLine`
  ADD CONSTRAINT `PurchaseOrderLine_quantity_positive` CHECK (`quantityOrdered` > 0),
  ADD CONSTRAINT `PurchaseOrderLine_received_within_ordered` CHECK ((`quantityReceived` >= 0) AND (`quantityReceived` <= `quantityOrdered`)),
  ADD CONSTRAINT `PurchaseOrderLine_unit_cost_not_negative` CHECK (`unitCost` >= 0);

ALTER TABLE `PurchaseOrderReceiptLine`
  ADD CONSTRAINT `PurchaseOrderReceiptLine_quantity_positive` CHECK (`quantity` > 0),
  ADD CONSTRAINT `PurchaseOrderReceiptLine_unit_cost_not_negative` CHECK (`unitCost` >= 0);

ALTER TABLE `RateRule`
  ADD CONSTRAINT `RateRule_fees_check` CHECK ((`baseFee` >= 0) AND ((`freeAbove` IS NULL) OR (`freeAbove` >= 0)));

ALTER TABLE `RateWeightBand`
  ADD CONSTRAINT `RateWeightBand_values_check` CHECK ((`fromGrams` > 0) AND (`fee` >= 0));

ALTER TABLE `Redemption`
  ADD CONSTRAINT `Redemption_units_valid` CHECK (`units` >= 0);

ALTER TABLE `Referral`
  ADD CONSTRAINT `Referral_not_self_check` CHECK (`referrerId` <> `refereeId`),
  ADD CONSTRAINT `Referral_points_check` CHECK ((`referrerPoints` >= 0) AND (`refereePoints` >= 0)),
  ADD CONSTRAINT `Referral_status_check` CHECK (((`status` = 'PENDING') AND (`rewardedAt` IS NULL) AND (`reversedAt` IS NULL) AND (`disqualifiedReason` IS NULL)) OR ((`status` = 'REWARDED') AND (`rewardedAt` IS NOT NULL) AND (`orderId` IS NOT NULL) AND (`reversedAt` IS NULL)) OR ((`status` = 'REVERSED') AND (`rewardedAt` IS NOT NULL) AND (`reversedAt` IS NOT NULL)) OR ((`status` = 'DISQUALIFIED') AND (`disqualifiedReason` IS NOT NULL) AND (`orderId` IS NOT NULL)));

ALTER TABLE `RefreshToken`
  ADD CONSTRAINT `RefreshToken_rotated_is_revoked_check` CHECK ((`rotatedAt` IS NULL) OR `revoked`);

ALTER TABLE `Refund`
  ADD CONSTRAINT `Refund_credit_note_shape` CHECK (((`creditNoteNumber` IS NULL) = (`creditNoteIssuedAt` IS NULL)) AND ((`creditNoteNumber` IS NULL) OR (`status` = 'PROCESSED'))),
  ADD CONSTRAINT `Refund_shippingAmount_check` CHECK (`shippingAmount` >= 0);

ALTER TABLE `RefundLine`
  ADD CONSTRAINT `RefundLine_amount_check` CHECK (`amount` >= 0),
  ADD CONSTRAINT `RefundLine_quantity_check` CHECK (`quantity` > 0);

ALTER TABLE `ReturnLine`
  ADD CONSTRAINT `ReturnLine_disposition_adds_up` CHECK (((`restockQuantity` IS NULL) = (`writeOffQuantity` IS NULL)) AND ((`restockQuantity` IS NULL) OR ((`receivedQuantity` IS NOT NULL) AND (`restockQuantity` >= 0) AND (`writeOffQuantity` >= 0) AND ((`restockQuantity` + `writeOffQuantity`) = `receivedQuantity`)))),
  ADD CONSTRAINT `ReturnLine_note_for_other` CHECK ((`reason` <> 'OTHER') OR (`note` IS NOT NULL)),
  ADD CONSTRAINT `ReturnLine_photos_at_most_3` CHECK (JSON_LENGTH(`photoPublicIds`) <= 3),
  ADD CONSTRAINT `ReturnLine_quantity_positive` CHECK (`quantity` > 0),
  ADD CONSTRAINT `ReturnLine_received_within_quantity` CHECK ((`receivedQuantity` IS NULL) OR ((`receivedQuantity` >= 0) AND (`receivedQuantity` <= `quantity`)));

ALTER TABLE `Review`
  ADD CONSTRAINT `Review_hidden` CHECK ((`status` = 'HIDDEN') = ((`hiddenAt` IS NOT NULL) AND (`hiddenReason` IS NOT NULL))),
  ADD CONSTRAINT `Review_reply` CHECK ((`reply` IS NULL) = (`repliedAt` IS NULL)),
  ADD CONSTRAINT `Review_score_range` CHECK ((`score` >= 1) AND (`score` <= 5));

ALTER TABLE `SavedCartItem`
  ADD CONSTRAINT `SavedCartItem_quantity_positive` CHECK (`quantity` > 0);

ALTER TABLE `SearchSynonym`
  ADD CONSTRAINT `SearchSynonym_synonym_count` CHECK ((JSON_LENGTH(`synonyms`) >= CASE WHEN (`kind` = 'TWO_WAY') THEN 2 ELSE 1 END) AND (JSON_LENGTH(`synonyms`) <= 20)),
  ADD CONSTRAINT `SearchSynonym_term_by_kind` CHECK ((`kind` = 'ONE_WAY') = (`term` IS NOT NULL));

ALTER TABLE `SerialUnit`
  ADD CONSTRAINT `SerialUnit_location_by_status` CHECK ((`locationId` IS NOT NULL) = (`status` IN ('IN_STOCK', 'ASSIGNED'))),
  ADD CONSTRAINT `SerialUnit_order_item_by_status` CHECK ((`orderItemId` IS NOT NULL) = (`status` IN ('ASSIGNED', 'SOLD'))),
  ADD CONSTRAINT `SerialUnit_serial_length` CHECK ((CHAR_LENGTH(`serial`) >= 1) AND (CHAR_LENGTH(`serial`) <= 64)),
  ADD CONSTRAINT `SerialUnit_shipment_item_by_status` CHECK ((`shipmentItemId` IS NOT NULL) = (`status` IN ('ASSIGNED', 'SOLD'))),
  ADD CONSTRAINT `SerialUnit_sold_at_by_status` CHECK ((`soldAt` IS NOT NULL) = (`status` = 'SOLD')),
  ADD CONSTRAINT `SerialUnit_warranty` CHECK (((`warrantyStartsAt` IS NULL) = (`warrantyEndsAt` IS NULL)) AND ((`warrantyStartsAt` IS NULL) OR ((`status` = 'SOLD') AND (`warrantyEndsAt` > `warrantyStartsAt`))));

ALTER TABLE `Shipment`
  ADD CONSTRAINT `Shipment_cancelled_at_by_status` CHECK ((`cancelledAt` IS NOT NULL) = (`status` = 'CANCELLED')),
  ADD CONSTRAINT `Shipment_rider_assigned_at` CHECK ((`riderId` IS NULL) = (`assignedAt` IS NULL));

ALTER TABLE `ShipmentItem`
  ADD CONSTRAINT `ShipmentItem_quantity_positive` CHECK (`quantity` > 0);

ALTER TABLE `ShippingZoneStockLocation`
  ADD CONSTRAINT `ShippingZoneStockLocation_priority_non_negative` CHECK (`priority` >= 0);

ALTER TABLE `SlugRedirect`
  ADD CONSTRAINT `SlugRedirect_entity_check` CHECK ((((`productId` IS NOT NULL) + (`categoryId` IS NOT NULL) + (`subCategoryId` IS NOT NULL) + (`brandId` IS NOT NULL) + (`collectionId` IS NOT NULL)) = 1) AND CASE `entityType` WHEN 'PRODUCT' THEN (`productId` IS NOT NULL) WHEN 'CATEGORY' THEN (`categoryId` IS NOT NULL) WHEN 'SUB_CATEGORY' THEN (`subCategoryId` IS NOT NULL) WHEN 'BRAND' THEN (`brandId` IS NOT NULL) WHEN 'COLLECTION' THEN (`collectionId` IS NOT NULL) ELSE NULL END),
  ADD CONSTRAINT `SlugRedirect_fromSlug_check` CHECK (`fromSlug` REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE `StockLevel`
  ADD CONSTRAINT `StockLevel_onHand_non_negative` CHECK (`onHand` >= 0),
  ADD CONSTRAINT `StockLevel_reserved_non_negative` CHECK (`reserved` >= 0),
  ADD CONSTRAINT `StockLevel_reserved_within_on_hand` CHECK (`reserved` <= `onHand`);

ALTER TABLE `StockLocation`
  ADD CONSTRAINT `StockLocation_default_is_active` CHECK ((NOT `isDefault`) OR `isActive`);

ALTER TABLE `StockMovement`
  ADD CONSTRAINT `StockMovement_adjustment_reason_only_on_adjustments` CHECK ((`adjustmentReason` IS NULL) OR (`reason` = 'ADJUSTMENT')),
  ADD CONSTRAINT `StockMovement_lot_only_on_on_hand_changes` CHECK ((`lotId` IS NULL) OR ((`onHandDelta` <> 0) AND (`reason` NOT IN ('RESERVE', 'RELEASE')))),
  ADD CONSTRAINT `StockMovement_other_adjustment_note` CHECK (NOT (`adjustmentReason` <=> 'OTHER') OR TRIM(COALESCE(`note`, '')) <> ''),
  ADD CONSTRAINT `StockMovement_unit_cost_on_receipt` CHECK ((`unitCost` IS NULL) OR ((`reason` = 'RECEIPT') AND (`unitCost` >= 0)));

ALTER TABLE `StockReservation`
  ADD CONSTRAINT `StockReservation_quantity_positive` CHECK (`quantity` > 0);

ALTER TABLE `StockTake`
  ADD CONSTRAINT `StockTake_status_stamps` CHECK (((`status` NOT IN ('SUBMITTED', 'APPROVED')) OR ((`submittedAt` IS NOT NULL) AND (`submittedById` IS NOT NULL))) AND ((`status` <> 'OPEN') OR ((`submittedAt` IS NULL) AND (`submittedById` IS NULL))) AND ((`status` = 'APPROVED') = ((`approvedAt` IS NOT NULL) AND (`approvedById` IS NOT NULL))) AND ((`status` = 'CANCELLED') = ((`cancelledAt` IS NOT NULL) AND (`cancelledById` IS NOT NULL))));

ALTER TABLE `StockTakeLine`
  ADD CONSTRAINT `StockTakeLine_count_complete` CHECK (((`countedQuantity` IS NULL) = (`expectedQuantity` IS NULL)) AND ((`countedQuantity` IS NULL) = (`variance` IS NULL)) AND ((`countedQuantity` IS NULL) = (`countedAt` IS NULL))),
  ADD CONSTRAINT `StockTakeLine_quantities_not_negative` CHECK ((`expectedAtOpen` >= 0) AND (`expectedQuantity` >= 0) AND (`countedQuantity` >= 0)),
  ADD CONSTRAINT `StockTakeLine_variance` CHECK (`variance` = (`countedQuantity` - `expectedQuantity`));

ALTER TABLE `StockTransfer`
  ADD CONSTRAINT `StockTransfer_two_locations` CHECK (`fromLocationId` <> `toLocationId`);

ALTER TABLE `StockTransferLine`
  ADD CONSTRAINT `StockTransferLine_quantity_positive` CHECK (`quantity` > 0),
  ADD CONSTRAINT `StockTransferLine_received_within_quantity` CHECK ((`receivedQuantity` IS NULL) OR ((`receivedQuantity` >= 0) AND (`receivedQuantity` <= `quantity`)));

ALTER TABLE `Store`
  ADD CONSTRAINT `Store_abandoned_cart_delay_range` CHECK ((`abandonedCartReminderDelayHours` >= 1) AND (`abandonedCartReminderDelayHours` <= 72)),
  ADD CONSTRAINT `Store_address_complete` CHECK (((`addressStreet` IS NULL) AND (`addressCity` IS NULL) AND (`addressRegion` IS NULL) AND (`addressArea` IS NULL) AND (`addressGhanaPostGps` IS NULL)) OR ((`addressStreet` IS NOT NULL) AND (`addressCity` IS NOT NULL) AND (`addressRegion` IS NOT NULL))),
  ADD CONSTRAINT `Store_cardPaymentProvider_online` CHECK (`cardPaymentProvider` NOT IN ('CASH_ON_DELIVERY', 'IN_STORE')),
  ADD CONSTRAINT `Store_codMaxOpenOrdersPerPhone_check` CHECK ((`codMaxOpenOrdersPerPhone` >= 1) AND (`codMaxOpenOrdersPerPhone` <= 100)),
  ADD CONSTRAINT `Store_codMaxOrderTotal_check` CHECK (`codMaxOrderTotal` > 0),
  ADD CONSTRAINT `Store_loyalty_settings_check` CHECK (((`loyaltyEarnPointsPerCedi` >= 0) AND (`loyaltyEarnPointsPerCedi` <= 100)) AND ((`loyaltyRedeemPointsPerCedi` >= 1) AND (`loyaltyRedeemPointsPerCedi` <= 10000)) AND ((`loyaltyMinRedeemPoints` >= 1) AND (`loyaltyMinRedeemPoints` <= 1000000)) AND ((`loyaltyMaxRedeemPercent` >= 1) AND (`loyaltyMaxRedeemPercent` <= 100)) AND ((`loyaltyPointsExpiryMonths` >= 1) AND (`loyaltyPointsExpiryMonths` <= 120))),
  ADD CONSTRAINT `Store_mobileMoneyPaymentProvider_online` CHECK (`mobileMoneyPaymentProvider` NOT IN ('CASH_ON_DELIVERY', 'IN_STORE')),
  ADD CONSTRAINT `Store_nextCreditNoteNumber_positive` CHECK (`nextCreditNoteNumber` > 0),
  ADD CONSTRAINT `Store_nextInvoiceNumber_positive` CHECK (`nextInvoiceNumber` > 0),
  ADD CONSTRAINT `Store_nextOrderNumber_positive` CHECK (`nextOrderNumber` > 0),
  ADD CONSTRAINT `Store_referral_points_check` CHECK (((`referralReferrerPoints` >= 0) AND (`referralReferrerPoints` <= 100000)) AND ((`referralNewCustomerPoints` >= 0) AND (`referralNewCustomerPoints` <= 100000))),
  ADD CONSTRAINT `Store_return_window_days_range` CHECK ((`returnWindowDays` >= 0) AND (`returnWindowDays` <= 365)),
  ADD CONSTRAINT `Store_singleton_true` CHECK (`singleton` = true);

ALTER TABLE `StoreFeature`
  ADD CONSTRAINT `StoreFeature_not_cash_on_delivery` CHECK (`key` <> 'CASH_ON_DELIVERY');

ALTER TABLE `SubCategory`
  ADD CONSTRAINT `SubCategory_slug_check` CHECK (`slug` REGEXP '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE `SupportMessage`
  ADD CONSTRAINT `SupportMessage_author` CHECK (((`authorType` = 'STAFF') = (`staffId` IS NOT NULL)) AND ((`authorType` = 'STAFF') = (`staffDisplayName` IS NOT NULL))),
  ADD CONSTRAINT `SupportMessage_body` CHECK (TRIM(`body`) <> '');

ALTER TABLE `SupportThread`
  ADD CONSTRAINT `SupportThread_closed` CHECK ((`status` = 'CLOSED') = (`closedAt` IS NOT NULL)),
  ADD CONSTRAINT `SupportThread_subject` CHECK (TRIM(`subject`) <> '');

ALTER TABLE `User`
  ADD CONSTRAINT `User_closed_is_inactive` CHECK ((`closedAt` IS NULL) OR (`isActive` = false));

ALTER TABLE `Variant`
  ADD CONSTRAINT `Variant_basePrice_non_negative` CHECK ((`basePrice` IS NULL) OR (`basePrice` >= 0)),
  ADD CONSTRAINT `Variant_cost_price_not_negative` CHECK ((`costPrice` IS NULL) OR (`costPrice` >= 0)),
  ADD CONSTRAINT `Variant_optionValues_object` CHECK (JSON_TYPE(`optionValues`) = 'OBJECT'),
  ADD CONSTRAINT `Variant_physical_sizes_positive` CHECK (((`weightGrams` IS NULL) OR (`weightGrams` >= 0)) AND ((`lengthMm` IS NULL) OR (`lengthMm` > 0)) AND ((`widthMm` IS NULL) OR (`widthMm` > 0)) AND ((`heightMm` IS NULL) OR (`heightMm` > 0)));

ALTER TABLE `VelocityLimit`
  ADD CONSTRAINT `VelocityLimit_limits_valid` CHECK ((`softLimit` >= 1) AND (`hardLimit` >= `softLimit`));

ALTER TABLE `ZoneArea`
  ADD CONSTRAINT `ZoneArea_shape_check` CHECK ((`level` = 'REGION' AND `region` IS NOT NULL AND `town` IS NULL AND `area` IS NULL AND `matchKey` = CONCAT('REGION:', `region`)) OR (`level` = 'TOWN' AND `town` <> '' AND `area` IS NULL AND `matchKey` = CONCAT('TOWN:', COALESCE(CONCAT(`region`, '|'), ''), `town`)) OR (`level` = 'AREA' AND `town` <> '' AND `area` <> '' AND `matchKey` = CONCAT('AREA:', COALESCE(CONCAT(`region`, '|'), ''), `town`, '|', `area`)));

-- 5. Rows the PostgreSQL migrations insert: the store, its default stock location, the system staff roles (their
-- permissions as of 20261230100000) and the system product types. The StoreFeature LOYALTY row of 20261219100000 is
-- left out: it only carried over the old Store.loyaltyEnabled, and with no row a feature has its default (on).
INSERT INTO `Store` (`id`, `legalName`, `tradingName`, `nextOrderNumber`, `updatedAt`)
VALUES ('store', 'My Store', 'My Store', 10001, CURRENT_TIMESTAMP(3));

INSERT INTO `StockLocation` (`id`, `storeId`, `name`, `type`, `isActive`, `isDefault`, `updatedAt`)
VALUES ('store_main', 'store', 'Main warehouse', 'WAREHOUSE', true, true, CURRENT_TIMESTAMP(3));

INSERT INTO `StaffRole` (`id`, `key`, `name`, `permissions`, `isSystem`, `mfaRequired`, `updatedAt`) VALUES
  ('staff_role_owner', 'OWNER', 'Owner', '["catalog.product.read","catalog.product.write","catalog.taxonomy.write","catalog.media.upload","inventory.view","inventory.adjust","order.view","order.manage","order.refund","return.manage","payment.view","payment.record","payment.manage","promotion.manage","tax.manage","shipping.manage","review.moderate","user.view","user.manage","customer.data.export","staff.view","staff.manage","report.view","store.settings.manage","jobs.manage","order.fulfil","customer.group.manage","pricelist.manage","payment.settings.manage","payment.dispute.manage","cod.cash.manage","inventory.location.manage","inventory.transfer","inventory.stocktake.approve","inventory.alerts","purchasing.view","purchasing.receive","purchasing.manage","inventory.cost.view","delivery.ride","delivery.override","return.override","loyalty.manage","content.view","content.manage","catalog.import","catalog.export","inventory.import","store.features.manage","catalog.price.write","audit.view","payment.alerts","order.counter_sale","support.message","loyalty.settings.manage","return.receive"]', true, true, CURRENT_TIMESTAMP(3)),
  ('staff_role_manager', 'MANAGER', 'Manager', '["catalog.product.read","catalog.product.write","catalog.taxonomy.write","catalog.media.upload","inventory.view","inventory.adjust","order.view","order.manage","order.refund","return.manage","payment.view","payment.record","payment.manage","promotion.manage","tax.manage","shipping.manage","review.moderate","user.view","user.manage","staff.view","report.view","order.fulfil","customer.group.manage","pricelist.manage","payment.dispute.manage","cod.cash.manage","inventory.location.manage","inventory.transfer","inventory.stocktake.approve","inventory.alerts","purchasing.view","purchasing.receive","purchasing.manage","inventory.cost.view","delivery.override","return.override","loyalty.manage","content.view","content.manage","catalog.import","catalog.export","inventory.import","catalog.price.write","payment.alerts","order.counter_sale","support.message","return.receive"]', true, true, CURRENT_TIMESTAMP(3)),
  ('staff_role_inventory_clerk', 'INVENTORY_CLERK', 'Inventory clerk', '["catalog.product.read","catalog.product.write","catalog.taxonomy.write","catalog.media.upload","inventory.view","inventory.adjust","order.fulfil","order.view","inventory.transfer","inventory.alerts","purchasing.view","purchasing.receive","catalog.export","inventory.import","return.receive"]', true, false, CURRENT_TIMESTAMP(3)),
  ('staff_role_cashier', 'CASHIER', 'Cashier', '["catalog.product.read","order.view","payment.view","payment.record","order.fulfil","cod.cash.manage","order.counter_sale"]', true, false, CURRENT_TIMESTAMP(3)),
  ('staff_role_support', 'SUPPORT', 'Support', '["order.view","return.manage","payment.view","user.view","review.moderate","content.view","support.message","return.receive"]', true, false, CURRENT_TIMESTAMP(3)),
  ('staff_role_rider', 'RIDER', 'Rider', '["delivery.ride"]', true, false, CURRENT_TIMESTAMP(3));

INSERT INTO `ProductType` (`id`, `key`, `name`, `description`, `isSystem`, `updatedAt`) VALUES
  ('product_type_general', 'general', 'General', 'Products without type-specific attributes', true, CURRENT_TIMESTAMP(3)),
  ('product_type_apparel', 'apparel', 'Apparel', 'Clothing and footwear sold in sizes and colours', true, CURRENT_TIMESTAMP(3));

INSERT INTO `AttributeDefinition`
  (`id`, `productTypeId`, `key`, `label`, `dataType`, `isRequired`, `allowedValues`, `isVariantAxis`, `isFilterable`, `position`, `updatedAt`)
VALUES
  ('attribute_apparel_size', 'product_type_apparel', 'size', 'Size', 'TEXT', false, '[]', true, true, 0, CURRENT_TIMESTAMP(3)),
  ('attribute_apparel_colour', 'product_type_apparel', 'colour', 'Colour', 'TEXT', false, '[]', true, true, 1, CURRENT_TIMESTAMP(3));

-- 6. TransactionLock rows 0-4095 (ADR-0018 §7, src/prisma/dialects/transaction-locks.ts), from three hex digits.
INSERT INTO `TransactionLock` (`id`)
SELECT d0.n + 16 * d1.n + 256 * d2.n
FROM (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) AS d0
CROSS JOIN (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) AS d1
CROSS JOIN (SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) AS d2;
