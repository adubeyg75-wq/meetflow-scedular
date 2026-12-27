# First migration plan (written, NOT executed)

No migration has been created or applied. `prisma/schema.prisma` is the single
source of truth for tables; the SQL in `prisma/migrations-plan/0001_fts_and_exclusion.sql`
is the planned first follow-up migration after `npx prisma migrate dev` generates
the initial tables.

## 1. `KnowledgeSource.searchable` (PostgreSQL full-text search)

- **Column:** stored generated `tsvector` over `title` (weight A), `content`
  (weight B), and `array_to_string(triggerKeywords, ' ')` (weight C).
- **Index:** `GIN ("searchable")`.
- **Text search configuration:** `'simple'`.
  - **Why not `'english'`:** content can mix English and Hinglish. `'english'`
    stems words and removes English stop words, which corrupts or drops
    Romanised Hinglish tokens. `'simple'` lowercases and tokenises
    deterministically without language-specific stemming, keeping retrieval
    aligned with Phase 5's token-overlap scorer.
- **Generated vs trigger:** a stored generated column updates automatically on
  INSERT/UPDATE of `title`, `content`, or `triggerKeywords` with no application
  triggers to drift out of sync. Requires PostgreSQL 12+.
- Prisma declares the column as `Unsupported("tsvector")?`, so the generated
  Prisma Client omits it from writes; SQL owns its definition.

## 2. `Booking` double-booking exclusion constraint (backup)

- **Extension:** `btree_gist`.
- **Constraint:**
  `EXCLUDE USING gist ("hostId" WITH =, tstzrange("startUtc" AT TIME ZONE 'UTC', "endUtc" AT TIME ZONE 'UTC', '[)') WITH &&) WHERE ("status" = 'CONFIRMED')`.
- **Why the `AT TIME ZONE 'UTC'` cast:** Prisma maps `DateTime` to
  `TIMESTAMP(3)` without time zone. Since every timestamp is stored in UTC, the
  cast interprets those stored values as UTC when constructing `tstzrange`,
  avoiding schema drift against Prisma's introspection.
- **Limitation:** creating `btree_gist` requires sufficient database
  privileges; verify support with the PostgreSQL host before applying. The
  constraint only covers `CONFIRMED` bookings and is a last-resort safety net —
  Phase 2's transaction + host lock remains the primary conflict check, and
  SQLSTATE `23P01` should be surfaced as HTTP 409.

## Apply order (later, only after approval)

1. `npx prisma migrate dev --name init` (creates the base tables).
2. Review and apply `prisma/migrations-plan/0001_fts_and_exclusion.sql`
   as a migration SQL step (or fold into a hand-authored migration).
3. `npx prisma generate` (client stays aligned with `schema.prisma`).
