# KME Procurement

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
