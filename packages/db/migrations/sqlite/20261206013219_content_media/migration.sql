CREATE TABLE `cms_content_media` (
	`id` text PRIMARY KEY,
	`media_id` text NOT NULL,
	`entry_id` text,
	`singleton` text,
	`locale` text,
	`column_name` text NOT NULL,
	CONSTRAINT `fk_cms_content_media_media_id_cms_media_id_fk` FOREIGN KEY (`media_id`) REFERENCES `cms_media`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_cms_content_media_entry_id_cms_entries_id_fk` FOREIGN KEY (`entry_id`) REFERENCES `cms_entries`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_cms_content_media_singleton_cms_singletons_slug_fk` FOREIGN KEY (`singleton`) REFERENCES `cms_singletons`(`slug`) ON DELETE CASCADE,
	CONSTRAINT "cms_content_media_owner_check" CHECK(("entry_id" is null) <> ("singleton" is null))
);
--> statement-breakpoint
CREATE INDEX `cms_content_media_media_idx` ON `cms_content_media` (`media_id`);--> statement-breakpoint
CREATE INDEX `cms_content_media_entry_idx` ON `cms_content_media` (`entry_id`);--> statement-breakpoint
CREATE INDEX `cms_content_media_singleton_idx` ON `cms_content_media` (`singleton`,`locale`);