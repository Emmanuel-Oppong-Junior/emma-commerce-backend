-- P10-K.6 (UAT-017): storefront content pages (terms, privacy, returns, delivery, FAQ, about), read by path.
CREATE TABLE "ContentPage" (
    "id" TEXT NOT NULL,
    "path" VARCHAR(500) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "metaTitle" VARCHAR(120),
    "metaDescription" VARCHAR(320),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentPage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContentPage_path_key" ON "ContentPage"("path");

ALTER TABLE "ContentPage" ADD CONSTRAINT "ContentPage_path_check"
  CHECK ("path" ~ '^/[^/?#\s]' AND "path" !~ '/$');
ALTER TABLE "ContentPage" ADD CONSTRAINT "ContentPage_body_check" CHECK (length("body") BETWEEN 1 AND 50000);
ALTER TABLE "ContentPage" ADD CONSTRAINT "ContentPage_schedule_check"
  CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "endsAt" > "startsAt");

-- CDN purges (P9-C): a page change records catalogue.changed.v1 with reason content-page, like every catalogue table.
CREATE TRIGGER "ContentPage_catalogue_insert" AFTER INSERT ON "ContentPage" REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION "catalogue_rows_changed"('content-page', 'id');
CREATE TRIGGER "ContentPage_catalogue_update" AFTER UPDATE ON "ContentPage"
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION "catalogue_rows_changed"('content-page', 'id');
CREATE TRIGGER "ContentPage_catalogue_delete" AFTER DELETE ON "ContentPage" REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION "catalogue_rows_changed"('content-page', 'id');
