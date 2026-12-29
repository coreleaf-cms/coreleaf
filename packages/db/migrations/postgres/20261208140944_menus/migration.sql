CREATE TABLE "cms_menu_items" (
	"id" uuid PRIMARY KEY,
	"menu_id" uuid NOT NULL,
	"parent_id" uuid,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"entry_id" uuid,
	"term_id" uuid,
	"collection" text,
	"url" text,
	CONSTRAINT "cms_menu_items_kind_check" CHECK ("kind" in ('entry', 'term', 'archive', 'url')),
	CONSTRAINT "cms_menu_items_target_check" CHECK (("kind" = 'entry' and "entry_id" is not null and "term_id" is null and "collection" is null and "url" is null) or ("kind" = 'term' and "term_id" is not null and "entry_id" is null and "collection" is null and "url" is null) or ("kind" = 'archive' and "collection" is not null and "entry_id" is null and "term_id" is null and "url" is null) or ("kind" = 'url' and "url" is not null and "entry_id" is null and "term_id" is null and "collection" is null))
);
--> statement-breakpoint
CREATE TABLE "cms_menu_locations" (
	"location" text PRIMARY KEY,
	"menu_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cms_menus" (
	"id" uuid PRIMARY KEY,
	"name" text NOT NULL,
	"locale" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "cms_menu_items_menu_idx" ON "cms_menu_items" ("menu_id","position");--> statement-breakpoint
CREATE INDEX "cms_menu_items_parent_idx" ON "cms_menu_items" ("parent_id");--> statement-breakpoint
CREATE INDEX "cms_menu_items_entry_idx" ON "cms_menu_items" ("entry_id");--> statement-breakpoint
CREATE INDEX "cms_menu_items_term_idx" ON "cms_menu_items" ("term_id");--> statement-breakpoint
ALTER TABLE "cms_menu_items" ADD CONSTRAINT "cms_menu_items_menu_id_cms_menus_id_fkey" FOREIGN KEY ("menu_id") REFERENCES "cms_menus"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cms_menu_items" ADD CONSTRAINT "cms_menu_items_parent_id_cms_menu_items_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "cms_menu_items"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "cms_menu_items" ADD CONSTRAINT "cms_menu_items_entry_id_cms_entries_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "cms_entries"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cms_menu_items" ADD CONSTRAINT "cms_menu_items_term_id_cms_terms_id_fkey" FOREIGN KEY ("term_id") REFERENCES "cms_terms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "cms_menu_locations" ADD CONSTRAINT "cms_menu_locations_menu_id_cms_menus_id_fkey" FOREIGN KEY ("menu_id") REFERENCES "cms_menus"("id") ON DELETE CASCADE;