CREATE TABLE `cms_plugin_migrations` (
	`id` text PRIMARY KEY,
	`plugin` text NOT NULL,
	`kind` text NOT NULL,
	`from_version` text,
	`to_version` text NOT NULL,
	`plan_hash` text NOT NULL,
	`plan` text NOT NULL,
	`previous_tables` text NOT NULL,
	`snapshot` text,
	`applied_by` text,
	`applied_at` integer NOT NULL,
	CONSTRAINT `fk_cms_plugin_migrations_plugin_cms_plugins_name_fk` FOREIGN KEY (`plugin`) REFERENCES `cms_plugins`(`name`) ON DELETE CASCADE,
	CONSTRAINT `fk_cms_plugin_migrations_applied_by_cms_users_id_fk` FOREIGN KEY (`applied_by`) REFERENCES `cms_users`(`id`) ON DELETE SET NULL,
	CONSTRAINT "cms_plugin_migrations_kind_check" CHECK("kind" in ('migrate', 'restore', 'drop'))
);
--> statement-breakpoint
CREATE TABLE `cms_plugins` (
	`name` text PRIMARY KEY,
	`segment` text NOT NULL UNIQUE,
	`version` text NOT NULL,
	`status` text DEFAULT 'inactive' NOT NULL,
	`approved_permissions` text,
	`tables` text NOT NULL,
	`installed_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "cms_plugins_status_check" CHECK("status" in ('inactive', 'active', 'uninstalled'))
);
--> statement-breakpoint
CREATE INDEX `cms_plugin_migrations_plugin_idx` ON `cms_plugin_migrations` (`plugin`,`applied_at`);