# AMO Operations System

Operations system for **AMO (Apex Mega Oil)**, Cambodia. Built first for bulk fuel sold by the litre from tanks; since
December 2026 the owner sells packaged oil by the piece (bottles, boxes, barrels), so stock tracking, tanks and
facilities are switched off for now (see "Switches" below). One Next.js app with three portals: **Admin** `/admin` (owner, manager), **Staff**
`/staff` (sales, plant/warehouse), **Customer** `/portal` (placeholder). English + Khmer, KHR + USD.

Database, login and data access run on **Neon** (Postgres + Neon Auth + Neon Data API). There is no local database
and no Docker: development and the test site use the Neon branch `development`, the live site uses `production`.
Prototype screenshots: [`docs/reference/`](docs/reference/). The plans and handoff notes are kept outside this repo.

---

## Run it

1. **Set up Neon** (once, in the browser): a project in **Singapore** (`aws-ap-southeast-1`) on Postgres 18, a
   `development` branch, Neon Auth on (e-mail + password, `localhost` allowed), Data API on with **Use Neon Auth**
   ticked and **Grant public schema access** unticked (the migrations set the grants themselves).
2. **Fill in `.env.local`** (copy `.env.example`) with the `development` branch's values:
   - `NEON_AUTH_BASE_URL`: Auth → Configuration → Auth URL
   - `NEON_AUTH_COOKIE_SECRET`: `openssl rand -base64 32` (32+ characters, a different one per environment)
   - `NEON_DATA_API_URL`: Data API → API URL
   - `DATABASE_URL` / `DATABASE_URL_UNPOOLED`: Connect → connection string with pooling on / off
   - `ALLOW_SEED=1` (development only: allows the demo data)
3. **Create the schema + catalogue**: `npm run db:migrate` then `npm run db:seed`, then **Data API → Refresh schema
   cache** in the Neon console (see "Changing the database" below).
4. **Create the test users + 30 days of demo activity**: `npm run seed`
5. **Start**: `npm run dev` → <http://localhost:3000>
6. **Check the security rules**: `npm run test:rls` (every role tries reads/writes it must not be allowed to do).

Without `.env.local` the app still starts and the login page shows these steps.
`npm run test:db` needs no Neon at all: it checks the migrations, seed and RLS on an in-memory Postgres (PGlite).

The running app needs only `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` and `NEON_DATA_API_URL` (all server-only,
never `NEXT_PUBLIC_`); the `DATABASE_URL`s are for the scripts. Photos of customers' shops need three more (see "Photos");
without them the app simply has no photos.

### Test users (password `Amo-demo-2026`)

On your PC and on the test site only (Neon `development`); they don't exist on the live site.

| E-mail | Role | Lands on |
| --- | --- | --- |
| owner@amo.test | Owner (sees cost, margin, users) | `/admin` |
| manager@amo.test | Manager | `/admin` |
| sales@amo.test | Sales staff, Phnom Penh Refinery (Sreymom) | `/staff` |
| sales2@amo.test | Sales staff, Phnom Penh Refinery (Bopha), to try shared customers | `/staff` |
| ops@amo.test | Plant / warehouse, Phnom Penh Refinery | `/staff` |

