CREATE TABLE "cms_content_load" (
	"id" uuid PRIMARY KEY,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"element_id" text,
	"clash" boolean DEFAULT false NOT NULL,
	"before" jsonb,
	"written" jsonb,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cms_content_load_key_uq" ON "cms_content_load" ("kind","key");