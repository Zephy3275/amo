# OILY Operations System

Bulk fuel (≈90%, sold by the litre from tanks) and packaged lubricants (≈10%, per unit) for OILY, Cambodia.
One Next.js app with three portals: **Admin** `/admin` (owner, manager), **Staff** `/staff` (sales, plant/warehouse),
**Customer** `/portal` (placeholder until Phase 4). English + Khmer, KHR + USD.

Built from [`../PLAN.md`](../PLAN.md). Prototype screenshots: [`docs/reference/`](docs/reference/).

---

## Run it

The app needs a Supabase project. Local Supabase (`npx supabase start`) needs Docker; without Docker, use a free
hosted project (this is also what Vercel needs).

1. **Create a project** at [supabase.com](https://supabase.com), region **Southeast Asia (Singapore)**. Keep the database password.
2. **Fill in `.env.local`** (copy `.env.example`):
   - `NEXT_PUBLIC_SUPABASE_URL`: Project Settings → Data API → Project URL
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Project Settings → API Keys → Publishable key
   - `SUPABASE_SECRET_KEY`: Project Settings → API Keys → Secret key (server only)
   - `SUPABASE_DB_URL`: Connect → Session pooler URI (put your database password in it)
3. **Create the schema + catalogue**: `npm run db:push -- --dry-run`, check the list, then `npm run db:push`
   (the Supabase CLI asks you to confirm before it changes the hosted database).
4. **Create the test users + 30 days of demo activity**: `npm run seed`
5. **Start**: `npm run dev` → <http://localhost:3000>
6. **Check the security rules**: `npm run test:rls` (every role tries reads/writes it must not be allowed to do).

Without `.env.local` the app still starts and the login page shows these steps.

With Docker instead: `npx supabase start`, put the values from `npx supabase status` in `.env.local`,
`npx supabase db reset` (applies migrations + `seed.sql`), then `npm run seed`.

### Test users (password `Oily-demo-2026`)

| E-mail | Role | Lands on |
| --- | --- | --- |
| owner@oily.test | Owner (sees cost, margin, users) | `/admin` |
| manager@oily.test | Manager | `/admin` |
| sales@oily.test | Sales staff, Phnom Penh Refinery | `/staff` |
| ops@oily.test | Plant / warehouse, Phnom Penh Refinery | `/staff` |

The seed reproduces the prototype: 8 tanks holding **446,000 L** of 640,000 L, 98,800 L produced, 10 orders
(paid in full, one partial, one overdue by 12 days, one unpaid, one draft).

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js (run `build` again after changing `NEXT_PUBLIC_*` values) |
| `npm run typecheck` / `lint` | Route types + TypeScript / ESLint |
| `npm run db:push` | `supabase db push --remote=$SUPABASE_DB_URL --include-seed` (pass `-- --dry-run` first) |
| `npm run seed` | Test users via the Admin API + demo activity (safe to re-run) |
| `npm run test:rls` | Forbidden reads/writes for anon, sales, ops, manager, owner |

---

## What is built

| Phase | Status |
| --- | --- |
| **0 Foundations** | Schema, RLS, triggers, RPCs, seed, types; login with role redirect; `requireRole()` on `/admin` and `/staff`; sidebar like the prototype |
| **1 Admin core** | Products (owner-only cost section), facilities, tanks (live levels, utilization, LOW badge), customers, movements (IN/OUT/TRANSFER/ADJUSTMENT), production batches (create, start, complete, cancel) |
| **2 Sales & payments** | New order (bulk: product + tank + litres; packaged: units), confirm (stock out), payments (default full balance, partial allowed, void with reason), payments page with KPIs + chips, receivables, printable invoice/receipt, dashboard, CSV export (orders, payments, movements), owner-only gross profit |
| **3 Staff portal** | Staff home (my facility's tanks, today's orders), new order, record payment, tanks, record movement; English/Khmer switch; error boundaries + request error logging; `test:rls` script |
| 4 Later | Not built (customer portal is a placeholder), as the plan says |

Not done here (need your accounts): GitHub repo + push, Vercel project, Supabase Pro/backups, production env vars.

## How the rules are enforced

- **Ledger, not totals.** Tank levels are the view `tank_levels` (SUM of `stock_movements`); balances are `order_balances`
  (total − non-voided payments). No stored volumes or paid amounts.
- **In the database, not the UI.** RLS on every table; column-level grants so a client cannot write `status`, prices, or
  authorship; state changes only through `SECURITY DEFINER` RPCs that check the role (`confirm_order`, `cancel_order`,
  `void_payment`, `complete_batch`, …). Integrity triggers apply to every write path: a tank can never go below 0 or
  above capacity, a payment must match the order currency and can never exceed the balance, prices are copied from the
  product, and orders/payments/movements can never be deleted (cancel, void or reverse instead). Every business table writes
  to `audit_log`.
- **Owner-only cost data.** `product_costs` is readable by the owner only; the manager's audit log excludes cost changes.
- **Every write is validated on the server** with Zod in Server Actions (`requireRole` → Zod → Supabase → revalidate).
- **Money**: ៛ without decimals, $ with 2; KHR and USD are never added together (every total is per currency).

Where things are: `supabase/migrations/` (schema), `supabase/seed.sql` (catalogue), `scripts/` (seed, RLS test),
`src/lib/actions/` (Server Actions), `src/lib/validation/` (Zod), `src/app/admin`, `src/app/staff`, `src/messages/` (EN/KM).

## Decisions made where the plan was silent (please review)

1. **`current_role()` is named `current_user_role()`.** `CURRENT_ROLE` is a reserved word in Postgres.
2. **A product is sold in its own currency.** Fuels are priced in riel and lubricants in dollars, and an order holds one
   currency, so a KHR order can only contain KHR-priced products. Selling one product in both currencies needs a second
   price or an exchange-rate table (a schema change, so not done without asking).
3. **Packaged stock** lives in untanked IN/OUT movements per facility (the schema has no "bin" or sign column).
   Count corrections for packaged goods are recorded as IN or OUT with a reason; ADJUSTMENT/TRANSFER are tank-only.
4. **Staff ops read all stock movements** (they still write only for their facility), otherwise tank levels would be wrong
   for tanks that received transfers from another site.
5. **Facility capacity** is the sum of its tanks (the schema has no facility capacity column).
6. **Self sign-ups start inactive** and see nothing until the owner activates them on the Users page. Recommended anyway:
   Supabase → Authentication → disable "Allow new users to sign up".
7. Three extra write RPCs (`record_movement`, `record_payment`, `create_batch`) so regenerated types never force the app to
   send trigger-filled columns. They run as the caller (RLS and triggers still apply).
8. Next.js **Cache Components are off**: every screen is per-user and dynamic.
9. Khmer translations are mine. Please have a native speaker review `src/messages/km.json`.

## Before real use

- Disable public sign-ups; remove or change the passwords of the `@oily.test` users.
- The demo logins are listed on the login page in development only (or when `NEXT_PUBLIC_SHOW_DEMO_LOGINS=true`).
- Upgrade to Supabase Pro + Vercel Pro (backups, no pausing), split `oily-dev` / `oily-prod`, add the Vercel URLs to
  Supabase → Authentication → URL configuration.
- Regenerate types after any schema change:
  `npx supabase login` then `npx supabase gen types typescript --project-id <ref> > src/lib/database.types.ts`.
