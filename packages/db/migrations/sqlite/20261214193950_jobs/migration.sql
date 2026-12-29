CREATE TABLE `cms_jobs` (
	`id` text PRIMARY KEY,
	`plugin` text NOT NULL,
	`name` text NOT NULL,
	`key` text,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`run_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer NOT NULL,
	`last_error` text,
	`every_ms` integer,
	`lease_owner` text,
	`lease_expires_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_cms_jobs_plugin_cms_plugins_name_fk` FOREIGN KEY (`plugin`) REFERENCES `cms_plugins`(`name`) ON DELETE CASCADE,
	CONSTRAINT "cms_jobs_status_check" CHECK("status" in ('pending', 'dead'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cms_jobs_key_unique` ON `cms_jobs` (`plugin`,`name`,`key`);--> statement-breakpoint
CREATE INDEX `cms_jobs_due_idx` ON `cms_jobs` (`status`,`run_at`);