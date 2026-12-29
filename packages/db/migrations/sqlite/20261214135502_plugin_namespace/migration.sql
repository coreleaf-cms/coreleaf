-- Written by hand: drizzle-kit rebuilds the table, and its PRAGMA foreign_keys=OFF
-- does nothing inside the migration's transaction, so dropping cms_plugins would
-- cascade to cms_plugin_migrations. Adding the column keeps every row in place.
ALTER TABLE `cms_plugins` ADD `namespace` text;--> statement-breakpoint
CREATE UNIQUE INDEX `cms_plugins_namespace_unique` ON `cms_plugins` (`namespace`);
