CREATE TABLE `cms_menu_items` (
	`id` text PRIMARY KEY,
	`menu_id` text NOT NULL,
	`parent_id` text,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`entry_id` text,
	`term_id` text,
	`collection` text,
	`url` text,
	CONSTRAINT `fk_cms_menu_items_menu_id_cms_menus_id_fk` FOREIGN KEY (`menu_id`) REFERENCES `cms_menus`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_cms_menu_items_parent_id_cms_menu_items_id_fk` FOREIGN KEY (`parent_id`) REFERENCES `cms_menu_items`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_cms_menu_items_entry_id_cms_entries_id_fk` FOREIGN KEY (`entry_id`) REFERENCES `cms_entries`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_cms_menu_items_term_id_cms_terms_id_fk` FOREIGN KEY (`term_id`) REFERENCES `cms_terms`(`id`) ON DELETE CASCADE,
	CONSTRAINT "cms_menu_items_kind_check" CHECK("kind" in ('entry', 'term', 'archive', 'url')),
	CONSTRAINT "cms_menu_items_target_check" CHECK(("kind" = 'entry' and "entry_id" is not null and "term_id" is null and "collection" is null and "url" is null) or ("kind" = 'term' and "term_id" is not null and "entry_id" is null and "collection" is null and "url" is null) or ("kind" = 'archive' and "collection" is not null and "entry_id" is null and "term_id" is null and "url" is null) or ("kind" = 'url' and "url" is not null and "entry_id" is null and "term_id" is null and "collection" is null))
);
--> statement-breakpoint
CREATE TABLE `cms_menu_locations` (
	`location` text PRIMARY KEY,
	`menu_id` text NOT NULL,
	CONSTRAINT `fk_cms_menu_locations_menu_id_cms_menus_id_fk` FOREIGN KEY (`menu_id`) REFERENCES `cms_menus`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `cms_menus` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`locale` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `cms_menu_items_menu_idx` ON `cms_menu_items` (`menu_id`,`position`);--> statement-breakpoint
CREATE INDEX `cms_menu_items_parent_idx` ON `cms_menu_items` (`parent_id`);--> statement-breakpoint
CREATE INDEX `cms_menu_items_entry_idx` ON `cms_menu_items` (`entry_id`);--> statement-breakpoint
CREATE INDEX `cms_menu_items_term_idx` ON `cms_menu_items` (`term_id`);