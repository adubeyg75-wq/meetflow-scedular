# meetflow-scedular

Multi-tenant scheduling web app and embeddable booking widget — a Calendly alternative with a full runtime theme engine, automatic Zoom meetings, timed WhatsApp reminders, and a 100% self-made deterministic, knowledge-grounded WhatsApp chatbot (no LLM and no external AI service).

## Stack

- **Next.js (App Router)** + **TypeScript (strict)**
- **Tailwind CSS** + `--mf-*` CSS custom properties for live runtime theming
- **PostgreSQL** + **Prisma ORM**
- **Zod** validation on API routes, server actions, webhook payloads and forms
- **Host dashboard auth:** signed HTTP-only session cookies with email + password (`bcryptjs` hashes; server-side `Session` table)
- **Background jobs:** database-backed `ScheduledMessage` queue dispatched by `POST /api/cron/dispatch-whatsapp` with a `CRON_SECRET` bearer header
- **Zoom:** Server-to-Server OAuth (with deterministic mock mode)
- **WhatsApp:** Meta WhatsApp Business Cloud API (with mock mode; business-initiated template messages outside the 24-hour window)
- **Chatbot:** deterministic TypeScript pipeline + PostgreSQL full-text search (no AI)
- **Timezone math:** `date-fns@4` + `@date-fns/tz` (all timestamps stored in UTC; default `Asia/Kolkata`)

## Environment variables

Copy `.env.example` to `.env` and fill in the values you need. Names only are listed below (no values):

```
DATABASE_URL=
APP_BASE_URL=
DEFAULT_TIMEZONE=
AUTH_SECRET=
AUTH_URL=
CRON_SECRET=
ZOOM_MOCK_MODE=
ZOOM_ACCOUNT_ID=
ZOOM_CLIENT_ID=
ZOOM_CLIENT_SECRET=
WHATSAPP_MOCK_MODE=
WHATSAPP_API_VERSION=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_APP_SECRET=
WHATSAPP_VERIFY_TOKEN=
WHATSAPP_TEMPLATE_CONFIRMATION=
WHATSAPP_TEMPLATE_REMINDER=
WHATSAPP_TEMPLATE_LANGUAGE=
```

`ZOOM_MOCK_MODE` and `WHATSAPP_MOCK_MODE` default to `true` when unset or empty, so live provider keys are not required while mock mode is on. The Zod env loader validates formats eagerly without breaking `npm run build` on an empty `.env` and reports clear, value-free errors at runtime for missing required keys.

## Getting started

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Database commands

Set `DATABASE_URL` in `.env` first (a running PostgreSQL instance is required).

```bash
npm run db:check    # verifies the PostgreSQL connection (credentials are masked in output)
npm run db:migrate  # runs db:check, then `prisma migrate dev`
npm run db:seed     # runs db:check, then seeds a demo workspace, host, event types, weekly availability and knowledge entries
```

`npm run db:check` fails cleanly with a clear message if `DATABASE_URL` is empty. The seed script is idempotent and generates a random one-time host password at runtime if the host account does not exist (it never stores plaintext passwords in source or files).

The planned full-text search column and double-booking exclusion constraint SQL live in `prisma/migrations-plan/0001_fts_and_exclusion.sql` with rationale in `prisma/MIGRATION_PLAN.md`; they have not been applied yet.

## Checks

```bash
npx prisma validate
npx prisma generate
npx tsc --noEmit
npm run lint
npm run build
```
