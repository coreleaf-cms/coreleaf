CREATE TABLE `cms_content_load` (
	`id` text PRIMARY KEY,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`element_id` text,
	`clash` integer DEFAULT false NOT NULL,
	`before` text,
	`written` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cms_content_load_key_uq` ON `cms_content_load` (`kind`,`key`);