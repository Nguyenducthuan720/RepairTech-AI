# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

RepairTech AI is a Vietnamese-language marketplace for laptop/PC parts and repair services with AI fault analysis (a graduation thesis). `docs/RepairTech_AI_SRS.md` is the source specification: requirements are referenced by ID (FR-xxx, BR-xxx, UC-xx, TC-xx), and scope changes must be recorded there before implementation. User-facing text and API error messages are in Vietnamese.

## Commands

Run from the repo root in PowerShell unless noted. There is no root `package.json` and no lint script; `build` is the type check.

```powershell
node infra/setup-env.mjs                    # create root .env with random secrets (keeps an existing one)
node infra/postgres-local.mjs start         # start|stop|status: project-owned PostgreSQL on 127.0.0.1:5433
npm.cmd --prefix backend run prisma:generate
npm.cmd --prefix backend run start:dev      # API on :5180, Swagger at /docs
npm.cmd --prefix frontend run dev           # Vite on :5173, proxies /api, /images, /socket.io to :5180
ai-service/.venv/Scripts/python.exe -m uvicorn app.main:app --app-dir ai-service --env-file .env --host 127.0.0.1 --port 8000

npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build         # tsc --noEmit && vite build
```

`.\chay.cmd` (`infra/run.mjs`) wraps all of this: `thuong` starts PostgreSQL, API, AI and web in one window; `docker` starts the Docker demo stack; `cap-nhat` backs up its database and rebuilds it from the current code, keeping the data; `tat` stops it; `kiem-tra` tests the Gmail and VNPay settings. No argument shows a menu.

The Docker stack uses its own ports (web and `/docs` on :8080, PostgreSQL on 127.0.0.1:5434) so it can run beside the local setup; `DOCKER_*_PORT` overrides them, as CI does. Its database is a copy, restored by `infra/docker-init-db.sh` from `.local/docker/repairtech_ai.dump` when the volume is empty, or built from the schema when there is no dump. The dump holds real accounts: never commit it. Code changes reach Docker only after `cap-nhat`, which keeps the data; a schema change also needs its `infra/upgrade-*.sql` run on port 5434. The `monitoring` profile adds Prometheus and Grafana.

### Backend tests (Jest)

`connection`, `vnpay`, `shopping-query`, `sales-help`, `product-search`, `build-request`, `pc-builder`, `chat-task` and `booking-window` (`*.spec.ts` without `e2e`) need no database. The `*.e2e.spec.ts` suites write to a real, seeded `repairtech_test` database and require `DEV_AUTO_ACTIVATE=true`. Under `NODE_ENV=test` Nest ignores `.env`, so load it explicitly and override the URL. From `backend/`:

```powershell
$env:DATABASE_URL = node --env-file=../.env -p "process.env.DATABASE_URL.replace('/repairtech_ai','/repairtech_test')"
node --env-file=../.env node_modules/jest/bin/jest.js --runInBand                          # all
node --env-file=../.env node_modules/jest/bin/jest.js --runInBand catalog.e2e -t "test name"  # one
Remove-Item Env:DATABASE_URL    # otherwise the API started from this shell refuses to boot
```

To create the test database, follow `.github/workflows/ci.yml` or `docs/database.md`: schema, then `backend/test/sql/fixtures.sql`. A database built directly from the schema file also needs `infra/postgres-roles.sql` for the API role's grants. Never load `fixtures.sql` or `smoke.sql` into `repairtech_ai`, which holds the real thesis data.

### AI service tests (unittest, no database or Gemini needed)

From `ai-service/`:

```powershell
.venv/Scripts/python.exe -B -X utf8 -m unittest discover -s tests
.venv/Scripts/python.exe -B -X utf8 -m unittest tests.test_database   # one module; append .Class.method for one test
```

`ai-service/evaluation/evaluate_rag.py --diagnosis local|both` overwrites `benchmark_report.json`; `both` also consumes Gemini quota, as does `ingest_knowledge.py --embed`. Most database loaders in `ai-service/datasets/` preview by default and write only with `--apply`, but `ingest_knowledge.py` has no such flag and writes immediately. See `docs/datasets.md` for sources, licences and order.

Load tests: `.local/k6.exe run infra/k6/catalog.js` (or `full-load.js`) against a running API.

## Architecture

React SPA (`frontend`) → NestJS API (`backend`) → PostgreSQL, with NestJS calling FastAPI (`ai-service`) over `/internal/*` using the `X-Service-Token` header (`AI_INTERNAL_TOKEN`). The browser never calls the AI service directly.

### Database is SQL-first and enforces business rules

