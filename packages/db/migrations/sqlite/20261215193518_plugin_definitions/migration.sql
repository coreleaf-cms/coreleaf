PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cms_collections` (
	`slug` text PRIMARY KEY,
	`definition` text NOT NULL,
	`hash` text NOT NULL,
	`source` text NOT NULL,
	`owner` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`search_source` text,
	`search_progress` text,
	CONSTRAINT "cms_collections_source_check" CHECK("source" in ('code', 'runtime', 'plugin')),
	CONSTRAINT "cms_collections_owner_check" CHECK(("source" = 'plugin') = ("owner" is not null))
);
--> statement-breakpoint
INSERT INTO `__new_cms_collections`(`slug`, `definition`, `hash`, `source`, `created_at`, `updated_at`, `search_source`, `search_progress`) SELECT `slug`, `definition`, `hash`, `source`, `created_at`, `updated_at`, `search_source`, `search_progress` FROM `cms_collections`;--> statement-breakpoint
DROP TABLE `cms_collections`;--> statement-breakpoint
ALTER TABLE `__new_cms_collections` RENAME TO `cms_collections`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cms_singletons` (
	`slug` text PRIMARY KEY,
	`definition` text NOT NULL,
	`hash` text NOT NULL,
	`source` text NOT NULL,
	`owner` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "cms_singletons_source_check" CHECK("source" in ('code', 'runtime', 'plugin')),
	CONSTRAINT "cms_singletons_owner_check" CHECK(("source" = 'plugin') = ("owner" is not null))
);
--> statement-breakpoint
INSERT INTO `__new_cms_singletons`(`slug`, `definition`, `hash`, `source`, `created_at`, `updated_at`) SELECT `slug`, `definition`, `hash`, `source`, `created_at`, `updated_at` FROM `cms_singletons`;--> statement-breakpoint
DROP TABLE `cms_singletons`;--> statement-breakpoint
ALTER TABLE `__new_cms_singletons` RENAME TO `cms_singletons`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cms_taxonomies` (
	`slug` text PRIMARY KEY,
	`definition` text NOT NULL,
	`hash` text NOT NULL,
	`source` text NOT NULL,
	`owner` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "cms_taxonomies_source_check" CHECK("source" in ('code', 'runtime', 'plugin')),
	CONSTRAINT "cms_taxonomies_owner_check" CHECK(("source" = 'plugin') = ("owner" is not null))
);
--> statement-breakpoint
INSERT INTO `__new_cms_taxonomies`(`slug`, `definition`, `hash`, `source`, `created_at`, `updated_at`) SELECT `slug`, `definition`, `hash`, `source`, `created_at`, `updated_at` FROM `cms_taxonomies`;--> statement-breakpoint
DROP TABLE `cms_taxonomies`;--> statement-breakpoint
ALTER TABLE `__new_cms_taxonomies` RENAME TO `cms_taxonomies`;--> statement-breakpoint
PRAGMA foreign_keys=ON;