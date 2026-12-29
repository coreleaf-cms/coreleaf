PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cms_routes` (
	`id` text PRIMARY KEY,
	`locale` text NOT NULL,
	`path` text NOT NULL,
	`kind` text NOT NULL,
	`entry_id` text,
	`term_id` text,
	`collection` text,
	CONSTRAINT `fk_cms_routes_entry_id_cms_entries_id_fk` FOREIGN KEY (`entry_id`) REFERENCES `cms_entries`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_cms_routes_term_id_cms_terms_id_fk` FOREIGN KEY (`term_id`) REFERENCES `cms_terms`(`id`) ON DELETE CASCADE,
	CONSTRAINT "cms_routes_kind_check" CHECK(("kind" = 'entry' and "entry_id" is not null and "term_id" is null and "collection" is null) or ("kind" = 'term' and "term_id" is not null and "entry_id" is null and "collection" is null) or ("kind" = 'archive' and "collection" is not null and "entry_id" is null and "term_id" is null))
);
--> statement-breakpoint
-- Every existing route is an entry's; entries keep their collection in cms_entries.
INSERT INTO `__new_cms_routes`(`id`, `locale`, `path`, `kind`, `entry_id`) SELECT `id`, `locale`, `path`, 'entry', `entry_id` FROM `cms_routes`;--> statement-breakpoint
DROP TABLE `cms_routes`;--> statement-breakpoint
ALTER TABLE `__new_cms_routes` RENAME TO `cms_routes`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `cms_routes_path_uq` ON `cms_routes` (`locale`,`path`);--> statement-breakpoint
CREATE UNIQUE INDEX `cms_routes_entry_uq` ON `cms_routes` (`entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cms_routes_term_uq` ON `cms_routes` (`term_id`,`locale`);--> statement-breakpoint
CREATE UNIQUE INDEX `cms_routes_archive_uq` ON `cms_routes` (`collection`,`locale`);