CREATE TABLE IF NOT EXISTS `apiKeys` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(120) NOT NULL,
	`keyPrefix` varchar(20) NOT NULL,
	`keyHash` varchar(64) NOT NULL,
	`scope` enum('read','write','admin') NOT NULL DEFAULT 'read',
	`createdByAdminId` int NOT NULL,
	`lastUsedAt` timestamp NULL,
	`revokedAt` timestamp NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `apiKeys_id` PRIMARY KEY(`id`),
	CONSTRAINT `apiKeys_keyHash_unique` UNIQUE(`keyHash`)
);
