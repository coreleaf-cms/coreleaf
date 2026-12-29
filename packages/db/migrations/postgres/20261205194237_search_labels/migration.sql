ALTER TABLE "cms_collections" ADD COLUMN "search_source" text;--> statement-breakpoint
ALTER TABLE "cms_collections" ADD COLUMN "search_progress" text;--> statement-breakpoint
ALTER TABLE "cms_entries" ADD COLUMN "search_label" text;--> statement-breakpoint
CREATE INDEX "cms_entries_search_pending_idx" ON "cms_entries" ("collection") WHERE "search_label" is null;