The seed reproduces the prototype: 8 tanks holding **446,000 L** of 640,000 L, 98,800 L produced, 10 orders
(paid in full, one partial, one overdue by 12 days, one unpaid, one draft), and a demo exchange rate of ៛4,100 = $1.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck` / `lint` | Route types + TypeScript / ESLint |
| `npm run db:migrate` | Applies pending `db/migrations/*.sql` (one transaction each, recorded in `public._migrations`). `-- --status` lists them |
| `npm run db:seed` | Migrations + `db/seed.sql` (the catalogue, once). Needs `ALLOW_SEED=1` |
| `npm run seed` | Test logins in Neon Auth, their profiles, 30 days of demo activity, whose customer each demo customer is. Needs `ALLOW_SEED=1`; safe to re-run |
| `npm run seed:amo-demo` | AMO-style demo products (bottles with boxes of 6/8/24, a 5 L can, barrels whose price changes often, two bottles sold in boxes only that get cheaper by quantity; every price is made up). Development only (`ALLOW_SEED=1`); safe to re-run. `test:rls` needs them (and `npm run seed`) |
| `npm run test:rls` | Forbidden reads/writes for anonymous, sales, ops, manager, owner, through the Data API with each user's JWT |
| `npm run test:db` | Offline: migrations + seed + 377 ledger/RLS/flow checks on PGlite with a stand-in for Neon |
| `npm run test:photos` | Offline: requests to the photo storage are signed as in Amazon's published examples |
| `node --env-file=.env.prod.local scripts/setup-production.mjs` | Production only, once (see "Going live"): the one facility, the owner's login and profile, her Neon Auth admin role. Refuses demo data, mixed-up settings and `ALLOW_SEED`; safe to re-run |

### Changing the database

A schema change is a new file in `db/migrations/` plus the matching change in `src/lib/database.types.ts` (kept by
hand), then `npm run db:migrate` on `development`. Never edit a migration that has been applied. In SQL, the signed-in
user is `public.current_user_id()`, not `auth.uid()` (see "How it works"; `test:db` checks it).

**Then refresh the Data API:** Neon console → the branch → **Data API → Refresh schema cache**. Neon's Data API keeps the
list of tables it read earlier, and does not notice a migration by itself (on 28 Dec 2026 it was still old after 7
minutes; [Neon's docs](https://neon.com/docs/data-api/troubleshooting) say the same). Until then, code that uses a new
table or column gets errors. (On 31 Dec 2026, after days without use, it knew the new columns at once: it reads them
when it wakes up. Don't count on it.)

**Releasing a schema change:** migrate `production` → refresh its schema cache → merge. In that order the live site
never runs code that its database or Data API doesn't know yet.

---

## What is built

| Phase | Status |
| --- | --- |
| **0 Foundations** | Schema, RLS, triggers, RPCs, seed, types; login with role redirect; `requireRole()` on `/admin` and `/staff`; sidebar like the prototype |
| **1 Admin core** | Products (owner-only cost section), facilities, tanks (live levels, utilization, LOW badge), customers, movements (IN/OUT/TRANSFER/ADJUSTMENT), production batches (create, start, complete, cancel) |
| **2 Sales & payments** | New order (bulk: product + tank + litres; packaged: units), confirm (stock out), payments (default full balance, partial allowed, void with reason), payments page with KPIs + chips, receivables, printable invoice/receipt, dashboard, CSV export (orders, payments, movements), owner-only gross profit |
| **3 Staff portal** | Staff home (my facility's tanks, today's orders), new order, record payment, tanks, record movement; English/Khmer switch; error boundaries + request error logging; `test:rls` script |
| **Since** | Moved from Supabase to Neon; owner's Users page on Neon Auth; every product sells in KHR and USD at the owner's exchange rate; renamed to AMO; test site on Vercel with demo data (see Hosting) |
| **Simplified for go-live** | Tanks and Production hidden by a switch (`src/lib/features.ts`; tanks keep working behind the scenes); order screen with a product picker (search, placeholder pictures, stock per facility); discounts for owner and manager only |
| **Orders without stock** (PLAN2 7b) | Stock tracking off behind a database switch (`app_settings.track_stock`): confirming moves no stock and is never refused for stock. The order screen asks only customer, currency, products and quantities; the facility is filled in by the database and shown nowhere on orders or invoices. Dashboard from orders (sold today, drafts, orders per day, recent orders, top products). Movements and Facilities pages hidden |
| **Orders the way AMO sells** (PLAN2 7c) | Customer search with "+ New customer" on the order screen; products sold as single pieces or in boxes (box sizes with optional box prices); free samples on any line (price 0, counted apart, cost shown to the owner); "price changes often" products priced on each order by an owner or manager; customers with an area and a salesperson; the orders list shows what each order contained |
| **Live** (PLAN2 8) | The live site on Neon `production`, order numbers without gaps, passwords and login e-mails managed in the app, nightly backups |
| **The owner's prices** (PLAN2 8b, part A) | A box gets cheaper from a number of boxes (e.g. $100, from 21 boxes $96, from 51 boxes $94), set on the Products page; products sold in boxes only (one bottle only as a free sample) |
| **Whose customer is it** (PLAN2 8b, part B) | Every customer is the owner's, a manager's or a salesperson's, may be shared, or is for everyone (walk-in). Sales staff see only their own and shared customers, with those orders and payments, on a Customers page made for phones: call, map, add, share. Addresses open Google Maps. Every confirmed order remembers whose sale it was |
| **Sales pay** (PLAN2 8c) | The owner's **Sales pay** page: per month and salesperson the boxes and sales from their own and shared customers, the rate, and what she owes them; "Mark as paid" keeps the numbers; every month stays and can be downloaded for Excel. Nobody else can read any of it |
| **The owner's wishes of 28 Dec** (PLAN2 8d) | The phone number comes first: customers are found by either of two numbers however they are written, the name is optional, and the order screen fills in phone and place. The owner types her own price for any product and it is remembered per customer. Managers don't see her own customers (a switch). Sales pay in two steps: the first boxes of a month at one rate, every box after that at another |

Next: PLAN2 Phase 9 (Khmer on every screen, logo, product pictures). Not built yet: the customer portal (placeholder), online payments.

## Hosting

Two **Vercel** projects deploy `main` on every push (other branches get preview deployments):

| Site | Vercel project | Neon branch | Who signs in |
| --- | --- | --- | --- |
| **Live site** <https://amo-ops.vercel.app> | `amo-ops` (Production variables → `production`; Preview variables → `development`) | `production`: the real data | The owner and the staff logins she creates |
| **Test site** <https://amo-test-theta.vercel.app> | `amo-test` | `development`: the demo data | The test users below |

Since 24 Dec 2026 (PLAN2 Phase 8). Try changes and run the click-through on the test site, never on the live site.

- `vercel.json` pins the functions to **Singapore (`sin1`)**, next to the Neon database. Without it Vercel uses
  Washington, D.C., and every page waits on round trips across the Pacific.
- Environment variables (Vercel → Settings → Environment Variables): `NEON_AUTH_BASE_URL`, `NEON_DATA_API_URL` and
  `NEON_AUTH_COOKIE_SECRET` (its own secret, never the local one). A change takes effect after a redeploy.
- Every address the app is opened at must be listed on its Neon branch under **Settings → Better Auth → Domains**
  (full origin, no trailing slash). Otherwise Neon refuses the sign-in (403 `INVALID_ORIGIN`): the login form says
  "Wrong e-mail or password" and the server log has the real reason. Preview deployment addresses are not listed, so
  signing in works on the production address only. Never add `https://*.vercel.app` (it trusts every Vercel site).
- Another host (Netlify, Cloudflare) needs the same three variables with its own secret, and its address listed on
  Neon. The app uses nothing Vercel-only.

## How it works

- **Login**: Neon Auth (managed Better Auth) through `@neon/auth`. `src/proxy.ts` runs Neon's middleware (keeps the
  session cookies fresh, sends signed-out visitors to `/login?next=…`). Sign-in is a Server Action; `/` then sends each
  role to its portal.
- **Who is signed in**: `src/lib/auth/token.ts` asks Neon Auth for the session's JWT (`GET /token`) once per request. The
  JWT's `sub` is the user id; `getCurrentUser()` adds the `profiles` row (role, facility, active).
- **Data**: `src/lib/db/server.ts` `createClient()` is a `NeonPostgrestClient<Database>` that sends that JWT to the Data
  API, so Postgres runs every query as `authenticated` with that user's claims and RLS decides what comes back.
  The browser never talks to Neon directly. Functions and policies ask `public.current_user_id()` who is signed in,
  **never Neon's `auth.uid()`**: that one forgets the user on the first request of a new database connection (measured
  28 Dec 2026, `20261228200000_signed_in_user.sql`), so the first page after a quiet spell could come back empty.
- **Users**: a login lives in Neon Auth; access lives in `profiles`. The owner's Users page creates logins (Neon Auth
  admin API) and profiles (`admin_upsert_profile()`); deactivating also bans the login. Owners are Neon Auth admins.
- **Passwords** (PLAN2 Phase 8): everyone changes their own under **Change password** at the bottom of the menu
  (`changeOwnPassword`: Neon Auth checks the current one; this device stays signed in, the others are signed out;
  English, or the staff member's language). The owner gives anyone else a new one on the Users page (**Set password**:
  `admin.setUserPassword`, then `admin.revokeUserSessions`), never her own. She also changes anyone's login e-mail
  (her own too) in **Edit user** (`admin.updateUser`; a taken address is refused before anything else changes; no
  e-mail is sent, so there is no "change my own e-mail"). With only one facility (production), the
  Users page shows no facility at all: staff logins get it automatically.
- **Company name**: `src/lib/brand.ts` (sidebar, login, browser tab, invoice). The logo is text until the real one exists.

## Photos

One picture per customer, never required (PLAN2 Phase 8d): on the order screen, the order page, the salesperson's customer
cards and in "Edit customer". Take one, choose one or drop one in.

- **Where:** a private bucket in **Neon Object Storage**, not in the database. It is a storage of its own on Neon's free plan
  (5 GB per project, read 31 Dec 2026: [plans](https://neon.com/docs/introduction/plans),
  [storage](https://neon.com/docs/storage/overview)), so photos don't use up the database's 1 GB. The browser makes each
  picture small first (at most 1280 px, about 100 to 200 KB: `lib/shrink-photo.ts`), so 5 GB hold more than 25,000. Any other
  S3-compatible storage works with the same three settings; `lib/s3.ts` signs the requests itself, no extra package.
- **Who sees one:** whoever may see the customer. `/api/photos/...` reads the customer as the signed-in person first; the bucket
  is private and its keys stay on the server. `customers.photo` holds the place of the file, checked by the database.
- **Watch:** opening photos counts toward the project's network transfer (5 GB a month on the free plan, shared with the
  database, and the project pauses when it is used up). A picture never changes under its address, so each browser loads it once.
- **Not in the nightly backup** (that is the database). Nothing is deleted: a replaced photo stays in the bucket.

**To switch it on, for each Neon branch by itself:** Neon console → the branch → **Object storage** → create a bucket named
`customer-photos`, **Private** → **Connect → Storage** for the address and the two keys. They go into the branch's env file and into
the matching Vercel project as `PHOTOS_ENDPOINT`, `PHOTOS_KEY_ID` and `PHOTOS_SECRET`, then redeploy.

## How the rules are enforced

- **Ledger, not totals.** Tank levels are the view `tank_levels` (SUM of `stock_movements`); balances are `order_balances`
  (total − non-voided payments). No stored volumes or paid amounts.
- **In the database, not the UI.** RLS on every table; column-level grants so a client cannot write `status`, prices, or
  authorship; state changes only through `SECURITY DEFINER` RPCs that check the role (`confirm_order`, `cancel_order`,
  `void_payment`, `complete_batch`, …). Integrity triggers apply to every write path: a tank can never go below 0 or
  above capacity, a payment must match the order currency and can never exceed the balance, prices are copied from the
  product, and orders/payments/movements can never be deleted (cancel, void or reverse instead). Every business table writes
  to `audit_log`. Objects added by later migrations get no client grants by default.
- **Owner-only cost data and pay.** `product_costs` and the three `pay_*` tables are readable by the owner only; the
  manager's audit log leaves them out. A new owner-only table must be added to the `audit_log_select` policy too.
- **The owner's own customers.** Managers don't see the customers she looks after herself, nor their orders, lines, payments,
  whose sale they were, or the history (`audit_log`) of customers and orders, unless she shares one with them. The policy on
  `orders` asks the policy on `customers`, so the rule stands in one place; functions that skip the policies are stopped by a
  trigger (`orders_manager_rule`, `payments_manager_rule`). `app_settings.managers_see_owner_customers` (her Customers page)
  opens all of it again.
- **Discounts: owner and manager only.** The trigger `orders_discount_rule` refuses a discount from anyone else (the
  order screen hides the box from sales as well).
- **Every write is validated on the server** with Zod in Server Actions (`requireRole` → Zod → Data API → revalidate).
- **Money**: ៛ without decimals, $ with 2; KHR and USD are never added together (every total is per currency).

## Decisions made where the plan was silent (please review)

1. **`current_role()` is named `current_user_role()`.** `CURRENT_ROLE` is a reserved word in Postgres.
2. **One price per product, sold in both currencies.** A product keeps one price in its own currency (fuels in riel,
   lubricants in dollars). The owner or manager records riel per dollar on the Products page (`exchange_rates`, rows
   only added, never edited); each order stores the rate in force when it was created (`orders.khr_per_usd`), and the
   database converts when it copies the price onto the order line (to riel: whole riel; to dollars: 6 decimals per
   litre or unit). Without any rate, only products priced in the order's currency can be sold.
3. **Packaged stock** lives in untanked IN/OUT movements per facility (the schema has no "bin" or sign column).
   Count corrections for packaged goods are recorded as IN or OUT with a reason; ADJUSTMENT/TRANSFER are tank-only.
4. **Staff ops read all stock movements** (they still write only for their facility), otherwise tank levels would be wrong
   for tanks that received transfers from another site.
5. **Facility capacity** is the sum of its tanks (the schema has no facility capacity column).
6. **A login without a profile sees nothing.** Self sign-ups (while sign-up is on) appear on the Users page as "No
   access" until the owner gives them a role. Turn sign-up off on `production`.
7. Three extra write RPCs (`record_movement`, `record_payment`, `create_batch`) so the app never has to send
   trigger-filled columns. They run as the caller (RLS and triggers still apply).
8. Next.js **Cache Components are off**: every screen is per-user and dynamic.
9. Khmer translations are mine. Please have a native speaker review `src/messages/km.json`.
10. **The demo history is written over the database owner connection**, not as the users through the Data API: the
    grants and triggers rightly refuse back-dated authors and dates from users.
11. **Tanks behind the scenes** (while `FEATURES.tanks` is off): the order and movement forms send a product and a
    facility, and the server picks the tank (`src/lib/tanks.ts`): only active tanks dedicated to that product, the
    fullest for stock going out and the emptiest for stock coming in. A "General" tank (no product) is never picked.
    A litre product with no tank at the chosen facility can't be picked on the order screen. The database is
    unchanged (lines and movements still name a tank), so switching tanks back on needs no data migration.
12. **Orders without stock** (PLAN2 Phase 7b, decided by Zeph 20 Dec 2026): one settings row, `public.app_settings`
    (everyone internal reads it, only the owner changes it, audited). While `track_stock` is off, `confirm_order()`
    writes no stock movements and a litre line needs no tank (a tank, when given, is still checked). An order sent
    without a facility gets `order_facility_id()`: a staff member's own facility, else `default_facility_id`, else the
    first active facility by code; RLS still keeps sales to their own facility. A database that already held stock
    movements kept tracking on when the migration ran; a new one starts with it off. Orders confirmed while tracking
    was off have no movements, so turning it on later starts from a stock count.

13. **Boxes, samples, typed prices, sales areas** (PLAN2 Phase 7c, defaults from PLAN2 §9 where the owner hasn't
    decided): an order line has `pack_size` (1, or one of the product's `product_boxes`), `is_sample` and
    `price_override`, a typed price: the owner's own on any product, a manager's only on a `price_varies` one, sales
    staff's never. It belongs to the box size it was typed for. `unit_price` is still never sent by a client: the
    trigger works it out per pack (box price, or the bottles at the bottle price, converted at the order's rate; the
    typed price; 0 for a sample). `order_balances.units` counts pieces sold (samples apart); `boxes` and `samples`
    are separate columns.
    **Prices by quantity** (PLAN2 Phase 8b, part A): `product_box_tiers` holds the lower prices of a box size ("from 21
    boxes: $96 each"). The highest step reached counts for every box of the line, so 51 boxes can cost less than 50:
    that is how the owner's list works (her real prices stay out of this public repo and off the test site). An order has one line per product and box size (free samples and typed prices apart), so
    the step always sees all the boxes; the order screen adds equal lines together, the trigger refuses a second one and
    re-prices a draft line when its quantity changes. `products.boxes_only`: no single pieces except as free samples,
    and a box without a price is refused, never sold at 0. Paying later costs the same (Zeph, 28 Dec 2026).

    **Whose customer is it** (PLAN2 Phase 8b, part B; until then every salesperson saw every customer and order):
    `customers.salesperson_id` is whose customer it is (a new one belongs to whoever adds it), `customer_shares` who else
    looks after it, `customers.for_everyone` the walk-in. RLS shows sales staff only those customers and their orders,
    lines and payments; of the walk-in orders only the ones they made; when a customer moves, its orders move with it.
    `confirm_order()`, `cancel_order()` and `mark_order_delivered()` ask the same question. A salesperson shares their
    own customers with other sales staff (`save_customer_shares()`); only an owner or manager takes someone off, gives a
    customer to someone else, or adds an owner or manager; about her own customers only the owner decides. Typing a phone number that is a colleague's customer shows that
    colleague's name, nothing more (`customer_phone_owner()`). `order_salespeople` is written once, when an order is
    confirmed: everyone who looked after the customer at that moment (walk-in: whoever made the order), and what they were
    then (salesperson, manager, owner). Sales pay is worked out from it.

    **The owner's own price** (PLAN2 Phase 8d): what she typed for a customer last time is filled in on the next order, per
    product and box size. Nothing extra is stored: `ownPrices()` (`lib/actions/sales.ts`) reads her earlier orders, and an
    order at the list price since then ends it. "Price changes often" products are never filled in, only shown.
    **Phone first** (PLAN2 Phase 8d): a customer needs a phone number or a name. Without a name the database fills in the
    number and keeps it in step (`customers_contact_rule()`), so `name = phone` means "no name" (`isNameless()`).
14. **Order numbers without gaps** (PLAN2 Phase 8, Zeph 23 Dec 2026). The order code is also the invoice number. It
    comes from a counter row (`public.doc_counters`, no client access) that `orders_before_insert()` moves inside the
    order's own transaction, so an order that fails to save gives its number back: numbers run 1, 2, 3 with no gaps.
    Drafts get their number when saved; cancelled orders keep theirs. The counter runs on across years
    (ORD-2027-00118 can follow ORD-2026-00117), as the old sequence did; `order_code_seq` is unused since then.

15. **Sales pay** (PLAN2 Phases 8c and 8d, owner only). Pay = boxes × dollars per box + a percentage of the sales;
    `sales_pay()` works a month out from the orders each time, nothing is stored until it is marked as paid
    (`pay_statements`, voided with a reason, never changed). What counts: orders confirmed in that Cambodian month, paid by
    the customer or not; no cancelled orders, drafts or free samples. **One box is 24 bottles, and
    every bottle counts:** smaller boxes and single bottles add up over the month, own and shared together, and a part of
    a box pays that part of the rate, so nothing is left over at the end. A rate may have a step ("for the first 100 boxes $3, then $2"): only the boxes above the limit
    get the other rate, unlike the price list, where a step counts for every box. A product without a box of 24 counts
    only when the owner says how many pieces make one box (`products.pay_box_pieces`, 0 = never), and the page lists what
    was left out. Everyone on a shared order gets an equal part; an owner's or manager's part is paid to nobody. Rates
    (`pay_rates`, rows only added) start from a month: everyone's usual one, or one person's own, where an empty number (or
    step) means the usual one. Riel and dollar sales stay apart: boxes are paid in dollars, a percentage in the currency
    of the sale. **No real rate is in this public repo:** until the owner types hers, a box pays 0.

## Switches

| Switch | Where | Now | What it does |
| --- | --- | --- | --- |
| `FEATURES.tanks` | `src/lib/features.ts` | off | Tanks pages and tank choices on forms |
| `FEATURES.production` | `src/lib/features.ts` | off | Production page and the dashboard's production section |
| `FEATURES.stock` | `src/lib/features.ts` | off | Stock on screen: Movements and Facilities pages, the ops "Record movement" page, stock figures, the facility on orders and invoices, the stock dashboard |
| `track_stock` | `public.app_settings` (database) | off | Whether confirming an order takes the stock out and can be refused for stock |
| `managers_see_owner_customers` | `public.app_settings` (database); the owner switches it on her Customers page | off | Whether managers see the customers the owner looks after herself, with their orders and payments |
| `default_facility_id` | `public.app_settings` (database) | development: PP-REF | Where owner and manager orders go when no facility is given (empty: first active facility) |

**To track stock again** (after the owner counts her stock): record the counts as IN movements, then set
`FEATURES.stock` to true (and `FEATURES.tanks` while setting up tanks for anything sold by the litre), and as the owner
run `update public.app_settings set track_stock = true`. Run the click-through with `STOCK=1` afterwards.

## Going live (PLAN2 Phase 8)

1. **Neon `production` branch:** Neon Auth on (e-mail + password), Data API on with **Use Neon Auth** ticked and
   **Grant public schema access** unticked, exactly like `development`.
2. **Its settings go in `.env.prod.local`** (git-ignored; never commit it). Not `.env.production.local`: Next.js loads
   that name by itself on every `next build` / `next start`, ahead of `.env.local`, so local builds and tests would
   talk to the real database. Next.js never loads `.env.prod.local`. Never put `ALLOW_SEED` in it.
3. **Schema only:** `node --env-file=.env.prod.local scripts/migrate.mjs`. Never `db:seed`, `seed` or `seed:amo-demo`
   there (they read `.env.local` anyway, and need `ALLOW_SEED=1`).
4. **First owner + facility:** fill in `OWNER_EMAIL`, `OWNER_NAME`, `OWNER_PASSWORD` in `.env.prod.local`, run
   `node --env-file=.env.prod.local scripts/setup-production.mjs`, then delete the `OWNER_PASSWORD` line. It creates
   the one facility the app still needs behind the scenes (`HQ`, "AMO Head Office", also the default for owner and
   manager orders), a "Walk-in customer" (pinned first on the order screen), the owner's login, profile and Neon
   Auth admin role.
5. **Public sign-up off** on the `production` branch, then check that the owner's Users page still creates logins.
6. **Vercel Production** variables switched to the `production` branch, with a new cookie secret
   (`Context/tools/deploy/copy-env.mjs vercel production`); Preview stays on `development`. The live address goes
   under the `production` branch's **Settings → Better Auth → Domains**.
7. The owner sets the exchange rate first, then adds products, customers and staff logins in the app.

Also: a different `NEON_AUTH_COOKIE_SECRET` per environment, secrets only in the host's dashboard and the env files; a
scheduled backup; Vercel Pro and Neon Launch (Hobby is non-commercial only; who pays is still open). The demo logins
are listed on the login page in development only (or when `NEXT_PUBLIC_SHOW_DEMO_LOGINS=true`; don't set that on a
site anyone can reach).
