# KME Procurement

**Live demo:** https://masukundani-png.github.io/KME-Procurement/ (sample data in your browser)  
**Portfolio:** https://masukundani-png.github.io/

Suppliers, requisitions with approval, purchase orders and goods receipts. Part of the KME business suite: it shares sign-in with the other KME apps and shares its data with them.

## What it does

- **Suppliers**: contact, category, payment terms, active or inactive.
- **Requisitions**: anyone can request goods. A Manager can approve up to R10,000; larger amounts need the Owner. Nobody can approve their own requisition. Rejections need a reason.
- **Purchase orders**: raised from an approved requisition. Due date follows the supplier's payment terms. Goods can be received in parts, never above the ordered quantity. An order can be cancelled only before anything is received, and paid only after everything is received.
- **Goods receipts**: a requisition can name a KME Inventory item (SKU). Receiving the goods adds that stock in KME Inventory.

## How it connects

KME apps are served from the same origin, so they share browser storage. Sign in once and you are signed in everywhere. This app publishes `procurement` (orders, receipts, pending approvals) through `src/lib/kmeSuite.ts`, which is an identical copy in every KME repo. It reads the `inventory` feed to offer SKUs. KME BI reads orders to show what is payable.

This is demo infrastructure: data stays in the browser. Replace the function bodies in `kmeSuite.ts` and `src/store.ts` with Supabase calls to go live. Demo accounts: `owner@kme.app` or `manager@kme.app`, password `demo1234`.

## Develop

```bash
npm install --legacy-peer-deps
npm run dev      # http://localhost:3000
npm test         # approval, ordering and receiving rules
npm run lint     # type check
npm run build
```

The business rules are pure functions in `src/procurement.ts` and are covered by `tests/procurement.test.ts`.

## Deploy

`.github/workflows/pages.yml` builds with `VITE_BASE=/KME-Procurement/` and publishes to GitHub Pages. In the repo settings choose Pages, then source GitHub Actions. Pages on a private repository needs a plan that supports it.

## Live mode with Supabase (real accounts and server storage)

With no keys this app runs as a demo: data and sign-in live in the browser. With a Supabase project it uses real accounts and keeps data on the server, so everyone sees the same records.

**Not yet tested against a real Supabase project.** The SQL (tables, row-level security, triggers) is tested locally against Postgres in `supabase/tests/policies.check.mjs`; the browser code is unit-tested with a fake client. Try it with test data first.

1. Create a project at supabase.com. In Authentication, turn on email sign-in and set the Site URL to `https://masukundani-png.github.io`.
2. In the SQL editor run, in order: `supabase/migrations/0001_profiles.sql`, then `supabase/migrations/0002_procurement.sql`. Both are safe to run again. Use the same Supabase project as KME Support and KME Documents so one account works in all three.
3. In Authentication, add the users. Everyone starts as **Manager**. Make the first Owner in the SQL editor:
   `update public.profiles set role = 'Owner' where email = 'you@example.com';`
   After that only an Owner can change roles.
4. In this repository open Settings, Secrets and variables, Actions, Variables, and add `VITE_SUPABASE_URL` (Project URL) and `VITE_SUPABASE_ANON_KEY` (the anon / publishable key). Re-run the Pages workflow.
5. The anon key is meant to be public: what each person can do is decided by row-level security in the database. Never put the service_role key in this app or in GitHub variables.

What the database enforces whatever the browser sends: suppliers, requisitions, orders and receipts are readable only by signed-in staff; requisition totals and the requester are set by the server; nobody can decide their own requisition; a Manager can approve up to R10,000 and larger amounts need the Owner; a purchase order can only come from an approved requisition and copies its details from there; receipts update the order and cannot exceed what was ordered; an order is paid only after everything is received; receipts cannot be edited and nothing can be deleted.

Receipts still reach KME Inventory and KME BI through the demo data bus in this browser, so they only arrive on the machine where the receipt was recorded until Inventory and BI move to Supabase too.
