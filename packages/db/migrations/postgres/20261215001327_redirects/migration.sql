CREATE TABLE "cms_redirects" (
	"id" uuid PRIMARY KEY,
	"plugin" text NOT NULL,
	"source" text NOT NULL,
	"match" text NOT NULL,
	"destination" text NOT NULL,
	"status" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cms_redirects_match_check" CHECK ("match" in ('exact', 'prefix')),
	CONSTRAINT "cms_redirects_status_check" CHECK ("status" in (301, 302))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cms_redirects_source_unique" ON "cms_redirects" ("source","match");--> statement-breakpoint
CREATE INDEX "cms_redirects_plugin_idx" ON "cms_redirects" ("plugin");--> statement-breakpoint
ALTER TABLE "cms_redirects" ADD CONSTRAINT "cms_redirects_plugin_cms_plugins_name_fkey" FOREIGN KEY ("plugin") REFERENCES "cms_plugins"("name") ON DELETE CASCADE;