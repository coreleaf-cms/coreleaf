CREATE TABLE "cms_jobs" (
	"id" uuid PRIMARY KEY,
	"plugin" text NOT NULL,
	"name" text NOT NULL,
	"key" text,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer NOT NULL,
	"last_error" text,
	"every_ms" integer,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cms_jobs_status_check" CHECK ("status" in ('pending', 'dead'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cms_jobs_key_unique" ON "cms_jobs" ("plugin","name","key");--> statement-breakpoint
CREATE INDEX "cms_jobs_due_idx" ON "cms_jobs" ("status","run_at");--> statement-breakpoint
ALTER TABLE "cms_jobs" ADD CONSTRAINT "cms_jobs_plugin_cms_plugins_name_fkey" FOREIGN KEY ("plugin") REFERENCES "cms_plugins"("name") ON DELETE CASCADE;