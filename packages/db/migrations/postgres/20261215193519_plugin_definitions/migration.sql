ALTER TABLE "cms_collections" ADD COLUMN "owner" text;--> statement-breakpoint
ALTER TABLE "cms_singletons" ADD COLUMN "owner" text;--> statement-breakpoint
ALTER TABLE "cms_taxonomies" ADD COLUMN "owner" text;--> statement-breakpoint
ALTER TABLE "cms_collections" ADD CONSTRAINT "cms_collections_owner_check" CHECK (("source" = 'plugin') = ("owner" is not null));--> statement-breakpoint
ALTER TABLE "cms_singletons" ADD CONSTRAINT "cms_singletons_owner_check" CHECK (("source" = 'plugin') = ("owner" is not null));--> statement-breakpoint
ALTER TABLE "cms_taxonomies" ADD CONSTRAINT "cms_taxonomies_owner_check" CHECK (("source" = 'plugin') = ("owner" is not null));--> statement-breakpoint
ALTER TABLE "cms_collections" DROP CONSTRAINT "cms_collections_source_check", ADD CONSTRAINT "cms_collections_source_check" CHECK ("source" in ('code', 'runtime', 'plugin'));--> statement-breakpoint
ALTER TABLE "cms_singletons" DROP CONSTRAINT "cms_singletons_source_check", ADD CONSTRAINT "cms_singletons_source_check" CHECK ("source" in ('code', 'runtime', 'plugin'));--> statement-breakpoint
ALTER TABLE "cms_taxonomies" DROP CONSTRAINT "cms_taxonomies_source_check", ADD CONSTRAINT "cms_taxonomies_source_check" CHECK ("source" in ('code', 'runtime', 'plugin'));