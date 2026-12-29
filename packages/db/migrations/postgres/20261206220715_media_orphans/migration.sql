CREATE TABLE "cms_media_orphans" (
	"storage" text,
	"storage_key" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cms_media_orphans_pkey" PRIMARY KEY("storage","storage_key")
);