- `database/repairtech_ai.sql` is the authoritative schema. There are no Prisma migrations; `backend/prisma/schema.prisma` only maps the tables. A schema change means editing the SQL, the Prisma schema, and usually `infra/postgres-roles.sql`, plus an `infra/upgrade-*.sql` script for existing databases.
- Services connect as least-privilege roles. `repairtech_api` has per-table and sometimes per-column grants, so updating a new column can fail with a permission error until it is granted. `repairtech_ai_reader` can only read the `approved_knowledge` view.
- There are 29 tables (`docs/ERD.md`), and the schema stays that small on purpose: data read only with its parent lives in the parent row as `jsonb` or arrays, not in a new table. Read and write quote and repair lines through `src/middleware/lines.ts`. One table can hold two kinds of record, so always filter on `kind`: `quotations` (`change` is extra work on a running repair), `claims` (`warranty` or `dispute`), `payment_transactions` (`capture` or `refund`). An appointment is part of its `repair_orders` row, so the API's `appointmentId` is the repair order id.
- Triggers do real work: snapshotting order lines, holding stock and AI recommendations, freezing accepted quotes, validating appointments, applying stock reservations and refunds, and writing audit logs. Do not duplicate or bypass them:
  - Never update `products.reserved` directly. Inserting an `order_items` row takes the hold; move its `hold_status` to `consumed` or `released`.
  - Accepted quotes are immutable. Create a new version and mark the old one `superseded` in the same transaction.
- `repairTechUrl` (`backend/src/config/database.config.ts`) and `reader_url` (`ai-service/app/database.py`) reject any host, port, role or database other than the expected ones. This is deliberate: port 5432 on the development machine belongs to an unrelated PostgreSQL server.
- `.repairtech/` holds the live PostgreSQL data directory and `.local/` the private PostgreSQL + pgvector build. Both are gitignored; do not delete them.

### Backend conventions

