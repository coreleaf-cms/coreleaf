CREATE TABLE `cms_slug_history` (
	`id` text PRIMARY KEY,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`slug` text NOT NULL,
	`locale` text,
	`changed_at` integer NOT NULL,
	CONSTRAINT "cms_slug_history_subject_type_check" CHECK("subject_type" in ('entry', 'term'))
);
--> statement-breakpoint
CREATE INDEX `cms_slug_history_subject_idx` ON `cms_slug_history` (`subject_type`,`subject_id`);--> statement-breakpoint
CREATE INDEX `cms_slug_history_slug_idx` ON `cms_slug_history` (`subject_type`,`slug`);