PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cms_users` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`role` text DEFAULT 'contributor' NOT NULL,
	`must_change_password` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "cms_users_role_check" CHECK("role" in ('admin', 'editor', 'author', 'contributor', 'member'))
);
--> statement-breakpoint
INSERT INTO `__new_cms_users`(`id`, `name`, `email`, `email_verified`, `image`, `role`, `must_change_password`, `created_at`, `updated_at`) SELECT `id`, `name`, `email`, `email_verified`, `image`, `role`, `must_change_password`, `created_at`, `updated_at` FROM `cms_users`;--> statement-breakpoint
DROP TABLE `cms_users`;--> statement-breakpoint
ALTER TABLE `__new_cms_users` RENAME TO `cms_users`;--> statement-breakpoint
PRAGMA foreign_keys=ON;