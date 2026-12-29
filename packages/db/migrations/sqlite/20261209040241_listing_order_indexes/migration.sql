CREATE INDEX `cms_entries_published_idx` ON `cms_entries` (`collection`,`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `cms_entries_title_idx` ON `cms_entries` (`collection`,`status`,`search_label`);--> statement-breakpoint
CREATE INDEX `cms_entries_position_idx` ON `cms_entries` (`collection`,`status`,`position`);