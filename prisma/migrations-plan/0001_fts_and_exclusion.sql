-- Phase 1 first migration plan — DO NOT RUN YET.
-- Apply after `prisma migrate dev` creates the initial tables.
--
-- 1) KnowledgeSource.full-text search column and GIN index.
-- 2) Booking double-booking exclusion constraint backup.

-- ===========================================================================
-- 1. PostgreSQL full-text search for KnowledgeSource
-- ===========================================================================
-- Configuration: 'simple'.
-- Justification: knowledge content may mix English and Hinglish. The 'english'
-- configuration applies English stemming and stop-word removal, which corrupts
-- or drops Hinglish/Romanised tokens. 'simple' performs deterministic
-- lowercasing and tokenisation without language-specific stemming, matching
-- the tokenizer used by Phase 5's deterministic token-overlap scorer.
--
-- Prisma's initial migration creates "searchable" tsvector as a plain nullable
-- column (the schema marks it Unsupported("tsvector")?). Replace it with a
-- stored generated column so title/content/triggerKeywords edits are always
-- reflected automatically with no application-side trigger maintenance.

ALTER TABLE "KnowledgeSource" DROP COLUMN IF EXISTS "searchable";

ALTER TABLE "KnowledgeSource"
  ADD COLUMN "searchable" tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce("title", '')), 'A') ||
    setweight(to_tsvector('simple', coalesce("content", '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(array_to_string("triggerKeywords", ' '), '')), 'C')
  ) STORED;

CREATE INDEX "KnowledgeSource_searchable_gin_idx"
  ON "KnowledgeSource" USING GIN ("searchable");

-- Phase 5 query shape (workspace-scoped):
--   SELECT ..., ts_rank("searchable", plainto_tsquery('simple', $query)) AS rank
--   FROM "KnowledgeSource"
--   WHERE "workspaceId" = $workspaceId AND "isActive" = true
--     AND "type" <> 'CUSTOM_RULE'
--     AND "searchable" @@ plainto_tsquery('simple', $query)
--   ORDER BY rank DESC;

-- ===========================================================================
-- 2. Double-booking exclusion constraint (backup to Phase 2 transaction lock)
-- ===========================================================================
-- btree_gist is required to use equality (=) on "hostId" inside a GiST
-- exclusion constraint alongside range overlap (&&).

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Prisma maps DateTime to TIMESTAMP(3) WITHOUT TIME ZONE. All Booking times
-- are stored in UTC, so AT TIME ZONE 'UTC' interprets those values as UTC
-- when building tstzrange. This avoids schema drift with Prisma's column type.
-- '[)' means adjacent bookings (one ends exactly when the next starts) do not
-- conflict; buffers are accounted for in startUtc/endUtc by the app.

ALTER TABLE "Booking"
  ADD CONSTRAINT "Booking_host_confirmed_no_overlap"
  EXCLUDE USING gist (
    "hostId" WITH =,
    tstzrange("startUtc" AT TIME ZONE 'UTC', "endUtc" AT TIME ZONE 'UTC', '[)') WITH &&
  ) WHERE ("status" = 'CONFIRMED');

-- Limitations / operational notes:
-- * Creating btree_gist may require database privileges not available on every
--   managed PostgreSQL plan; verify with the hosting provider before applying.
-- * This constraint is a final safety net only. It cannot replace the Phase 2
--   transaction + host advisory/row lock used to check slots atomically, and
--   PENDING bookings are excluded by the WHERE clause.
-- * A concurrent insert/update that violates the constraint fails with SQLSTATE
--   23P01 (exclusion_violation). Phase 2 should map that to HTTP 409.
-- * Relying on AT TIME ZONE 'UTC' requires all writers to store UTC values in
--   startUtc/endUtc without exception.
