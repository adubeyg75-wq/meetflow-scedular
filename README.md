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
npm test
```

`npx prisma validate` needs a non-empty `DATABASE_URL` in the environment even though it makes no connection. Pass a temporary one for that command only, for example in PowerShell: `$env:DATABASE_URL='postgresql://localhost/meetflow-scedular'; npx prisma validate`. Never write it to a file.

## Theme and embed widget

- Hosts sign in at `/host/login` and edit colours, corner radius, font (fixed safe list) and light/dark mode at `/host/theme`, with a live preview. The workspace owner sets the workspace theme; an event type can have its own override.
- Themes are stored as JSON on `Workspace.theme` and `EventType.theme`, validated with Zod (`src/lib/theme/schema.ts`), and rendered only as `--mf-*` CSS variables. Raw CSS or HTML is never accepted.
- Embed a booking page on any website:

```html
<!-- Inline -->
<script src="https://YOUR-APP/embed.js" data-workspace="meetflow-demo" data-event="discovery-call" async></script>

<!-- Popup button -->
<script src="https://YOUR-APP/embed.js" data-workspace="meetflow-demo" data-event="discovery-call"
        data-mode="popup" data-button-text="Book a call" async></script>
```

- The iframe sends `{ source: "meetflow-scedular", type: "resize", height }` to the parent page, only to the parent origin that `embed.js` passed in. `embed.js` accepts messages only from the app's own origin with that exact shape. After a booking the page gets a `meetflow:booked` window event with `{ bookingId }` (no personal data).
- Only `/book/*` pages can be framed (`frame-ancestors *`). Every other page sends `X-Frame-Options: DENY` and `frame-ancestors 'none'`.
- Demo: `public/embed-demo.html` (open `http://localhost:3000/embed-demo.html` after seeding).

## WhatsApp reminders (Phase 4)

- Guests get WhatsApp messages only if they tick the opt-in box. Numbers are stored in E.164 (`+919876543210`).
- Each confirmed booking queues up to 4 rows in `ScheduledMessage`: confirmation (now), and reminders 24 hours, 1 hour and 10 minutes before. Reminders already in the past are not queued. The booking and its queue rows are saved in one transaction.
- `POST /api/cron/dispatch-whatsapp` (GET also works, for Vercel Cron) sends what is due. Header: `Authorization: Bearer <CRON_SECRET>`. Call it every minute. It is idempotent: rows are claimed with `FOR UPDATE SKIP LOCKED`, every update checks the row is still ours, and a `SENT` row is never sent again.
- Skipped instead of sent: cancelled bookings, no opt-in, meeting already started, or a reminder too late to be useful (for example the 10-minute reminder after 9 minutes late).
- Failures retry after 1, 5, 15 and 60 minutes, then stop as `FAILED` after 5 attempts.
- Live mode needs two approved Meta templates (`WHATSAPP_TEMPLATE_CONFIRMATION`, `WHATSAPP_TEMPLATE_REMINDER`). Each template body must have exactly 4 variables: `{{1}}` guest name, `{{2}}` event title, `{{3}}` meeting time, `{{4}}` Zoom join link.
- Mock mode (`WHATSAPP_MOCK_MODE=true`, the default) never calls Meta.

Test the cron locally (PowerShell):

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/cron/dispatch-whatsapp -Headers @{ Authorization = "Bearer $env:CRON_SECRET" }
```

## WhatsApp chatbot (Phase 5): no AI

The chatbot uses no LLM or AI of any kind. It is plain TypeScript rules plus PostgreSQL full-text search, and the same message always gets the same answer.

Order, first match wins:

1. **Custom rules** the host writes: trigger phrases and a reply template. Lowest priority number wins. Placeholders: `{{inviteeName}}`, `{{eventTitle}}`, `{{meetingTime}}`, `{{zoomJoinUrl}}`, `{{zoomContext}}`, `{{manageUrl}}`. Unknown placeholders are rejected.
2. **Built-in questions**: talk to a person, cancel, reschedule, join link, meeting time, preparation, thanks, greeting. English and common Hinglish (for example "meeting kab hai").
3. **Knowledge search**: business overview, FAQs and event context, scored by word overlap. It only answers above the workspace confidence threshold (default 0.35).
4. **Fallback**: a polite reply, and the chat is flagged `needsHumanReply` for the host.

- Inbound webhook: `GET/POST /api/whatsapp/webhook`. GET answers Meta's verify-token handshake (`WHATSAPP_VERIFY_TOKEN`). POST checks `X-Hub-Signature-256` with `WHATSAPP_APP_SECRET` (required in live mode; in mock mode without a secret, unsigned test payloads are accepted). Duplicate deliveries are ignored by provider message id.
- One shared WhatsApp number serves every workspace. The workspace is picked from the sender's soonest upcoming confirmed booking, otherwise their most recent one.
- A number with no confirmed booking gets one fixed reply that shares no workspace data, and no thread is stored.
- Host pages: `/host/knowledge` to add, edit and delete entries, plus a **Test the chatbot** box that runs the real engine with a sample guest. It sends and saves nothing.
- Full-text search uses the `searchable` column from `prisma/migrations-plan/0001_fts_and_exclusion.sql`. Until that SQL is applied, the app scores active entries in code instead.

## Limitations

- No database has been connected yet, so migrations, seed and the concurrent-booking integration test have not run against PostgreSQL.
- The rate limiter is in-memory and single-instance. It reads the client IP from `x-forwarded-for`, which clients can fake; it is only trustworthy behind a proxy that overwrites that header (for example Vercel).
- Mapping of the optional exclusion constraint violation (SQLSTATE 23P01) to a 409 conflict is unverified until a real database is available.
- The `meetflow:booked` embed event fires again if the confirmation page is reloaded inside the iframe.
- Booking cancel and reschedule on the manage page are not built yet (read-only view).
- WhatsApp templates, the webhook and the dispatcher's SQL claim query have not run against Meta or a real database yet (no credentials or `DATABASE_URL`). Unit tests cover the logic with mocks and an in-memory store.
- Cancel and reschedule from the manage page are not built yet. `cancelPendingMessages()` exists to stop queued reminders when they are.
- There is no host inbox for chats flagged for a person yet; they are visible in the database (`ChatThread.needsHumanReply`).
