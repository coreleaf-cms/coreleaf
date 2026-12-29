CREATE TABLE `cms_media_orphans` (
	`storage` text NOT NULL,
	`storage_key` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `cms_media_orphans_pk` PRIMARY KEY(`storage`, `storage_key`)
);
