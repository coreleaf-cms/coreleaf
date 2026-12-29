PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cms_schema_migrations` (
	`id` text PRIMARY KEY,
	`target_kind` text NOT NULL,
	`target_slug` text NOT NULL,
	`from_hash` text,
	`to_hash` text,
	`plan` text NOT NULL,
	`snapshot` text,
	`applied_by` text,
	`applied_at` integer NOT NULL,
	CONSTRAINT `fk_cms_schema_migrations_applied_by_cms_users_id_fk` FOREIGN KEY (`applied_by`) REFERENCES `cms_users`(`id`) ON DELETE SET NULL,
	CONSTRAINT "cms_schema_migrations_kind_check" CHECK("target_kind" in ('collection', 'singleton'))
);
--> statement-breakpoint
INSERT INTO `__new_cms_schema_migrations`(`id`, `target_kind`, `target_slug`, `from_hash`, `to_hash`, `plan`, `snapshot`, `applied_by`, `applied_at`) SELECT `id`, `target_kind`, `target_slug`, `from_hash`, `to_hash`, `plan`, `snapshot`, `applied_by`, `applied_at` FROM `cms_schema_migrations`;--> statement-breakpoint
DROP TABLE `cms_schema_migrations`;--> statement-breakpoint
ALTER TABLE `__new_cms_schema_migrations` RENAME TO `cms_schema_migrations`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `cms_schema_migrations_target_idx` ON `cms_schema_migrations` (`target_kind`,`target_slug`);