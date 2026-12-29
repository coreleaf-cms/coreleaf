DROP INDEX "cms_routes_collection_idx";--> statement-breakpoint
-- Every existing route is an entry's.
ALTER TABLE "cms_routes" ADD COLUMN "kind" text NOT NULL DEFAULT 'entry';--> statement-breakpoint
ALTER TABLE "cms_routes" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "cms_routes" ADD COLUMN "term_id" uuid;--> statement-breakpoint
ALTER TABLE "cms_routes" ALTER COLUMN "entry_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "cms_routes" ALTER COLUMN "collection" DROP NOT NULL;--> statement-breakpoint
-- Entries keep their collection in cms_entries.
UPDATE "cms_routes" SET "collection" = NULL WHERE "kind" = 'entry';--> statement-breakpoint
CREATE UNIQUE INDEX "cms_routes_term_uq" ON "cms_routes" ("term_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_routes_archive_uq" ON "cms_routes" ("collection","locale");--> statement-breakpoint
ALTER TABLE "cms_routes" ADD CONSTRAINT "cms_routes_term_id_cms_terms_id_fkey" FOREIGN KEY ("term_id") REFERENCES "cms_terms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cms_routes" ADD CONSTRAINT "cms_routes_kind_check" CHECK (("kind" = 'entry' and "entry_id" is not null and "term_id" is null and "collection" is null) or ("kind" = 'term' and "term_id" is not null and "entry_id" is null and "collection" is null) or ("kind" = 'archive' and "collection" is not null and "entry_id" is null and "term_id" is null));