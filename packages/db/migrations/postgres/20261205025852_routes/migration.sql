CREATE TABLE "cms_routes" (
	"id" uuid PRIMARY KEY,
	"locale" text NOT NULL,
	"path" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"collection" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cms_slug_history" ADD COLUMN "path" text;--> statement-breakpoint
CREATE UNIQUE INDEX "cms_routes_path_uq" ON "cms_routes" ("locale","path");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_routes_entry_uq" ON "cms_routes" ("entry_id");--> statement-breakpoint
CREATE INDEX "cms_routes_collection_idx" ON "cms_routes" ("collection");--> statement-breakpoint
ALTER TABLE "cms_routes" ADD CONSTRAINT "cms_routes_entry_id_cms_entries_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "cms_entries"("id") ON DELETE CASCADE;