CREATE TABLE `cms_accounts` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_cms_accounts_user_id_cms_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `cms_users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `cms_collections` (
	`slug` text PRIMARY KEY,
	`definition` text NOT NULL,
	`hash` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "cms_collections_source_check" CHECK("source" in ('code', 'runtime'))
);
--> statement-breakpoint
CREATE TABLE `cms_entries` (
	`id` text PRIMARY KEY,
	`collection` text NOT NULL,
	`slug` text NOT NULL,
	`status` text NOT NULL,
	`author` text,
	`locale` text NOT NULL,
	`parent` text,
	`position` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer,
	`deleted_at` integer,
	CONSTRAINT `fk_cms_entries_collection_cms_collections_slug_fk` FOREIGN KEY (`collection`) REFERENCES `cms_collections`(`slug`) ON DELETE RESTRICT,
	CONSTRAINT `fk_cms_entries_author_cms_users_id_fk` FOREIGN KEY (`author`) REFERENCES `cms_users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_cms_entries_parent_cms_entries_id_fk` FOREIGN KEY (`parent`) REFERENCES `cms_entries`(`id`) ON DELETE SET NULL,
	CONSTRAINT "cms_entries_status_check" CHECK("status" in ('draft', 'review', 'scheduled', 'published', 'archived'))
);
--> statement-breakpoint
CREATE TABLE `cms_entry_terms` (
	`entry_id` text NOT NULL,
	`term_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `cms_entry_terms_pk` PRIMARY KEY(`entry_id`, `term_id`),
	CONSTRAINT `fk_cms_entry_terms_entry_id_cms_entries_id_fk` FOREIGN KEY (`entry_id`) REFERENCES `cms_entries`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_cms_entry_terms_term_id_cms_terms_id_fk` FOREIGN KEY (`term_id`) REFERENCES `cms_terms`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `cms_media` (
	`id` text PRIMARY KEY,
	`storage_key` text NOT NULL UNIQUE,
	`filename` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`width` integer,
	`height` integer,
	`alt` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_cms_media_created_by_cms_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `cms_users`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `cms_revisions` (
	`id` text PRIMARY KEY,
	`entry_id` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`author` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_cms_revisions_entry_id_cms_entries_id_fk` FOREIGN KEY (`entry_id`) REFERENCES `cms_entries`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_cms_revisions_author_cms_users_id_fk` FOREIGN KEY (`author`) REFERENCES `cms_users`(`id`) ON DELETE SET NULL,
	CONSTRAINT "cms_revisions_status_check" CHECK("status" in ('draft', 'review', 'scheduled', 'published', 'archived'))
);
--> statement-breakpoint
CREATE TABLE `cms_schema_migrations` (
	`id` text PRIMARY KEY,
	`target_kind` text NOT NULL,
	`target_slug` text NOT NULL,
	`from_hash` text,
	`to_hash` text NOT NULL,
	`plan` text NOT NULL,
	`snapshot` text,
	`applied_by` text,
	`applied_at` integer NOT NULL,
	CONSTRAINT `fk_cms_schema_migrations_applied_by_cms_users_id_fk` FOREIGN KEY (`applied_by`) REFERENCES `cms_users`(`id`) ON DELETE SET NULL,
	CONSTRAINT "cms_schema_migrations_kind_check" CHECK("target_kind" in ('collection', 'singleton'))
);
--> statement-breakpoint
CREATE TABLE `cms_sessions` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`token` text NOT NULL UNIQUE,
	`expires_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_cms_sessions_user_id_cms_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `cms_users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `cms_settings` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cms_singletons` (
	`slug` text PRIMARY KEY,
	`definition` text NOT NULL,
	`hash` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "cms_singletons_source_check" CHECK("source" in ('code', 'runtime'))
);
--> statement-breakpoint
CREATE TABLE `cms_taxonomies` (
	`slug` text PRIMARY KEY,
	`definition` text NOT NULL,
	`hash` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "cms_taxonomies_source_check" CHECK("source" in ('code', 'runtime'))
);
--> statement-breakpoint
CREATE TABLE `cms_terms` (
	`id` text PRIMARY KEY,
	`taxonomy` text NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`parent` text,
	`position` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_cms_terms_taxonomy_cms_taxonomies_slug_fk` FOREIGN KEY (`taxonomy`) REFERENCES `cms_taxonomies`(`slug`) ON DELETE RESTRICT,
	CONSTRAINT `fk_cms_terms_parent_cms_terms_id_fk` FOREIGN KEY (`parent`) REFERENCES `cms_terms`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `cms_users` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`role` text DEFAULT 'contributor' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "cms_users_role_check" CHECK("role" in ('admin', 'editor', 'author', 'contributor'))
);
--> statement-breakpoint
CREATE TABLE `cms_verifications` (
	`id` text PRIMARY KEY,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `cms_accounts_user_idx` ON `cms_accounts` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cms_entries_slug_uq` ON `cms_entries` (`collection`,`locale`,`slug`) WHERE "cms_entries"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `cms_entries_collection_status_idx` ON `cms_entries` (`collection`,`status`);--> statement-breakpoint
CREATE INDEX `cms_entries_parent_idx` ON `cms_entries` (`parent`);--> statement-breakpoint
CREATE INDEX `cms_entries_author_idx` ON `cms_entries` (`author`);--> statement-breakpoint
CREATE INDEX `cms_entry_terms_term_idx` ON `cms_entry_terms` (`term_id`);--> statement-breakpoint
CREATE INDEX `cms_media_created_by_idx` ON `cms_media` (`created_by`);--> statement-breakpoint
CREATE INDEX `cms_revisions_entry_idx` ON `cms_revisions` (`entry_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `cms_schema_migrations_target_idx` ON `cms_schema_migrations` (`target_kind`,`target_slug`);--> statement-breakpoint
CREATE INDEX `cms_sessions_user_idx` ON `cms_sessions` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cms_terms_slug_uq` ON `cms_terms` (`taxonomy`,`slug`);--> statement-breakpoint
CREATE INDEX `cms_terms_parent_idx` ON `cms_terms` (`parent`);--> statement-breakpoint
CREATE INDEX `cms_verifications_identifier_idx` ON `cms_verifications` (`identifier`);