CREATE TABLE "cms_slug_history" (
	"id" uuid PRIMARY KEY,
	"entry_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"locale" text NOT NULL,
	"changed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cms_entries" ADD COLUMN "slug_manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "cms_slug_history_entry_idx" ON "cms_slug_history" ("entry_id");--> statement-breakpoint
CREATE INDEX "cms_slug_history_slug_idx" ON "cms_slug_history" ("locale","slug");--> statement-breakpoint
ALTER TABLE "cms_slug_history" ADD CONSTRAINT "cms_slug_history_entry_id_cms_entries_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "cms_entries"("id") ON DELETE CASCADE;