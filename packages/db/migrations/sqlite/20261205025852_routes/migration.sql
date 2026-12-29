CREATE TABLE `cms_routes` (
	`id` text PRIMARY KEY,
	`locale` text NOT NULL,
	`path` text NOT NULL,
	`entry_id` text NOT NULL,
	`collection` text NOT NULL,
	CONSTRAINT `fk_cms_routes_entry_id_cms_entries_id_fk` FOREIGN KEY (`entry_id`) REFERENCES `cms_entries`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `cms_slug_history` ADD `path` text;--> statement-breakpoint
CREATE UNIQUE INDEX `cms_routes_path_uq` ON `cms_routes` (`locale`,`path`);--> statement-breakpoint
CREATE UNIQUE INDEX `cms_routes_entry_uq` ON `cms_routes` (`entry_id`);--> statement-breakpoint
CREATE INDEX `cms_routes_collection_idx` ON `cms_routes` (`collection`);