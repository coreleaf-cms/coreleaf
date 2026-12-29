CREATE TABLE `cms_slug_history` (
	`id` text PRIMARY KEY,
	`entry_id` text NOT NULL,
	`slug` text NOT NULL,
	`locale` text NOT NULL,
	`changed_at` integer NOT NULL,
	CONSTRAINT `fk_cms_slug_history_entry_id_cms_entries_id_fk` FOREIGN KEY (`entry_id`) REFERENCES `cms_entries`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `cms_entries` ADD `slug_manual` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `cms_slug_history_entry_idx` ON `cms_slug_history` (`entry_id`);--> statement-breakpoint
CREATE INDEX `cms_slug_history_slug_idx` ON `cms_slug_history` (`locale`,`slug`);