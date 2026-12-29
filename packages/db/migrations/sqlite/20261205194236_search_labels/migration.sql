ALTER TABLE `cms_collections` ADD `search_source` text;--> statement-breakpoint
ALTER TABLE `cms_collections` ADD `search_progress` text;--> statement-breakpoint
ALTER TABLE `cms_entries` ADD `search_label` text;--> statement-breakpoint
CREATE INDEX `cms_entries_search_pending_idx` ON `cms_entries` (`collection`) WHERE "cms_entries"."search_label" is null;