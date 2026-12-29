ALTER TABLE "cms_media" ADD COLUMN "storage" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "cms_media" ADD COLUMN "filename_search" text;