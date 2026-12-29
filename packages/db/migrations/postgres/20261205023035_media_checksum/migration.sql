ALTER TABLE "cms_media" ADD COLUMN "checksum" text;--> statement-breakpoint
CREATE INDEX "cms_media_checksum_idx" ON "cms_media" ("checksum");