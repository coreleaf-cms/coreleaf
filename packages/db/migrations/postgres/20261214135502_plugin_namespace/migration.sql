ALTER TABLE "cms_plugins" ADD COLUMN "namespace" text;--> statement-breakpoint
ALTER TABLE "cms_plugins" ADD CONSTRAINT "cms_plugins_namespace_key" UNIQUE("namespace");