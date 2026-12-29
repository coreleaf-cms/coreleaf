CREATE TABLE "cms_content_media" (
	"id" uuid PRIMARY KEY,
	"media_id" uuid NOT NULL,
	"entry_id" uuid,
	"singleton" text,
	"locale" text,
	"column_name" text NOT NULL,
	CONSTRAINT "cms_content_media_owner_check" CHECK (("entry_id" is null) <> ("singleton" is null))
);
--> statement-breakpoint
CREATE INDEX "cms_content_media_media_idx" ON "cms_content_media" ("media_id");--> statement-breakpoint
CREATE INDEX "cms_content_media_entry_idx" ON "cms_content_media" ("entry_id");--> statement-breakpoint
CREATE INDEX "cms_content_media_singleton_idx" ON "cms_content_media" ("singleton","locale");--> statement-breakpoint
ALTER TABLE "cms_content_media" ADD CONSTRAINT "cms_content_media_media_id_cms_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "cms_media"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "cms_content_media" ADD CONSTRAINT "cms_content_media_entry_id_cms_entries_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "cms_entries"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cms_content_media" ADD CONSTRAINT "cms_content_media_singleton_cms_singletons_slug_fkey" FOREIGN KEY ("singleton") REFERENCES "cms_singletons"("slug") ON DELETE CASCADE;