- Routes are under `/api/v1`, except `/health` and `/metrics`. Global setup is in `src/config/app.config.ts`; tests apply the same `configureApp`. Validation rejects unknown body fields, so every accepted field must be in the DTO.
- Use helpers from `src/middleware/transaction.helper.ts`: `withActor` for writes (sets `app.actor_id`, which the audit triggers read), `mapDbError` to turn trigger and constraint failures into 409s (it matches on the trigger's message text), `assertProviderMember` for store ownership, and `asMoney` for bigint VND.
- `AuthGuard` + `@Roles` checks the role only; services must still check ownership. Customer commerce routes use `CustomerGuard`/`@CustomerId`.
- Code touching orders, payments or stock holds must first call `lockSubject` (`modules/commerce/settlement.ts`), so all writers lock in the same order. Process multiple SKUs in `product_id` order.
- VNPay results arrive by IPN or by the signed return address (`handleVnpayReturn`, needed because VNPay cannot call localhost); both go through `handleVnpayIpn`, which settles once.
- Checkout, payment and confirmation writes use an `Idempotency-Key` header backed by the `idempotency_keys` table.
- Marking an order `delivered` completes it and issues its warranties in the same transaction; the customer confirms nothing and may ask for a return for 7 days (`returnWindows` in `settlement.ts`, read from the audit log). A returned order ends its warranties. Revenue counts orders that are both completed and paid. A pending order holds stock with `holdUntil` (24 hours and at least four opening hours), and `ExpiryService.remindShops` chases unconfirmed orders during opening hours. Bookable slots follow each shop's `opening_hours` (`modules/repair/booking-window.ts`).
- Write a shop's address with `shopAddress` (`src/middleware/shop-address.ts`, or `SHOP_ADDRESS` in raw SQL): many `address_line` values already contain the city.
- Customer actions a shop must act on go through `NotificationsService.notifyShop`; admin work goes through `notifyAdmins`.
- All email goes through `Mailer` (`modules/mail/mailer.service.ts`), which signs in to Gmail with `SMTP_USER`/`SMTP_PASS`, is off under `NODE_ENV=test`, and sends mail for sample addresses to `SMTP_USER`. Keep customer names, phones, addresses and amounts out of every email.
  - `daily-mail.service.ts`: from 7:00 Vietnam time, one summary per admin and order-handling staff member. The `daily_summary` notification saved in the same transaction marks the day as sent.
  - `staff-mail.service.ts`: a new order or booking goes at once to admins and to the shop's order-handling staff (BR-108). Create it with `NotificationsService.notifyNewWork`, not `notifyShop`; a VNPay order is announced only once paid, by `handleVnpayIpn`. Both this and the customer mail extend `NoticeMail` (`notice-mail.ts`).
  - `customer-mail.service.ts`: customers hear about a new order and its steps, a coming or missed visit, a quote to approve, a finished repair, a delivery and a repair certificate. It follows the matching `notifications` rows and marks them with `emailed_at`, so a new kind needs only an entry in `MOMENTS`.
- With a working `Mailer`, registering sends a 6-digit code and the account stays `pending` until `auth/confirm-email` gets the code and the password (BR-095). Sample addresses, and runs without Gmail such as the tests, follow `DEV_AUTO_ACTIVATE` instead.
- The Google button (`GoogleButton.tsx` → `auth/browser/google`) needs `GOOGLE_CLIENT_ID` and stays hidden without it. `GoogleService` verifies the ID token itself and accepts only addresses Google runs; accounts are matched by email (BR-097).
- `FixedAdminService` resets one admin to `ADMIN_EMAIL`/`ADMIN_PASSWORD` at every start (BR-109); empty turns it off.
- Password reset uses a 6-digit code sent by `Mailer` (BR-098); a sample address's code goes to `SMTP_USER`. Without Gmail it is printed in the API console outside production. The API never returns it. Sign-in limits (`modules/auth/attempt-limiter.ts`) are per process.
- Warranty claims move `pending → accepted → ready → resolved` (or `rejected`). Only a shop's owner or manager, or an admin, decides a `pending` claim (`claimHandler`); clerks do the later steps. The shop and admin screens share `components/warranty/`. Each step is appended to `claims.events`, and `ExpiryService.remindWarranties` chases late ones. `POST /lookup` is public and rate limited, and returns no customer names, customer addresses or amounts. With a phone alone it returns warranties only, with masked codes and no terms; orders, repairs and terms also need the code.
- Repairs arrive from the web or the counter (`repair_requests.origin`). `IntakeService` (`modules/repair/intake.service.ts`) receives walk-ins: it reuses the user with the same phone or creates a `is_walk_in` user who cannot sign in, and from ten waiting devices issues a call-back slip instead. Staff may record what a customer decided in person or by phone; pass the staff member as `actorId` so the audit log names them.
- A web booking is one shop and one free hour (BR-094). `services/book` and `ai/analyses/:id/book-repair` both end in `RepairService.bookRepair`, and `modules/repair/visit.ts` creates an accepted 0đ inspection quote and assigns a free technician, the same shape as a walk-in. There is no quoting before the visit, no quote comparison and no repair at the customer's home; do not bring them back. `POST appointments` only books a new hour on an accepted quote after a missed or cancelled visit. Old requests without an hour stay readable and are received at the counter (`test/quotes.ts` seeds them). Take `lockCounter` before giving out a technician's time.
- The counter always searches first (`intakes/find`), and `receive` refuses a second job for a phone with one waiting unless `anotherDevice` is set. An inspection of a 0đ quote must name an official price.
- `ExpiryService.followVisits` reminds customers, reports late visits to the shop and closes missed ones (`missed_at`) after closing time, never pickups, old home visits or bundles.
- The shop can fetch the device and bring it back (BR-103 to BR-107, `modules/repair/trips.ts` and `trips.service.ts`); the repair itself is always at the shop.
  - A shop offers it by listing `providers.pickup_areas`. A pickup order has a non-null `trip_fee`; `collect_from` starts the two-hour window and `start_at` is the technician's slot after it. `courier_id` is the person on the current trip, either way.
  - `scheduled → collected → inspecting`. Trip fees are lines with a `trip` field, recomputed by `withTrips` whenever the lines change; never add them by hand. A declined pickup repair goes to `awaiting_acceptance`, because the device still has to be handed back.
  - Photos are in `repair_orders.device_photos` (`bytea[]`, raw SQL only) because `/images` is public. Read them through `GET repair-orders/:id/photos/:n`.
  - Cash taken by a clerk sets `payments.taken_by`; the order completes when an owner or manager confirms it.
  - A customer who brings a pickup booking in turns it into an ordinary visit without fees (`beginVisit`).
- `service_mode = 'on_site'` remains only for old records. Declining after inspection is free, even when the booked quote had a fee.
- A finished repair is closed by the shop in one step: `RepairService.handOver` accepts the work, records the cash (owner or manager only when money is due), completes the order and issues the warranty. The customer confirms only when paying online. The technician's "Sửa xong" goes straight from `repairing` to `awaiting_acceptance`; the `testing` status remains for older orders.
- After receiving a device the shop phones the customer, then `RepairService.priceCall` (`POST repair-orders/:id/price-call`) records the fault, price, `pickup_at` and answer in one step: `agreed` starts the repair, `declined` closes it free, `unreached` leaves it in `awaiting_approval` for the customer or a later call (`counter-decision`, open to web orders too). The customer is always sent what was recorded. `agreed` and `declined` need `calledAt`, the time staff really spoke to the customer (BR-102); the system places no calls.
- Cleaning-only work carries no warranty (BR-100): `careOnly` in `modules/repair/care.ts` judges the quote lines, not the booked service. `frontend/src/lib/repair-care.ts` holds the same rule for the form, so change both.
- `ExpiryService.followAnswers` handles a price nobody answers (`modules/repair/answers.ts`): remind at 24 h, have the shop call again at 48 h, stop the repair (or continue at the old price for extra work) at 7 days. Silence never approves a price.
- `POST /lookup` also accepts a serial number or IMEI, with the same masking and limits as a phone.
- Redis is optional. With `REDIS_URL`, reservation expiry runs through BullMQ and reads are cached; without it, `ExpiryService` uses an in-process timer and the cache is a pass-through.
- The Socket.IO gateway is public and only emits `catalog:changed` as an invalidation signal. Never send data on it.

### AI flow

`AiService.sendMessage` (`backend/src/modules/ai/ai.service.ts`) saves the user message, then routes it:

1. If neither the conversation nor the message is safety-related, `parseShopping` (`modules/catalog/shopping-query.ts`) may treat it as a price/stock query, answered from PostgreSQL alone. These turns are filtered out of the diagnostic context.
2. `parseBuildRequest` (`modules/services/build-request.ts`) runs before that for whole-PC requests, asks for a missing purpose or budget, and answers with `ServicesCatalogService.suggestPcBuild`, the same rules as the Build PC page. `buildNeeds` turns the customer's words into RAM/SSD/VRAM/GPU minimums; an unmet need must be stated, never claimed.
3. `parseHelp` (`modules/ai/sales-help.ts`) answers buying and repair-process questions from fixed text, and order status from PostgreSQL, without Gemini. It runs after the build check and before the shopping check. These turns start with `HELP_PREFIX` and are also kept out of the diagnostic context. `POST /ai/help` gives guests the same fixed answers.
   Before it, `parseTask` (`modules/ai/chat-task.ts`) spots "đặt giúp tôi" requests and starts a guided order or booking. The questions run in the browser (`lib/chat-task.ts`, `hooks/useChatTask.ts`), so phone numbers and addresses never enter the AI history. Orders go through `ai/workflows/preview-order` and `confirm-order`, bookings through `services/book`, and only the confirm button sends either.
4. Otherwise it calls `/internal/diagnose`. `ai-service/app/rag.py` checks hazards first, redacts PII, answers unrelated messages from `scope.py` without Gemini, then uses approved knowledge through local topic rules, pgvector + Gemini, or lexical search as a fallback. Gemini is optional. Calls share one client (`gemini_client`) and run through `first_answer`, which adds a backup model after 2.5 s and stops at 8 s (14 s without a reviewed card), so do not call the SDK directly in this path.
5. When the customer tried the advice and it failed (`ai-service/app/followup.py`, no Gemini), the service returns `unresolved` and `replacementOptions` turns the last analysis into "replace the part" options plus a repair booking, skipping parts already swapped.
6. The backend validates the response and matches faults to part categories, verified compatibility, stock and labor prices.

Approving a knowledge document also embeds it (`embedKnowledge` in `admin.service.ts`). `knowledge_documents.embedding` is `vector` with pgvector and `real[]` without, so writes must handle both. Failure leaves the document approved and returns `searchable: false`.

Invariants: the AI never produces SKUs, prices or stock and never writes transactions; only `approved` knowledge documents are retrievable; only `verified` rows in `product_compatibility` count as compatible; when no reliable price exists, leave the total empty and ask for a quote. Alternative causes are priced as separate options, never summed. Evaluation questions must never enter the knowledge base.

### Catalog search

`GET /products?q=` matches in memory through `modules/catalog/product-search.ts` (synonyms, accents, units, typos). The index holds text only and is rebuilt when the `catalog` view changes; price, stock and visibility always come from SQL. Add synonyms to `SYNONYMS` there, with a case in `test/product-search.spec.ts`. The AI's price lookup uses `shopping-query.ts` instead.

### Build PC

`suggestPcBuild` reads stock and hands it to `modules/services/pc-builder.ts`, pure functions with no database (BR-110, BR-111). It keeps up to 20 good-value parts per group, joins CPU, mainboard, RAM, GPU, SSD, PSU, case and cooler, and returns the fastest, balanced and cheapest builds. No AI takes part (BR-114): the purpose alone decides which build is recommended. Keep it that way.

- It reads product names before imported specifications, because several imported figures are wrong. A part whose fit is not confirmed is left out.
- Every build is complete. When the budget is too small, the answer names the cheapest working build instead of loose parts.
- Customers can swap one part (`POST services/pc-build/swap`, BR-113): `swapOptions` keeps the other parts and offers only what passes `checkFit`. Suggesting and swapping share the same `read*` and fit helpers, so change a rule there once.
- GPU and CPU speeds are a reference table in that file, so a new chip family needs a row there.
- Shops enter these specifications in the product form (`ProductsSection.tsx`). `GET /products?specs=` takes a JSON object and matches all of its values.

### Frontend

- There is no router or state library. `App.tsx` switches on a `Place` value (`src/lib/routes.ts` maps each page to a Vietnamese path such as `/linh-kien` or `/chan-doan`) and passes the `useShop` controller (session, cart, checkout) down as props. Move between pages with `go`/`navigate` so the address, refresh and Back stay correct. Admin accounts get `AdminPortal` in place of the storefront.
- `/dieu-hanh` opens `pages/staff/StaffPortal.tsx` instead of the storefront for a shop's people. `positions.ts` builds the menu from the position (clerk, technician, manager, owner), `lib/shop-access.ts` holds the access checks and `useStaffData.ts` loads the data; the API checks positions again. Both portals share `components/portal/` (`PortalShell`, `Primitives`), so change the frame there.
- Every list of parts uses `components/parts/ProductCard.tsx`; `ProductShelf.tsx` is the scrolling row and loads its own products when near the screen. PC part groups, their names and order live in `components/parts/categories.ts`.
- `shop.add` takes an optional `quantity` and `onAdded` (used by "Mua ngay") and keeps them through sign-in. A refused add shows its reason in the toast.
- Selling and repair are the main flows. The assistant (`components/ai/Assistant.tsx`) is a floating panel mounted once in `App.tsx`, so its conversation survives page changes; `/chan-doan` shows the same instance as a full page. The five repair steps live only in `lib/repair-flow.ts`. The booking page asks four questions (BR-101); keep it that short.
- Opening the bell or the notification page marks everything as read. `lib/notices.ts` maps each notification kind to the page it opens; add new shop-only kinds to `SHOP_ONLY` there.
- Admin sections have addresses too: `/quan-tri?muc=<section>`. The overview reads `GET admin/trends?days=7|30|90`, which counts revenue on the Vietnam-calendar day a job became `completed` (from `audit_logs`).
- Charts are hand-built in `components/ui/Charts.tsx` with the `chart-1`/`chart-2` tokens, a pair checked for colour blindness; do not add a chart library or other series colours.
- Model selectors use `components/ui/ModelPicker.tsx`; `device_models` holds about 1,900 rows, so do not render them in a `<select>`.
- Pages must work from 320 px up. Admin tables use the `admin-table` class, which turns rows into cards on phones; give every cell except the first and the actions a `data-label`, and keep the scroll wrapper `relative`.
- All requests go through `call()` in `src/lib/shop-api.ts`. The access token stays in memory; the refresh token is an httpOnly cookie handled by `/auth/browser/*`, which requires the `X-RepairTech: web` header.
- Colours come only from the tokens: board green is the brand surface, `primary` the action colour on white, and `tag` yellow is reserved for the main action on green. Do not add raw `red-*`/`blue-*` classes.
- The look is a circuit board; keep it free of template habits. `h1`, `h2` and prices use `font-display` (Saira Semi Condensed), body text Be Vietnam Pro. Corners are nearly square through the `--radius-*` tokens. Lists of parts use `.part-tray` (one line between neighbours, no boxes inside boxes). In the storefront do not join text with "·", add "→" to links, or label every part "Còn hàng"; say only when it is sold out.
- Tailwind v4 is configured in CSS: theme tokens (`primary`, `surface`, `on-surface`, ...) and shared `shop-*` classes are in `src/style.css`. `@/` maps to `src/`.

### Data conventions

UUID keys generated by the database, snake_case tables, integer VND in `bigint`, and UTC `timestamptz` displayed as Asia/Ho_Chi_Minh. Transaction records are archived or change status; they are not hard-deleted.

## Documentation

All documents live in `docs/`; only this file stays at the root. Put new ones there instead of beside the code.

- `RepairTech_AI_SRS.md`: requirements, business rules, test cases
- `phan-tich.md`: architecture and business flows
- `ERD.md`: tables
- `database.md`: setup, backup, restore
- `datasets.md`: data sources, licences, import order
- `backend-report.md`: test results and operations
