# Backend Context — White-Label E-Commerce Platform

> Engineering reference for the backend. Read alongside [CONTEXT.md](./CONTEXT.md)
> (product spec) and [API.md](./API.md) (endpoint reference).

---

## Tech Stack

| Concern        | Choice                                             |
| -------------- | -------------------------------------------------- |
| Runtime        | Node.js (ESM, `"type": "module"`)                  |
| Language       | TypeScript (strict, `nodenext`, `verbatimModuleSyntax`) |
| HTTP framework | Fastify 5                                          |
| ORM            | Prisma 7 (driver adapter, **not** schema `url`)    |
| Database       | PostgreSQL (Supabase)                              |
| Validation     | Zod 4                                              |
| Dev runner     | `tsx watch`                                        |
| Logging        | Pino (built into Fastify)                          |

Cookie parsing via `@fastify/cookie` (web-client auth). Security headers via
`@fastify/helmet` (CSP off — the server returns JSON/media, never HTML;
cross-origin resource policy relaxed so `/uploads` images render on the
storefront origin). Abuse protection via `@fastify/rate-limit` — global
300/min per IP, with strict per-route overrides on the code-sending
endpoints (5 / 5 min), credential/code checks (10/min) and order placement
(10/min); 429s flow through the standard error envelope. Password sign-in
(customer and admin) also has a **per-account** cool-down
(`package/auth/core/loginThrottle.ts`, in process memory): 10 failed
passwords for one email inside 15 min → that email is refused with 429 for
15 min from any IP, so credential stuffing spread over many IPs is still
throttled. It counts unknown emails too, so the 429 reveals nothing.
`TRUST_PROXY` controls whether `X-Forwarded-*` is believed (`true` /
`false` / an address list — hop counts are refused, Fastify 5.12 dropped
them; set `false` when the API is exposed without a proxy, or clients could
spoof IPs past the limits).
Media uploads via
`@fastify/multipart` + the **`package/storage`** sub-system (S3 driver via
`@aws-sdk/client-s3`, local-disk driver for dev served by `@fastify/static`;
**production refuses the local driver** — object storage only).
Transactional email via the tiny **`package/mail`** (Resend REST, console
fallback without a key; `PUBLIC_WEB_URL` adds deep links; optional `attachments`) — used by the
order notifications (the "delivered" email carries the order receipt PDF). Browser **Web Push** via **`package/push`** (`web-push`
library, VAPID; console fallback without keys — see
`docs/PUSH_NOTIFICATIONS.md`). Online payments via **Cashfree PG v4**
(`modules/payments` — REST wrapper, no SDK; see
`docs/CASHFREE_PAYMENTS.md`). Planned (hooks already in place): Socket.IO
(real-time), Google/Apple token verification.

---

## Directory Layout

```
backend/
├── prisma/
│   ├── schema/                # Multi-file Prisma schema (one datasource, three Postgres schemas)
│   │   ├── core.prisma        #   the platform models — `public` schema
│   │   ├── affiliate.prisma   #   affiliate_* models — `affiliate` schema, no FK to core
│   │   ├── dropship.prisma    #   supplier models — `dropship` schema, no FK to core
│   │   └── policy.prisma      #   PolicyHub — `policyhub` schema, no FK to core, `project` on every row
│   └── check.sql              # Connectivity probe for `npm run db:check`
├── prisma.config.ts           # Prisma 7 config — migration datasource (DIRECT_URL)
├── src/
│   ├── server.ts              # Entrypoint: listen + graceful shutdown + Socket.IO slot
│   ├── app.ts                 # buildApp(): plugins, error handlers, routes (no port)
│   ├── routes.ts              # Central route registrar (public + /admin subtrees)
│   ├── config/
│   │   ├── env.ts             # Zod-validated, typed `env`
│   │   └── prisma.ts          # PrismaClient singleton (pg adapter, pooled URL; bank-number encryption extension)
│   ├── plugins/
│   │   └── prisma.ts          # Decorates app.prisma; connect/disconnect lifecycle
│   ├── middleware/
│   │   └── errorHandler.ts    # Central error + 404 handler
│   ├── package/               # Self-contained sub-systems (extraction-ready)
│   │   ├── storage/           # Provider-agnostic media storage — see "Media storage"
│   │   │   ├── index.ts       #   facade: storage driver, readUpload, storeUpload,
│   │   │   │                  #     derived images, imageDelivery, mediaRules,
│   │   │   │                  #     registerStoragePlugins
│   │   │   ├── images.ts      #   image rules (sharp): normalize uploads, render
│   │   │   │                  #     share images, store cards + sized copies,
│   │   │   │                  #     derived keys
│   │   │   ├── config.ts      #   own env parsing
│   │   │   ├── types.ts       #   StorageDriver port (put / get / remove / publicUrl)
│   │   │   └── drivers/       #   s3.ts (AWS) · local.ts (dev, served at /uploads)
│   │   ├── mail/              # Transactional email (Resend REST / console
│   │   │                      #   fallback) — order notifications use it
│   │   ├── push/              # Web Push (VAPID) — see "Push notifications"
│   │   │   ├── index.ts       #   facade: `push` sender + publicKey/configured
│   │   │   ├── config.ts      #   own env parsing (VAPID_*, PUSH_TTL_SECONDS)
│   │   │   ├── types.ts       #   PushSender port (send → sent/expired/failed)
│   │   │   └── drivers/       #   webPush.ts (real) · console.ts (no keys)
│   │   ├── events/            # Typed in-process event bus (on / emit) — orders +
│   │   │                      #   payments publish, packages subscribe at boot;
│   │   │                      #   hooks.ts: synchronous hooks inside core actions
│   │   ├── affiliate/         # Seller-run affiliate marketing — see "Affiliate
│   │   │   ├── index.ts       #   marketing" below. facade: registerAffiliate()
│   │   │   ├── types.ts       #   AffiliateHost — everything it needs from the platform
│   │   │   ├── hosts/         #   inProcess.ts — the ONLY file that imports core modules
│   │   │   ├── domain.ts      #   pure rules: rate resolution, amounts, tokens
│   │   │   ├── services/      #   program · invitations · partner · tracking · commissions
│   │   │   ├── routes/        #   seller · partner · public · admin (/api/v1/affiliate)
│   │   │   └── events.ts      #   order-event subscribers + hourly approve/prune job
│   │   ├── dropship/          # Sellers' own suppliers (always on) —
│   │   │                      #   same shape as affiliate; documented only in
│   │   │                      #   docs/dropshipping/ (architecture/context.md)
│   │   ├── policy/            # PolicyHub — versioned platform policies (PYO-001 …);
│   │   │                      #   rules · schema · service · controller · routes;
│   │   │                      #   documented in docs/policyhub/README.md
│   │   └── auth/              # The whole auth system — see "Authentication" below
│   │       ├── index.ts       #   PUBLIC facade — the ONLY entry the app imports
│   │       ├── guards.ts      #   requireAdmin / requireCustomer + request types
│   │       ├── core/          #   generic engine (tokens, sessions, cookies/CSRF,
│   │       │   └── config/    #     delivery, guards) + its OWN env + prisma shim
│   │       ├── providers/     #   pluggable ports + adapters (Resend email, Message
│   │       │                  #     Central SMS, bcrypt; console fallbacks) + registry
│   │       ├── verification/  #   generic code engine (OTP / email verify / reset)
│   │       ├── customer/      #   strategies (password, Google, phone OTP) + self-service
│   │       └── admin/         #   admin password credential provider + me
│   ├── modules/               # Feature modules (one folder each)
│   │   ├── health/
│   │   ├── category/          # schema · service · controller · routes
│   │   ├── stores/            # customer stores: stores.* · storeCatalog.* ·
│   │   │                      #   storeBank.* (payout accounts) ·
│   │   │                      #   publicStore.* (storefront) · catalogSlug.ts · shelfTree.ts
│   │   │                      #   storeAddress.schema.ts (canonical address) ·
│   │   │                      #   storeProfile.schema.ts (business identity) ·
│   │   │                      #   storeReadiness.ts (requirement registry) ·
│   │   │                      #   productOptions.ts (option-matrix logic, pure) ·
│   │   │                      #   deliveryRules.ts (pincode delivery rules:
│   │   │                      #   schema, store-default vs product-override
│   │   │                      #   precedence, match — used by orders + public)
│   │   ├── themeTemplates/    # curated storefront palettes: seller read
│   │   │                      #   (active only) + admin CRUD; colors only
│   │   ├── addresses/         # customer address book (schema · service ·
│   │   │                      #   controller · routes, requireCustomer)
│   │   ├── cart/              # durable cart for signed-in customers
│   │   │                      #   (requireCustomer): read / replace / merge
│   │   │                      #   / clear; the browser owns the cart, this
│   │   │                      #   module keeps it
│   │   ├── wishlist/          # saved products ("heart") for signed-in
│   │   │                      #   customers (requireCustomer): list / ids /
│   │   │                      #   save / un-save
│   │   ├── orders/            # storefront order placement (requireCustomer)
│   │   │                      #   + confirmation lookup (public) + history
│   │   │                      #   + seller order management (list/detail/
│   │   │                      #   status progression/cancel w/ stock restore)
│   │   │                      #   + parcels: shipments.service.ts (send /
│   │   │                      #   tracking / delivered / came back),
│   │   │                      #   shipments.shape.ts, couriers.ts (list +
│   │   │                      #   GET /public/couriers)
│   │   │                      #   + orders.notifications.ts (email alerts)
│   │   │                      #   (GET /orders) + seller dashboard
│   │   │                      #   (GET /stores/:id/dashboard)
│   │   ├── discovery/         # marketplace: global search + platform stats
│   │   │                      #   + browse.service.ts — the GLOBAL category
│   │   │                      #   landing pages (/c/{slug}), aggregated
│   │   │                      #   across stores via globalCategoryId
│   │   ├── seo/               # XML sitemaps + page shells (root-level
│   │   │                      #   GET /, /sell, /store/*, /c/* serving
│   │   │                      #   index.html with the page's head).
│   │   │                      #   Design: docs/SEO.md
│   │   ├── media/             # GET /public/images/share/… and /card/logo/…
│   │   │                      #   (og:image JPEGs) and
│   │   │                      #   /public/images/w/:width/… (srcset copies);
│   │   │                      #   rendering and storage live in package/storage
│   │   ├── notifications/     # feed + push subscriptions (one handler set,
│   │   │                      #   guard picks the principal) + notify()/
│   │   │                      #   notifyAdmins() dispatch + admin broadcast
│   │   ├── admin/             # PLATFORM CONSOLE (all behind requireAdmin):
│   │   │                      #   admin.schema.ts (every query/body) ·
│   │   │                      #   admin.controller.ts (thin, audits writes) ·
│   │   │                      #   adminDashboard/Stores/Customers/Orders/
│   │   │                      #   Products/Accounts.service.ts · adminAudit.ts
│   │   ├── support/           # support tickets — THREE flows, one table:
│   │   │                      #   support.shared.ts (selects/shapes/urls) ·
│   │   │                      #   support.service.ts (→ UnieMax + /admin) ·
│   │   │                      #   supportStore.service.ts (shopper ↔ seller)
│   │   ├── payments/          # Cashfree gateway: cashfree.client.ts (PG v4
│   │   │                      #   REST wrapper) + session create/retry +
│   │   │                      #   HMAC-verified webhook + reconcile fallback
│   │   │                      #   + session termination on seller cancel
│   │   │                      #   + payments.jobs.ts (10-min stranded-payment
│   │   │                      #   sweep, settle-only; closes orders still
│   │   │                      #   AWAITING_PAYMENT after 60 min; retries
│   │   │                      #   pending refunds)
│   │   │                      #   + refunds.service.ts / refunds.rules.ts
│   │   │                      #   (refunds through PaymentHub)
│   │   │                      #   (see docs/CASHFREE_PAYMENTS.md)
│   │   ├── leads/             # seller leads (Orders → Leads): unpaid
│   │   │                      #   checkouts + anonymous cart leads ·
│   │   │                      #   leads.rules.ts (pure, unit-tested);
│   │   │                      #   route on stores.routes (GET /:id/leads)
│   │   ├── finance/           # seller finance (docs/seller-finance/): fee
│   │   │                      #   rules, order fee snapshots, seller ledger ·
│   │   │                      #   finance.rules.ts (pure, unit-tested) ·
│   │   │                      #   ledger.service.ts (the one posting path) ·
│   │   │                      #   finance.jobs.ts (DELIVERED event + sweep)
│   │   ├── payouts/           # seller payouts per order (admin only):
│   │   │                      #   payouts.rules.ts (pure: moves, eligibility,
│   │   │                      #   paise maths — unit-tested) · service
│   │   │                      #   (manual record, PaymentHub trigger, hub
│   │   │                      #   answers + payout.* webhooks)
│   │   ├── whatsapp/          # WhatsApp Cloud API: signed webhook in, template/
│   │   │                      #   text/media sends, queued campaigns, audiences,
│   │   │                      #   automations, inbox · client (Graph API) ·
│   │   │                      #   webhook/templates/fields.ts (pure, unit-tested)
│   │   └── (shipping, inventory, settings, dashboard — planned)
│   ├── scripts/
│   │   ├── createAdmin.ts     # Bootstrap an admin (npm run create-admin)
│   │   ├── seedThemeTemplates.ts # Starter appearance templates, colors
│   │   │                      #   lifted from real stores (npm run
│   │   │                      #   seed-theme-templates)
│   │   ├── seedCategories.ts  # Global category taxonomy, upserted by slug
│   │   │                      #   (npm run seed-categories)
│   │   ├── data/              # globalCategories.ts — the seeded taxonomy;
│   │   │                      # categoryPresets.ts — its option/spec suggestions
│   │   ├── generatePushKeys.ts# VAPID key pair (npm run push-keys)
│   │   ├── auditMedia.ts      # S3 objects vs DB media keys, per env + merged (npm run audit-media)
│   │   └── optimizeMedia.ts   # bring stored images up to the upload rules + render their derived images (npm run optimize-media)
│   ├── utils/                 # response, slug, httpError, zodHelpers, logger, password
│   └── generated/prisma/      # Prisma client (generated, git-ignored)
└── .env                       # runtime, DB, JWT, cookie, OTP config (see Environment below)
```

---

## Application Lifecycle

1. `server.ts` calls `buildApp()`.
2. `buildApp()` (in `app.ts`):
   - creates Fastify (`trustProxy: true`, Pino logger,
     `routerOptions.maxParamLength: 500` — the default 100 answered long
     product slugs with a 414, so their product page showed "not found"),
   - registers `@fastify/cors` with an explicit `methods` list (v10+ defaults to
     GET/HEAD/POST only, which silently blocked every PATCH/PUT/DELETE from a
     cross-origin frontend such as local dev on :5173 → :4000),
   - `registerPrisma(app)` → `prisma.$connect()` + `app.decorate("prisma", …)` + `onClose` disconnect,
   - sets the global error handler + not-found handler,
   - registers routes.
3. `server.ts` calls `app.listen()` and wires `SIGINT`/`SIGTERM` → `app.close()` (drains
   requests, disconnects Prisma).

**Socket.IO attaches later** at the marked slot in `server.ts` via `app.server` (the raw
HTTP server) — no separate port. `app.decorate("io", io)` will expose it to handlers.

---

## Module Pattern (how every feature is structured)

Each feature module is four files with a strict one-way dependency flow:

```
routes.ts  →  controller.ts  →  service.ts  →  prisma
   │              │                 │
 defines       parses request    DB logic + business rules
 endpoints     (zod), calls      (throws HttpError), returns
 (plugins)     service, wraps    plain data
               with ok()/list()
schema.ts  →  zod schemas + inferred TS types (shared by controller)
```

- **`*.schema.ts`** — Zod schemas for body/query/params + `z.infer` types.
- **`*.service.ts`** — all Prisma access and business rules. Imports the `prisma`
  singleton directly. Throws `HttpError` for expected failures. Returns plain objects.
- **`*.controller.ts`** — thin. Parses input with the zod schema (parse errors become
  422 via the error handler), calls the service, wraps the result in `ok()` / `list()`.
- **`*.routes.ts`** — exports `FastifyPluginAsync`(s). Public and admin surfaces are
  exported separately so auth can wrap admin routes.

To add a module: create the four files, then add one `register` line in `routes.ts`.
`modules/health/health.routes.ts` is the minimal template.

---

## Conventions

### Response envelope (`utils/response.ts`)
```jsonc
// success
{ "success": true, "data": { … } }
// list
{ "success": true, "data": [ … ], "meta": { "total", "page", "pageSize", "totalPages" } }
// error
{ "success": false, "statusCode": 409, "error": "Conflict", "message": "…", "issues"?: [ … ] }
```

### Errors (`utils/httpError.ts` + `middleware/errorHandler.ts`)
Throw `HttpError.notFound(msg)` / `.conflict()` / `.badRequest()` etc. from services.
The central handler maps:
| Thrown / caught                     | HTTP | Notes                                   |
| ----------------------------------- | ---- | --------------------------------------- |
| `ZodError`                          | 422  | includes field-level `issues[]`         |
| `HttpError`                         | its code | reason-phrase `error` label         |
| Prisma `P2002` (unique)             | 409  | e.g. duplicate SKU/slug                 |
| Prisma `P2025` (not found)          | 404  |                                         |
| Prisma `P2003` (FK)                 | 400  | bad `categoryId` etc.                   |
| anything else                       | 500  | details hidden in production            |

### Validation
Request data is parsed with Zod **inside controllers** (`schema.parse(request.body)`).
No unvalidated input reaches services. `utils/zodHelpers.ts` holds shared pieces:
`boolQuery` (safe `"true"/"false"` coercion), `paginationQuery`, `idParamSchema`,
`slugParamSchema`.

### Slugs
`utils/slug.ts` `slugify()` + a per-module `uniqueSlug()` that appends `-2`, `-3`… on
collision. Slugs are generated on create and kept stable across renames.

### Public vs Admin
Routes split into `/api/v1/...` (public/customer) and `/api/v1/admin/...`. Public
list/detail queries force `status = ACTIVE` / `isActive = true`; admin sees everything.

### One plugin, two mounts — the `StoreActor` pattern

Platform support has to be able to fix a seller's shop on request. The obvious
build — a parallel set of admin catalog endpoints — was rejected: it would
duplicate every rule (variant cartesian products, category-before-product
ordering, media caps) and then drift from the seller's copy, and the admin
duplicate is the one nobody exercises daily.

Instead the **ownership check** learned about a second caller, and the route
plugin is registered twice:

```
owner → /api/v1/stores               guarded by requireCustomer inside the plugin
admin → /api/v1/admin/manage/stores  already inside the requireAdmin subtree
```

- `modules/stores/storeActor.ts` defines
  `StoreActor = { kind: "owner"; customerId } | { kind: "admin"; adminId }`,
  `storeScope(actor)` (the Prisma `where` fragment — `{ ownerId }` for an
  owner, `{}` for an admin) and `storeActor(request)`, which reads whichever
  of `request.customer` / `request.admin` the guard authenticated.
- Every store service takes a `StoreActor` as its first argument and resolves
  through the single chokepoint `getMyStore(actor, storeRef)` /
  `assertOwnedStore`. `listMyStores` and `createStore` stay owner-only.
- The admin mount is **SUPER_ADMIN only** (`requireSuperAdmin`, layered on top
  of the subtree's `requireAdmin`). Most of the console is open to any staff
  account; editing a shop in its owner's name is not. `requireSuperAdmin` runs
  `requireAdmin` itself when the request has not been authenticated yet, so it
  cannot be defeated by hook ordering. Note the role rides in the access
  token and is not re-read per request — which is why
  `adminAccounts.service.ts` revokes sessions on a **role change** as well as
  on deactivation, so a demotion takes effect at once rather than after the
  15-minute token TTL.
- `storeRoutes` takes `{ mode: "owner" | "admin" }`, which decides both the
  guard and **which routes exist at all**. The admin mount omits store
  list/create, the payout bank accounts, the business-profile write and the
  support inboxes; requests to them 404 because the route was never
  registered. The line drawn: an admin may change what a shop sells and how it
  looks, never who it legally is, where its money goes, or what it says in the
  seller's name.
- Defence in depth on the money: `storeBank.service.ts#assertOwner` throws
  `403` for an admin actor, so mounting those routes by accident later fails
  closed instead of silently granting the capability.
- The admin mount carries an `onResponse` hook that writes an `AdminAuditLog`
  row (`action: "store.manage"`) for every successful non-`GET` — a hook, not
  per-handler calls, so a route added later is covered without anyone
  remembering.

`modules/themeTemplates` uses the same `{ mode }` shape for the seller
palette list, because the Appearance screen reads it under both mounts.

Adding an endpoint to the seller surface therefore gives admins the same
capability automatically. That is the intent — if a new route must **not** be
admin-reachable, guard it with `if (mode !== "admin")` in `stores.routes.ts`
and say why, as the three exclusions above do.

### Media storage — the `package/storage` sub-system

All file storage goes through one self-contained package (`src/package/storage`)
whose boundary is the `StorageDriver` port (`put` / `get` / `remove` / `publicUrl`).
The app deals only in **logical buckets** (`"logo"` for store logos —
bucket A — and `"media"` for product images/videos — bucket B) plus **object
keys**; the database stores keys, **never URLs** (e.g.
`products/{storeId}/{productId}/{uuid}.webp`). Public URLs are assembled from
configuration at read time (optional CDN base URL per bucket, else the
standard S3 URL), so buckets, AWS accounts, CloudFront, or a different
provider entirely (R2/MinIO/Azure/GCS = one new driver) can change without
touching a row. Two drivers exist: **s3** (AWS SDK v3; explicit keys or the
default credential chain) and **local** (dev default — writes under
`backend/uploads/`, served at `/uploads/*` by `@fastify/static`, proxied by
Vite in dev). Uploads arrive as multipart (`readUpload`, which also returns
the plain text fields sent alongside the file so an endpoint can take a file
and its metadata in one request — `POST /stores` takes name + logo that way),
validated against env-configured size/type rules (`mediaRules`) — the type by the file's
magic bytes (`sniffContentType`), not the client's mimetype — that are also served to clients
via `GET /api/v1/public/media-config`, so UI hints can't drift from what the
server enforces. Keys are never reused (a replace mints a new key), which
makes objects immutable and infinitely cacheable. The package parses its own
env (`config.ts`) — see Environment below.

**Images are stored by the server's rules, not the client's**
(`images.ts`, `sharp`). `readUpload` runs every image — product photos,
banners, logos — through `normalizeImage`: EXIF orientation applied, longest
edge capped (1920 for "image", 1024 for "logo" — never below what the
browser editor produces), metadata (incl. phone GPS) stripped, WebP. An image
that already meets the rules (WebP/AVIF, upright, within the cap — what the
editor sends) is stored untouched, so nothing is compressed twice; animated
images and videos are never re-encoded; an undecodable file is a 400. Before
this, anything that skipped the editor went in as sent (a 2.2 MB PNG product
photo). `npm run optimize-media` applies the same function to images stored
earlier (new key + compare-and-swap on the row; the old object is kept for
order snapshots and caches).

**Derived images** are copies made from an original, all declared in one
registry (`DERIVATIVES` in `images.ts`; a new preset is one entry):

- **share** — a preview-safe JPEG (≤ 1200 px, white behind transparency,
  under ~300 KB), used as `og:image` because WhatsApp drops preview images
  it cannot fetch quickly. Why and where: [`SEO.md`](./SEO.md).
- **card** — a logo, margin trimmed, centred on a 1200×630 JPEG filled with
  the logo's own flat edge colour (else white): the store pages' `og:image`,
  wide so WhatsApp shows the large preview, not the square-logo thumbnail.
- **w320 / w640 / w960 / w1280** — the image at that width as WebP, the
  `srcset` candidates the storefront's `MediaImg` offers, so a phone grid
  downloads a 320 px copy instead of the 1920 px original. The widths are a
  fixed list: an open-ended size would let anyone fill the bucket.

Each lives beside its original at `derived/<name>/<key minus extension>.<ext>`
(no DB column — originals are immutable, so are their copies) and is made by
one function, `getDerivedImage`: read the stored copy, else render it from
the original and store it (concurrent requests share one render). So every
copy exists for every image, including ones stored before that copy did.
Which preview a bucket's images get is decided once (`PREVIEW_BY_BUCKET`:
`media` → share, `logo` → card); `derivativesFor(bucket)` is that preview plus
the sized copies, and `shareImagePath(bucket, key)` builds its URL — so no
caller picks a preview kind itself. Served by `modules/media`
(`/public/images/share/…`, `/public/images/card/logo/…`,
`/public/images/w/…`). `audit-media` judges a `derived/` object by its
source image.

**Every upload is written with `storeUpload`**, never `storage.put` directly:
it stores the file and, for an image, renders its bucket's derived images
(`derivativesFor`) in the background (never failing the upload). That one funnel is why no upload path
can forget them. `imageDelivery()` publishes the widths, the per-bucket URL
roots and the accepted key pattern in `/public/media-config`, so the
frontend builds `srcset` from the server's own rules.

### Push notifications — `package/push` + `modules/notifications`

> Full reference: [`PUSH_NOTIFICATIONS.md`](./PUSH_NOTIFICATIONS.md).

Two layers, deliberately split the same way storage and mail are:

- **`package/push`** is domain-free. Its boundary is the `PushSender` port
  (`send(target, payload) → sent | expired | failed`), it parses its own env
  (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` /
  `PUSH_TTL_SECONDS`), and it knows an endpoint and a payload — never a
  customer, an order or the database. Real delivery uses the `web-push`
  library (RFC 8291 encryption + RFC 8292 VAPID); **without both keys a
  console driver logs instead**, so development works end to end and nothing
  is silently dropped. Swapping in FCM/APNs later is one new driver.
- **`modules/notifications`** owns the domain: it stores subscriptions, writes
  the feed, and decides who gets what.

**The feed is the source of truth, push is best effort.** `notify()` writes a
`Notification` row first, then fans out to that principal's live
subscriptions; it is fire-and-forget and never throws, so a push-service
outage cannot fail (or slow) an order. `notifyAdmins()` is the same for every
active admin.

Subscriptions are keyed on the browser's `endpoint`, which makes
re-subscribing idempotent; an endpoint returning under a **different
principal** (shared computer) is reassigned rather than left pushing one
person's orders to another person's screen. A `404`/`410` from the push
service retires the row (`disabledAt`) instead of deleting it, and five
consecutive transient failures do the same — a returning endpoint clears both.

Order events fire from `modules/orders/orders.notifications.ts`, **the same
function that sends the email**, so a channel can't be added to one and
forgotten on the other. WhatsApp is the third channel there (sent in addition
to email, never instead) — see "Order messages" under the WhatsApp module.

### The platform admin console — `modules/admin`

Mounted inside the `requireAdmin` subtree in `routes.ts`, so no route in the
module repeats the guard. Deliberate scope decisions:

- **Read-heavy.** The seller owns fulfilment (they hold the stock and the
  customer relationship), so the console reports on orders rather than driving
  them. The module's own writes are moderation levers and admin-account
  management. The one place an admin edits a seller's data directly is the
  separate store-management mount (`/api/v1/admin/manage/stores`, see
  [One plugin, two mounts](#one-plugin-two-mounts--the-storeactor-pattern)) —
  which is not a set of admin endpoints at all, but the seller's own,
  re-mounted.
- **Expected delivery** (`setExpectedDelivery` in `adminOrders.service.ts`)
  is the one fulfilment detail the console sets: a parcel's expected day and
  its "Show to customer" tick — information for the customer, not a seller
  step. Only while the parcel is on the way, never before the day it left.
- **Re-sending order messages** (`adminOrderMessages.service.ts`) does not
  change the order: it sends an order's
  email or WhatsApp message again, with the automatic send's own text and
  recipient (never typed by the admin), only for a stage the order has reached
  (its timestamp is set), and writes `order.message.send` to the audit trail.
- **Store suspension** (`Store.suspendedAt`) is a separate axis from the
  owner's `isPublished`. Suspension outranks it in every public query
  (`PUBLIC_STORE_VISIBILITY` in `publicStore.service.ts`, reused by
  `modules/discovery` and by order placement) and hides the store even from
  its owner's draft preview — but leaves management access intact so they can
  fix the cause. Lifting it restores exactly what the owner had chosen.
- **Customer blocking** (`Customer.blockedAt`) sets the flag *and* revokes
  every session. The sign-in check lives in `customer.shared.ts#authResult()`
  — the single function every strategy funnels through to build a
  `CustomerAuthResult` — so a new strategy cannot forget it.
- **Product moderation** flips the very same `isActive` flag the seller
  toggles: one visibility rule in the system, never two that can contradict.
- **Payout verification** is the `MANUAL` half of the `BankVerificationMethod`
  the schema already provisioned; `FAILED` requires a note, and `verifiedBy`
  records who decided, because money settles to that account.
- **Seller payouts** live in their own module, `modules/payouts` (routes
  registered next to the console's, same guard). They are the platform's own
  job, not a seller step, so unlike fulfilment the console drives them. Rules:
  only `ONLINE` + `PAID` + `DELIVERED` orders; the active payouts (`PENDING`,
  `PROCESSING`, `SUCCEEDED`) never add up to more than the order total —
  checked under `SELECT … FOR UPDATE` on the order row; a repeated
  `idempotencyKey` returns the existing payout; one in-flight gateway payout
  per order. Records are never deleted and their money facts never edited — a
  mistake is `CANCELLED` with a reason. Status moves live in
  `payouts.rules.ts`: MANUAL rows move by an admin, GATEWAY rows only by
  PaymentHub (its answer to `POST /v1/payouts`, then `payout.*` webhooks) and
  only forward. The payout base is the seller's earning from
  `modules/finance` (order total − platform fee), and every payout change
  posts its seller-ledger entries in the same transaction (`syncPayoutLedger`;
  lock order: order row, then the store's balance row). The code path that
  moves a payout to `SUCCEEDED` calls `notifySellerPayoutSent`
  (`payouts.notifications.ts`): email + WhatsApp `seller_payout_sent_v3`
  (`seller_advance_sent` for an advance), once,
  fire-and-forget (SMS not built). **Advance payouts** (docs/seller-finance
  §9): `payoutPlan` makes a MANUAL payout on an undelivered `ONLINE` + `PAID`
  order an advance when the store's `advancePayoutsAllowed` is on
  (`isAdvance`, decided under the order lock); its money sits in the ADVANCE
  balance until `postDeliveredOrder` (same transaction) or the
  `order.cancelled` event / sweep clears it. Gateway payouts stay off until `PAYMENTHUB_PAYOUTS_ENABLED` —
  the hub has no payout API yet, so the request body and webhook shape are
  UnieMax's expectation, to align when the hub ships it.
- **CSRF, second layer.** The whole `requireAdmin` subtree also carries
  `requireAdminCsrf`: a cookie-authenticated non-`GET` needs the
  `um_admin_csrf` cookie echoed in `X-CSRF-Token`, or `403`. `SameSite=Lax`
  already blocks cross-site state-changing requests, so this is defence in
  depth rather than a fix for a live hole — it exists so that a later
  cookie-policy change (or a `SameSite=None` some integration forces) cannot
  silently leave nothing in the way. Bearer-authenticated requests are exempt:
  a browser never attaches that header on its own. The customer surface gets
  the same check from `requireCustomer` itself (`csrf_token` cookie echoed in
  `X-CSRF-Token` on cookie-authenticated non-`GET`s), so every customer/seller
  route is covered without a per-plugin hook.
- **Every write appends an `AdminAuditLog` row** via `recordAudit(request, …)`
  — fire-and-forget, so an audit failure never fails the action it describes,
  and carrying a snapshot of the actor's email so the trail survives the admin
  being deleted.

`admin.schema.ts` keeps every request shape in one file (unlike the per-area
split in `modules/stores`) because admin input is almost entirely list
filters, which read better side by side.

### Store appearance templates — `modules/themeTemplates`

One table (`StoreThemeTemplate`), two surfaces. Sellers read
`GET /api/v1/theme-templates` (behind `requireCustomer`, **active rows only**)
and pick a palette in their store's Appearance section; the console owns full
CRUD at `/api/v1/admin/theme-templates`, auditing every write.

The design rule that makes the whole feature safe: **a template is colors, and
applying one is a copy.** There is no foreign key from `Store` to
`StoreThemeTemplate` — the store's own `theme` JSON holds its five colors plus
a `templateId` breadcrumb. So a template that is edited, disabled or deleted
changes no storefront, and a seller customising their colors (saved under
`theme.themeName`) never writes back to the template.

`storeThemeColorsSchema` in `modules/stores/stores.schema.ts` is the single
definition of those five colors — both the store column and the template column
parse with it, so the two shapes cannot drift apart.

### Store readiness — `modules/stores/storeReadiness.ts`

**One registry, every consumer.** "Is this store complete enough to go live?"
used to be answered independently in three places that drifted — the publish
endpoint (which checked nothing), the payments page (a hint that enforced
nothing) and the seller's guesswork. It is now declared once:

```ts
{ key: "payout.bankAccount", label: "Primary payout bank account", step: "payout",
  gates: ["ONLINE_PAYMENT"], isMet: (ctx) => ctx.hasPrimaryBankAccount }
```

Everything derives from `REQUIREMENTS`: the server enforces gates
(`assertGate` in `stores.service.ts`), the seller's setup checklist renders
from the same evaluation, and the Create Store wizard's steps ARE the
registry's `wizard: true` steps. Adding a requirement — a verified GSTIN
before payout, three products before a marketplace feature — is one entry;
no endpoint, no UI and no migration change.

- **Gates** are capabilities a requirement can block: `PUBLISH`,
  `PAYOUT_SETUP` (adding a payout bank account — enforced in
  `storeBank.service.ts` off the readiness `getMyStore` already returns),
  `ONLINE_PAYMENT`, `PICKUP`. `gates: []` makes a requirement advisory
  (it shows in the checklist but blocks nothing). `gateBlockedMessage` is
  the one place the 400 wording lives.
- **Steps** group requirements into a screen's worth of fields.
  `wizard: true` steps are the numbered pages of Create Store — only
  `store` and `business`; the rest are checklist-only (you cannot add a
  product from a signup wizard). Address and tax were wizard steps until
  sellers kept abandoning the flow on them. The address now gates
  `PAYOUT_SETUP` instead of `PUBLISH` — a COD shop opens without it, and the
  bank page asks for it in place when the first account is added. The tax
  step requires **nothing**: PAN and GSTIN are optional (without a PAN, TDS
  on online sales is withheld at 5% instead of 1%), so `ONLINE_PAYMENT` needs
  only the primary bank account. Requiring them sent sellers back and forth
  between Bank account and Business details for fields the form calls
  optional. Step order follows the seller's journey: store · business ·
  catalog, then address · tax · payout.
- `appliesWhen` makes a requirement conditional — for a field that only
  matters once the seller switches a capability on. Inapplicable requirements
  are dropped from the evaluation, never reported unmet.
- `evaluateReadiness(ctx)` is pure. The context's three counts (categories,
  **active** products, primary bank account) are loaded by
  `loadReadinessCounts` — only `isActive` products count toward
  `catalog.product` ("At least one live product"), so a half-finished draft
  (created inactive by the product wizard) can no longer unlock publishing an
  empty storefront. It batches: listing a seller's whole portfolio costs
  three queries, not three per store.
- Turning a capability **off** is never gated, and the `PUBLISH` gate applies
  only to a store's **first** publish (`publishedAt === null`), so stores that
  went live before the requirements existed are grandfathered.
- `summariseReadiness(readiness)` trims the evaluation to
  `{ complete, metCount, totalCount, pending[] }` for LISTS, where the full
  per-requirement detail would be kilobytes nobody reads until they open one
  row. Each `pending` entry keeps the step's `href`, which is what lets the
  admin console hand a seller a direct link to the page that fixes it.
- **The admin console evaluates the same registry.** `adminStores.service.ts`
  imports `loadReadinessCounts` from `stores.service.ts` rather than
  re-deriving anything, so a seller and an admin can never be shown different
  answers to "is this store finished?". The list carries `setup` (the
  summary), the detail carries both `setup` and the full `readiness`.
  The `setup=COMPLETE|INCOMPLETE` filter evaluates the matching set and pages
  in **memory** — readiness is computed from the profile JSON plus three
  aggregate counts and deliberately not stored, so it cannot be a `WHERE`
  clause. The cost scales with seller count, not order or product count; if
  that ever stops being small, the fix is a denormalised `setupCompleteAt`
  column maintained on profile writes, **not** a second copy of the rules in
  SQL.

### Seller bills — `modules/bills`

> The whole feature (decisions, every data flow, files, money rules, not
> built) lives in [`docs/bills/README.md`](./bills/README.md). Start there.

A seller makes a bill for a phone / in-shop customer from the store's own
products; the customer pays it from a link. Owner routes under
`/stores/:id/bills` (a separate plugin from `storeRoutes`, never on the admin
store mount), the public bill under `/public/bills/:token`, read-only admin
under `/admin/bills` (endpoints in `docs/API.md` → Seller bills).

- **Checkout is untouched.** A bill reaches orders through two new
  functions in `orders.service.ts`: `priceBillLines` (once, at creation —
  checkout's own `loadPricingProducts` + `priceLine` + `priceOrder`, so a
  bill can only hold what checkout could sell) and `placeBillOrder` (at
  payment — the same guarded stock decrement, `order.placing` hooks and
  `createPaymentSession` as checkout, with the bill's fixed prices; status
  `AWAITING_PAYMENT`, `source: BILL`, `billId`; the first attempt reuses the
  bill's number). Dev without gateway keys pays at once, like checkout.
- **Paid** goes through `payments.service.ts#releaseToSeller`, the one step
  both payment paths (Cashfree and PaymentHub webhooks, reconcile) already
  run inside the PAID transaction: a CHECKOUT order → PENDING exactly as
  before; a BILL order → **CONFIRMED** (`confirmedAt`) and its bill → PAID
  with `orderId`. `afterOrderPaid` then sends the usual placed
  notifications. A payment window that closes cancels the attempt order as
  for checkout; the bill stays OPEN until `expiresAt`.
- **One live attempt per bill**: paying again by the same customer reuses
  its open attempt (`getOrCreatePaySession`); another account gets 409.
  **Cancelling** an OPEN bill also cancels any open attempt
  (`expireUnpaidOrder`: stock back, gateway checkout closed); a payment that
  lands anyway follows the paid-after-cancel refund path.
- **Sharing** is the seller's own WhatsApp (`wa.me` link with the message) or
  a copied link — no Meta template, no platform-number sends. `shares` records
  the tap.
- **Item picker** endpoints search sellable products only
  (`visibleProductWhere`) by words over name, category name, variant name
  (size / colour) and SKU, 30 a page, in-stock first; categories with
  counts; "often billed" from the store's last bills and order lines.
- **Already paid to the seller** (`payWay: OFFLINE` — cash, UPI to their own
  number, bank, other): no link to pay. `createBill` calls
  `placeOfflineBillOrder` (`orders.service.ts`), which in one transaction takes
  the stock, makes the order (`paymentMethod: OFFLINE`, `PAID`, `paymentRef` =
  the seller's reference, `offlineMode`), runs the `order.placing` hooks and
  refuses (409) a line a supplier ships — dropship needs the money through
  UnieMax — then marks the bill PAID. "Took it now" → PICKUP + `DELIVERED`;
  "Deliver" → the seller's typed address + `CONFIRMED` (packed and shipped like
  any order). If the order fails the bill is deleted. Money: OFFLINE is a
  "seller holds the money" method like COD (`sellerHoldsMoney` in
  `finance.rules.ts`) — no gateway fee, never paid out, settled
  `CASH_COLLECTED`, the platform fee posted as dues (OWED) on delivery — and
  an admin can give it its own platform fee rule (`paymentMethod: OFFLINE`).
  Cancelling an OFFLINE order queues no refund (only ONLINE money is refunded
  through the hub).
- **Whose order** (`bills/billOwner.ts`): the bill's customer, matched by the
  last 10 digits of a **verified** phone, owns the order — not the payer, who
  is kept as `paidByName` / `paidByPhone` (`settleBillOwner`, inside the PAID
  transaction of `releaseToSeller`). No such account: the order stays the
  payer's when their phone is the bill's, else it has no owner. On every OTP
  sign-in (`customer.signedIn` event → `bills.jobs.ts`) `claimBillOrders` gives
  the account every unowned BILL order made for its phone.
- **Not built yet** (`prototype/docs/BILLS.md`): one-off items
  (a hidden product would surface in Categories and admin category mapping),
  an expiry sweep job (expiry is read-time), sending from the UnieMax WhatsApp
  number.

### Support tickets — `modules/support`

One module, three route trees: a public contact endpoint, the reporter's
surface behind `requireCustomer` (`/api/v1/support`), and the platform
queue inside the `/admin` guard (`/api/v1/admin/support`). **One service**
backs both sides, because they are the same thread read from opposite ends —
splitting them would mean two definitions of "who may post here", which is
exactly the rule that must not diverge.

**Three flows, one table**, separated by two columns:

| Flow | `recipient` | `storeId` | Answered by |
| ---- | ----------- | --------- | ----------- |
| Shopper → UnieMax (account menu) | PLATFORM | null | the console |
| Seller → UnieMax (their shop) | PLATFORM | the store | the console |
| Shopper → the shop they buy from | STORE | the store | **the store owner** |

`storeId` alone cannot express the third — a seller writing *about* a store
and a shopper writing *to* it name the same store — which is the whole reason
`recipient` exists. The `scope` filter the PLATFORM surfaces expose
(`STORE`/`ACCOUNT`) is still **derived** from `storeId`, so that flag can
never disagree with the row it describes, and a customer who also sells never
sees their shop threads in their personal list or the reverse.

**The console answers PLATFORM tickets only.** `adminListTickets` filters on
it and `adminGetTicket` 404s on a store thread: a conversation between a
buyer and a seller is theirs, and a queue padded with threads nobody there is
expected to answer is a queue that stops being read. A shopper who needs the
platform to step in has the `STORE_REPORT` category on an account ticket.

Code layout follows the split: `support.shared.ts` holds what every flow
needs (selects, the wire shape, ticket numbers, per-flow reporter URLs),
`support.service.ts` owns the PLATFORM flows plus the console, and
`supportStore.service.ts` owns the store flows. The reporter's own reads and
writes stay in `support.service.ts` **for both recipients** — a thread behaves
identically for the person who raised it whoever answers, and only the
notification target differs — so they branch on `recipient` instead of
existing in two copies.

The category enum spans every audience (`PAYOUTS`/`STORE_SETUP` are seller
concerns, `STORE_REPORT` a shopper's); the **API accepts any of them** and the
clients decide which to offer, because the alternative is a validation rule
that has to know which page the request came from.

Decisions worth keeping:

- **Ownership failures are 404s**, not 403s: a 403 confirms the ticket exists.
- **CLOSED is terminal** for both sides; carrying on means a new ticket, so a
  thread always has exactly one subject. A reporter's reply on a **RESOLVED**
  ticket, by contrast, **reopens** it — "resolved" is the platform's opinion,
  and the person who raised it gets to disagree without filing a duplicate.
- **An admin reply moves OPEN → IN_PROGRESS.** Answering *is* picking it up;
  making that a second manual step guarantees a queue that lies.
- **`priority` is admin-only input.** Offered the choice, every reporter picks
  URGENT and the field stops sorting anything.
- **Contact details come from env** (`SUPPORT_EMAIL` / `SUPPORT_PHONE` /
  `SUPPORT_HOURS`, served at `GET /public/support-contact`) rather than being
  hardcoded in the client, so the number changes with one deploy. The client
  still ships a fallback copy — a support page showing no way to reach support
  is the one failure mode it must not have.
- Creating a ticket fans a notification out to **every** admin, so the route is
  rate-limited (5 / 10 min) well below the global ceiling. The admin's
  notification names the store, or says "(shopper)", so the queue it belongs
  to is clear before anything is opened.
- The reporter's notifications deep-link to **their** view of the ticket,
  which differs per flow (`reporterUrl` in `support.shared.ts`):
  `/support/{id}` for an account thread, `/mystores/{slug}/support/{id}` for a
  seller's platform thread, `/store/{slug}/support/{id}` for a shopper's
  thread with a shop.
- **A message's `authorRole` is derived server-side** (`REPORTER`/`STORE`/
  `PLATFORM`) and is what clients render from. `authorType` cannot answer it
  on a store thread: the seller replies from a Customer account, so both
  sides read `CUSTOMER` and telling them apart means comparing the author to
  the ticket's reporter. Doing that once, server-side, stops two clients
  implementing it slightly differently.
- **A shop is messaged through its public identity.** `createStoreTicket`
  resolves the store with `PUBLIC_STORE_VISIBILITY` — the same rule the
  storefront uses — so you can only write to a shop you could have bought
  from, and an owner writing to their own store is refused outright (it would
  land in their own inbox). A seller answers only from their own store's
  subtree, so a ticket id from another shop is a 404.
- **Sellers set status, never priority.** Priority is the platform's triage
  vocabulary; a shop's inbox is small enough to read without one.

### WhatsApp Cloud API — `modules/whatsapp`

Meta's webhook in; template, text and media sends, marketing campaigns and
event-triggered automations out; the admin inbox. Endpoints: `docs/API.md` →
WhatsApp Cloud API; setup: `backend/README.md`.

- **Files.** The four standard ones plus `whatsapp.client.ts` (Graph API wrapper,
  `WaApiError`), `whatsapp.types.ts` (wire shapes), `whatsapp.repository.ts`
  (contacts, messages, statuses, quick replies, overview counts), and one file per
  feature that holds its own queries: `whatsapp.audiences.ts` (audience resolution,
  segments), `whatsapp.campaigns.ts` (the queue, its worker, tracked links),
  `whatsapp.automations.ts` (registry + scanner), `whatsapp.sellerReminders.ts`,
  `whatsapp.orderMessages.ts` (order templates).
  Three pure files have **no env/Prisma import**, so `test/unit/` covers them
  without a server: `whatsapp.webhook.ts` (signature check, payload parsing,
  `toWaId`), `whatsapp.templates.ts` (what a template needs and whether a send
  fits it) and `whatsapp.fields.ts` (mappings: `{field}` placeholders, fallbacks).
- **Off by default.** `WA_ENABLED=false` → every route 503 (except `status` and the
  `/api/v1/r/:code` redirect). `true` without the five credentials refuses to boot
  in **every** environment (`config/env.ts`).
- **Raw body, one scope.** Like the Cashfree webhook, the public plugin swaps the
  JSON parser for a raw Buffer so `X-Hub-Signature-256` (HMAC-SHA256 with the
  app secret, `timingSafeEqual`) covers Meta's exact bytes. No guard, no rate
  limit.
- **Ack first, process after.** A verified webhook gets `200` before any DB work
  (Meta retries slow answers); processing runs after the reply, logged on
  failure. Idempotent throughout — inbound by unique `wamid` (the contact's unread
  count only moves for a first delivery), statuses by unique `(wamid, status)`,
  `lastStatus` only moves forward.
- **Send rules** (service): opted-out → 409; free text and media only within 24h
  of the last inbound → else 422; outside production, only
  `WA_DEV_ALLOWED_RECIPIENTS` → else 403. Every attempt is stored, accepted or
  failed, and `deliver` answers the stored message's id.
- **What a template needs.** Positional `{{n}}` body values, one value per URL
  button whose link ends in `{{1}}` (sent as a `button` component at that button's
  index), and a media header by link (image / video / document). Named variables,
  header text variables and location headers are not sendable.
- **Checked before Meta.** Sends, campaigns and automations are validated against
  the cached template list (name + language, sendable, value / button / header
  shape) and refused with a 422 naming the problem, rather than failing at Meta.
- **Consent.** `WaContact.marketingOptInAt` records marketing consent (import,
  admin, or the contact sending START); STOP clears it. Campaigns can require it
  (`requireOptIn`); automations require it whenever the template's category is
  MARKETING.
- **Audiences** (`whatsapp.audiences.ts`) resolve from live data each time: sellers
  (one per non-suspended store; store contact phone, else owner's login phone;
  readiness, product and order counts evaluated in memory like the admin store
  list's setup filter), contacts by tag/consent, saved segments, a pasted list, or a
  retarget of an earlier campaign (re-resolves its original audience so field values
  are current). Numbers are deduplicated, first wins. Links in fields use
  `PUBLIC_WEB_URL` (else `https://uniemax.com`).
- **Campaigns** (`whatsapp.campaigns.ts`). Creating one resolves the audience once
  into `WaCampaignRecipient` rows — PENDING with final values (tracked buttons get
  their `WaLink` code here), or SKIPPED with the reason — and returns 202. A worker
  in the API process (started in `server.ts` after `listen`, so tests that build the
  app never send) wakes every 10 s and right after a create/resume: promotes due
  SCHEDULED campaigns, then sends PENDING rows oldest campaign first at
  `WA_SEND_RATE_PER_SEC`, each claimed PENDING → SENDING by compare-and-set and
  re-checked for opt-out and the frequency cap. A Meta 429 puts the row back and
  pauses a minute. On boot, rows left SENDING by a dead process become FAILED
  ("may or may not have been sent") — never resent. Single process by design (pm2
  fork mode); a second process would still never double-send a row.
- **Tracked links.** A template button whose URL is `<site>/api/v1/r/{{1}}` can
  count clicks: the campaign stores each recipient's destination under a random
  code, and `GET /api/v1/r/:code` counts and redirects. Replies are derived (an
  inbound message within 7 days of the recipient's send), not stored.
- **Automations** (`whatsapp.automations.ts`). A registry (`AUTOMATIONS`) of seller
  triggers — setup follow-up, store published, first order, quiet store —
  each with `due()` returning events, plus a `WaAutomation` row of settings. (The
  seller's new-order message is not an automation — see Order messages.) A
  scanner every 5 min, only 09:00–21:00 IST, inserts a `WaAutomationRun` for an event
  **before** sending (unique `(automationKey, refKey)` = once per event), and only
  considers events after `enabledAt`, so switching one on never blasts a backlog.
  Missed earlier steps of the setup follow-up are not sent late.
- **Errors.** The admin plugin has a scoped error handler: `WaApiError` answers
  with Meta's `code` beside the envelope; everything else falls through to the
  central handler.
- **Logging.** Non-production logs full Graph requests/responses (URL, headers
  with the token masked, body, Meta's response) and inbound bodies; production
  logs only ids, types and error codes unless `WA_LOG_PAYLOADS=true` — a
  temporary debugging switch, since it puts message text in the logs.
- **Failures carry their reason.** A refused send stores Meta's code/title/
  details on the WaMessage; a webhook `failed` status copies its error onto the
  message too, so the console shows why without joining statuses.
- **Templates** are read from Meta (`GET /{waba}/message_templates`), cached 60 s
  in-process; the number's quality rating and messaging limit
  (`GET /{phone-number-id}`) are cached 5 min for the Overview. A template send
  stores the filled-in text as the message body so the console thread reads like
  the customer's phone; a failed list fetch backs off for 60 s so sends never wait
  on it repeatedly. Templates are created in WhatsApp Manager, not here.
- **Media uploads** (`POST /media`) go to the media bucket under `whatsapp/` (JPEG,
  PNG, MP4 — what WhatsApp accepts); Meta fetches them by public URL, so with the
  local storage driver they only work if the API is publicly reachable.
- **Seller reminders** (`whatsapp.sellerReminders.ts`) — template sends to a
  store's seller, chasing unfinished setup. The registry maps a key to an
  approved template: `setup` → `seller_setup_pending` (name, store, % complete,
  pending step titles), `catalog`/`address`/`tax`/`payout` →
  `seller_setup_{products,address,tax,payout}` (name, store), `tip` →
  `seller_motivation_tip` (marketing; name, store). Each button is
  `https://uniemax.com/mystores/{{1}}`, filled with `<slug>` or `<slug>/<step href>`.
  Values come from `evaluateReadiness`, never from the client, so a step
  reminder is refused (422) once that step is complete. The recipient is the
  store's contact phone, else the owner's login phone (Indian numbers
  normalised to +91). The language is whichever the template was approved in.
  The same template to the same number at most once per 24h unless the last
  one failed (409). Renaming a template in WhatsApp Manager breaks its entry.
- **Order messages** (`whatsapp.orderMessages.ts`) — utility templates sent the
  moment an order event happens, from `orders.notifications.ts`, **in addition to**
  email + push. Seller on a new order: `order_received_to_seller` (seller name,
  order no., store, customer, address, pincode, products, total, payment type,
  product link, seller order link) to the store's contact phone, else the owner's.
  Customer on Confirmed / Shipped / Delivered: `order_confirmed_without_link` (name,
  order no., total, store), `order_shipped_without_link` (name, order no., courier,
  tracking no., tracking link — the seller's link, else the courier site, else the
  order page — store; once, when the order turns Shipped), `order_delivered` (name,
  order no., store) — or, once **`order_delivered_receipt`** (same three values plus a
  **document header**) is approved in WhatsApp Manager, that template with the order
  receipt PDF (Meta fetches `GET /api/v1/public/stores/:slug/orders/:orderId/receipt`;
  the switch is automatic, `receiptTemplateReady`; if Meta refuses the receipt send — 132001
  before it is Active, a bad document — it goes once more as plain `order_delivered`,
  `whatsapp.receiptFallback.ts`, except allowlist / opt-out refusals) — to the checkout phone, else the account's. Cancelled has no
  template. All language `en`; an empty value is sent as `NA`, whitespace collapsed.
  Fire-and-forget: a refused or failed send is logged with the order id and never
  touches the order. Off until `startOrderMessages` runs in `server.ts` with
  `WA_ENABLED=true`, so tests never send. **Manual re-send** from the console
  (`sendOrderWhatsApp`, used by `admin/adminOrderMessages.service.ts`) builds the
  same message and recipient but is awaited and THROWS on a refusal, so the admin
  sees why; the email twin is `sendOrderMail` in `orders.notifications.ts`.
  The console's preview uses the same builders without sending —
  `previewOrderWhatsAppMessage` (values + Meta's approved text when reachable)
  and `buildOrderMail` (each order email is built by a `*Mail()` function that
  returns `{ to, subject, text, html }`; sending is a separate `sendMail`).
- **Admin-only**, mounted at `/admin/whatsapp` inside the `requireAdmin` subtree;
  sends, campaign creates/tests/controls, imports, consent changes and automation
  edits are written to the audit trail.

### Meta Conversions API — `modules/meta`

Server-side companion of the browser Meta Pixel. The pixel on the storefront
fires `CompleteRegistration` with an `eventID`; the browser then calls
`POST /api/v1/analytics/meta/seller-signup`, which this module uses to fire
the SAME event server-side with the same id. Meta de-duplicates on
`(event_name, event_id)` and fills in matching from whichever leg carried
more signal — so hashed email, phone, external_id, IP, user agent, `_fbp`
and `_fbc` arriving via the server lift Event Match Quality past the ~6 the
browser pixel gets alone.

- **Files.** Four standard ones plus `meta.config.ts` (env schema +
  `isConfigured()` guard) and `meta.hash.ts` (`hashEmail`, `hashPhone` with
  Indian E.164 normalisation, `hashExternalId`). Nothing is sent raw — PII
  never reaches Meta's logs.
- **Only `CompleteRegistration` goes server-side today**, fired only for
  SELLER sign-ups (`AuthIntent === 'sell'` on the frontend). Buyer sign-ups
  fire the custom `BuyerSignup` event in the browser only, so the ad
  campaign optimising for `CompleteRegistration` is never trained on buyer
  audiences — the whole point of the split.
- **Idempotent per customer.** `Customer.metaSellerSignupSentAt` is set only
  after Meta returns 2xx; a Meta error or network failure leaves it null so
  a retry can still deliver. A repeat call for the same customer is a no-op
  (`sent: false, reason: 'already_sent'`), surviving refreshes, re-logins
  and other browsers.
- **Off without env.** Missing `META_CAPI_PIXEL_ID` or
  `META_CAPI_ACCESS_TOKEN` → endpoint logs and returns
  `sent: false, reason: 'not_configured'`, still marking the customer sent
  so a later retry cannot double-fire once the token lands. `META_CAPI_TEST_EVENT_CODE`
  routes events to Events Manager → Test events for verification.

### Package seams — hooks and catalog events (`package/events`)

What lets a package (dropshipping, Phases 2+) take part in core actions
without the core naming it. Rules: [dropshipping/architecture](./dropshipping/architecture/context.md).

- **Hooks** (`hooks.ts`): `hook(name, fn)` at boot; the core calls
  `runHooks` **inside its own action** — a hook that throws an `HttpError`
  refuses it and rolls the transaction back. With nothing registered every
  hook is a no-op.
  - `order.placing(tx, orderId)`: inside the placement transaction of
    `createOrder`, after the order and its lines exist.
  - `order.unplacing(tx, orderId)`: inside the gateway-undo transaction,
    before the order is deleted.
  - `order.cancelling(tx, orderId)`: inside `cancelOrder` / `cancelMyOrder`,
    after the guarded write.
  - `checkout.options(storeId, lines)`: `checkoutRestrictions()` merges the
    answers into `{ cod, pickup }` shopper-facing reasons; `quoteOrder`
    returns them as `restrictions` (and drops COD), `createOrder` refuses COD
    or pickup with the reason. Pickup is restricted this way — there is no
    per-product pickup column.
  - `product.saving(productId, { kind, input })`: before any write in
    `updateProduct`, `replaceProductOptions`, `updateVariant` and
    `copyProduct` (veto only).
  - `store.publishing(storeId)`: before a store is put on the marketplace, in
    `setStorePublished` (veto only — dropshipping refuses a supplier account, which has
    no shop).
- **Catalog events**, emitted after commit: `catalog.product.changed`
  (edit, options, copy, delete), `catalog.variant.changed` (variant edit),
  `catalog.store.changed` (payments / shipping settings, admin suspension).
- **System actions** — the host API a package calls, no HTTP route:
  `confirmOrderAsSystem` and `cancelOrderAsSystem` in `orders.service.ts`
  (the seller's cores without a store scope), and `createPackageShipment`,
  `updatePackageShipmentTracking`, `markPackageShipmentDelivered`,
  `markPackageShipmentReturned` in `shipments.service.ts`.

### Dropshipping — the `package/dropship` sub-system

Built like `package/affiliate` (facade `registerDropship`, a `DropshipHost`,
its own `dropship` Postgres schema with no foreign key to core) and mounted by
`app.ts` (always on, D-56). Everything inside it is documented
in [`docs/dropshipping/`](./dropshipping/README.md). Core pieces it uses:
the package seams above, and `createStoreWithoutLogo` in `stores.service.ts`
— an unpublished, logo-less store with the given business phone and address
in its profile (same slug and profile seeding as `createStore`), made for a
supplier who joins without a store of its own.

### PolicyHub — the `package/policy` sub-system

Versioned platform policies (first: the seller payout policy `PYO-001`) in
their own `policyhub` Postgres schema, built to move to a separate database
shared by several products: every row carries `project` (from
`POLICY_PROJECT`, never a request), links only inside `policyhub`, and people
are an id + email snapshot. Only `package/policy/service.ts` touches the
tables; `controller.ts` is its one read of core (the acting admin's email
from `admins`). Core uses it through `index.ts` only: payouts save the PYO-001
version in force (`versionAt`) and show it (`versionsByIds`).
Mounted from `routes.ts`: `/api/v1/policies` (public) and
`/api/v1/admin/policies` (admin subtree; create / publish = `requireSuperAdmin`).
Everything else — rules, data model, endpoints, phases — lives in
[`docs/policyhub/README.md`](./policyhub/README.md).

### Affiliate marketing — the `package/affiliate` sub-system

Seller-run affiliate programmes: a seller enables a programme on their store,
invites partners by email, partners create short links, and every order line
that comes through a link earns a commission. Full design in
[`docs/AFFILIATE.md`](./AFFILIATE.md).

It is a `package/`, not a `modules/` feature, because it is built to be lifted
out into its own service later. The `package/storage` idea — a `types.ts` port
and swappable `drivers/` — is applied to the **host platform itself**:
`types.ts` declares `AffiliateHost` (stores, products, order snapshots, mail,
notifications), `hosts/inProcess.ts` answers it from the core tables today, and
an HTTP host would answer it after extraction. Nothing above that interface
changes.

Rules that keep it liftable:

- Nothing in the package imports core modules except `hosts/inProcess.ts`.
  Allowed shared imports: `utils/*`, `package/auth`, `package/events`, the
  generated Prisma client. The Prisma client itself is injected once through
  `registerAffiliate(app, { prisma, host })` (called from `app.ts`), never
  imported.
- Its tables live in the **`affiliate` Postgres schema** (`prisma/schema/
  affiliate.prisma`) with **no foreign key to a core table** — every core id is
  a plain string plus a snapshot of what the row displays.
- The core knows exactly one affiliate thing: `Order.affiliateRef`, an opaque
  token the checkout sends and the core stores without interpreting.
- Coupling to orders is one-way through `package/events`: `orders` and
  `payments` `emit("order.placed" | "order.paid" | "order.status" |
  "order.cancelled")`; the package subscribes in `events.ts`. Handlers are
  idempotent (`orderItemId` is unique), so a redelivered event adds nothing.
  Attribution is resolved in the handler, not inside `createOrder`'s
  transaction, so behaviour is identical before and after extraction.

Flow: `POST /public/click/:token` records the click and mints an attribution
token the storefront keeps in `localStorage` per store → checkout sends it as
`affiliateRef` → `order.placed` resolves it, snapshots rate + base and writes
one `AffiliateCommission` per line (`PENDING`) → `DELIVERED` sets `maturesAt`
= delivery + the programme's hold days → the hourly job approves matured
commissions on paid, delivered orders (`APPROVED`); a cancelled order flips
them to `CANCELLED` / `REVERSED`. One click credits one order — the storefront
clears the token after checkout. Rate resolution (`domain.ts`): product rule →
affiliate-specific override → programme default, the most specific wins; a
product switched off yields no commission. Payouts (`PAID`) wait for the
platform ledger — see PRODUCTION_READINESS §S1.

Guards: partner routes run `requireCustomer` then the package's own
`requireAffiliate` (loads the `Affiliate` row, 403 when absent or suspended);
seller routes verify ownership through `AffiliateHost.getOwnedStore()`;
`/admin/**` runs `requireAdmin` + `requireAdminCsrf`. Platform guardrails are
env-driven constants in `config.ts` (`AFFILIATE_MAX_PERCENT` etc.).

### Authentication — the `package/auth` sub-system

> Full architecture reference:
> [`backend/docs/PACKAGE_AUTH.md`](../backend/docs/PACKAGE_AUTH.md). Endpoint payloads:
> [`API.md`](./API.md). Summary below.

All auth lives in **one self-contained package** (`src/package/auth`), built so it can be
extracted into a standalone service later with minimal churn. The rest of the app imports
**only** its facade — `package/auth/index.ts` (route trees, guards, `registerAuthPlugins`)
— and never reaches into the internals. Inside:

- **`core/`** — the generic, domain-free **engine**: access JWT + opaque rotating refresh
  tokens (`AuthSession`-backed; reuse ⇒ all sessions revoked, except a 30 s grace
  window after a rotation in which the late presenter — a sibling browser tab — is
  rotated forward from the successor session), web-cookie + CSRF and mobile-bearer
  delivery, `requirePrincipal` guard, generic refresh/logout routes. The access cookie
  carries the refresh cookie's `maxAge` so an expired JWT still reaches the guard and
  fails as `401 Invalid or expired token` (recoverable by refresh) instead of vanishing
  from the browser and arriving as "no credential".
  Web cookies are namespaced into a **cookie surface per principal**
  (`authConfig.cookieSurface`): customer keeps `access_token`/`refresh_token`/
  `csrf_token` at `/`, admin uses `um_admin_*` with its tokens path-scoped to
  `/api/v1/admin`. The storefront and the console share one origin, and a
  browser keys cookies by `(name, domain, path)` with the **port excluded** —
  a shared namespace meant signing in on one surface evicted the other's
  session and a logout revoked whichever session owned the cookie. Every
  function in `core/cookies.ts` takes the principal type, so the isolation is
  compiler-enforced rather than a convention. Knows
  only a **principal** (`{ id, type, role? }`) — never a credential or domain table. Owns
  its own env parsing (`core/config/env.ts` — JWT, cookie, OTP, OAuth vars; the app's
  `config/env` carries none of them) and the single DB seam (`core/config/prisma.ts`).
  Access JWTs are pinned by `iss`/`aud` claims and carry the minting session's id
  (`sid`), so guards expose `request.{admin,customer}.sessionId` — this is what lets
  a password change keep the current device while revoking every other session
  (`revokeOtherSessions`). The CSRF double-submit check compares in constant time,
  and each login opportunistically deletes that principal's expired session rows,
  so `auth_sessions` never grows unboundedly.
- **`providers/`** — the **pluggable provider layer**: ports (`EmailSender`, `SmsSender`,
  `OAuthVerifier`, `PasswordHasher`) + current adapters: **Resend** email sender (real —
  used when `RESEND_API_KEY` is set, console fallback otherwise), **Message Central**
  SMS OTP (real, provider-managed — used when its credentials are set, console fallback
  otherwise) and real bcrypt. **No OAuth verifier is registered** — the registry's
  `oauth` map is empty (the mock Google verifier file still exists but is unplugged),
  so the Google endpoints answer `400 "GOOGLE sign-in is not enabled"`. The registry
  (`providers/index.ts`) is the one file edited when Google/Apple verification lands.
- **`verification/`** — a generic **code engine** behind every prove-ownership flow
  (phone-OTP login, registration email verification, password reset, linking), with
  TTL + attempt limits in `Otp`. The attempt is **reserved atomically before** the
  code is checked (a conditional `updateMany … attempts < OTP_MAX_ATTEMPTS`), so
  parallel guesses cannot exceed the limit; a provider outage gives the attempt
  back; consuming is single-use (`consumedAt: null` guard). Issuing enforces a
  **30 s per-destination resend cooldown** (`429 "Please wait N seconds…"`) on top
  of the per-IP route limits, so rotating IPs cannot flood one phone or inbox. **Email codes are locally generated + hashed** and
  delivered via Resend (never echoed in responses). **SMS codes are provider-managed**
  — Message Central generates/delivers/validates them; we store only its
  `verificationId` (`Otp.providerRef`). Console fallbacks cover missing credentials;
  `OTP_BYPASS` (SMS-only, default on outside production) accepts `OTP_DEV_CODE`.
- **`customer/`** — three sign-in **strategies** (email+password [primary, bcrypt, fully
  real, **verify-first registration** — the account is created only after the emailed
  code is confirmed], Google [**currently disabled** — no verifier registered, the
  endpoints return 400], phone OTP [Message Central delivery, console/`OTP_BYPASS`
  fallback in dev, **sign in or sign up** — a number nobody owns gets a new
  phone-only account on first verify, never at `/otp/request`]; Apple planned), each resolving to the same
  `{ principal, customer, isNewUser }` — plus
  self-service: `/me`, orders, change/set password, identifier linking. Password reset
  revokes all sessions; a password change revokes every session **except the one that
  made the change**. Login failures cost the same bcrypt work whether the email exists
  or not (no timing-based account enumeration — same for admin login). bcrypt work
  factor is 12 (`utils/password.ts`); a hash made at a lower factor is re-made on the
  next successful login (customer and admin), the only moment the plaintext exists. Google
  resolution: linked `(provider, sub)` → sign-in; else
  customer owning the provider-verified email → linked; else account created. Accounts
  therefore always start with a **verified email**.
- **`admin/`** — the admin credential provider: email+password check, `/me`. First admin
  via `npm run create-admin` (no signup endpoint).
- **`guards.ts`** — binds `requirePrincipal` to `requireAdmin` / `requireCustomer` and
  declares the `request.admin` / `request.customer` types. `requireAdmin` wraps the whole
  `/admin` resource subtree in `routes.ts`. Wrong-kind token → `403`; missing/invalid →
  `401`. Both guards accept bearer header **or** cookie. Also exports
  `optionalCustomerId(request)` — the **no-throw** variant for public routes that grant
  owner-only extras (used by the public storefront's draft preview): valid customer
  token → its id, anything else → `undefined`.

Strategies return a `principal`; `core`'s `issueSession()` mints the tokens — the engine
never sees a password, OTP, or Google token, which is what makes providers swappable
without touching auth logic.

---

## Data Model (see `prisma/schema/`)

White-label design — one codebase, any business:
- **StoreSetting** — single-row branding/contact/defaults.
- **PlatformSetting** — platform-wide settings the admin console edits, one
  JSON `value` per `key` (no row = platform default). Keys in use:
  `marketHomeSections` — the marketplace homepage's ordered
  `{ key, enabled, design?, categories? }[]` plus `v` (2), module `modules/marketHome/` (admin
  `/admin/home-sections`, public `/public/home-sections`). Normalised on read
  by `resolveMarketHome` (unknown keys dropped, new keys inserted at their
  default position — on, except `DEFAULT_OFF_SECTIONS` (`popularCategories`)
  — `intro` forced on, and a section in `SECTION_DESIGNS`
  (`topStores`: list · cards · grid · story; `shopByCategory`: tiles ·
  circles · chips) always given a valid `design`,
  the first by default; other sections carry none). `moreToExplore` (the
  **category rows**) alone carries `categories` (picked category slugs,
  `[]` = automatic). A stored list without `v: 2` is upgraded on read only
  (`upgradeStoredSections`: category rows moved under `shopByCategory`).
  The rows themselves come from `modules/discovery/homeRows.service.ts`
  (which categories: pure rule in `homeRows.rules.ts`; "shops take turns"
  in `takeTurns.ts`, also used by `/public/products?mix=shops`). Keys and
  designs mirror the frontend's `features/discovery/marketHomeSections.ts`.
- **Category** — self-relation (`parentId`) → arbitrary trees (Sports > Cricket Bat),
  `displayOrder`, `isActive`. Add categories without code changes.
  Its picture is `imageKey` (admin upload, `media` bucket) or the legacy
  pasted `imageUrl`; every read model folds both into one `imageUrl`
  (`withCategoryImage` in `categoryTree.ts`, upload wins).
  Ships with a seeded global taxonomy — 29 top-level categories, 125
  subcategories, source of truth in `scripts/data/globalCategories.ts`, applied
  by `npm run seed-categories` (upsert by unique `slug`, so re-running is a
  no-op). Child slugs are namespaced under the parent because `slug` is unique
  platform-wide while names repeat across branches ("Men" under both Fashion
  and Shoes & Footwear). The seed is only two levels deep; nothing limits the
  depth. Sellers proposing new categories is a separate, not-yet-built
  suggestion workflow.
  Each node may carry `optionTemplates` / `specTemplates` (JSON) — the
  product form's suggestions for things filed there, inherited down the tree
  (nearest ancestor with a value wins; `categoryTree.ts` resolves the
  effective set and names `templatesFrom`), admin-edited, seeded once from
  `scripts/data/categoryPresets.ts` where nothing was set
  (`category/categoryTemplates.ts` holds the shapes).
  Two inbound links classify a seller's catalog against it:
  `StoreCategory.categoryId` (the node a shelf *is*) and
  `StoreProduct.globalCategoryId` (the product's own). Deleting a node any
  store still uses is refused (`409`) — **disabling** it is how a node is
  retired.
  Read models for the tree/children/search endpoints live in
  `category/categoryTree.ts`, which caches the whole table in-process
  (60 s TTL, invalidated on every admin write) — the seller product form asks
  for the taxonomy constantly and it changes almost never.
- **Customer** — identified by `email` and/or `phone` (each nullable + unique, so an
  identifier maps to one account), with `emailVerifiedAt` / `phoneVerifiedAt`, optional
  `passwordHash` (null for social/OTP-only accounts) and `avatarUrl`. Guest checkout;
  account not mandatory.
- **Store** — customer-owned store (`ownerId` → Customer, cascade delete; a customer
  can own several). Minimal by design: `name`, unique `slug` (auto-generated,
  stable across renames — the store's public URL identity), `logoKey`
  (the uploaded logo's storage **object key** — responses expose a derived
  `logoUrl`, never the key; supplied at creation and replaceable but never
  removable, so the column is nullable only for stores that predate the
  requirement), a `theme` JSON column for the Appearance settings
  (five colors — background, primary and the nullable secondary/surface/button
  text — plus `templateId` and `themeName` recording which appearance template
  the colors were **copied** from and what the seller named their customised
  palette) so customization evolves without migrations, a `homepage` JSON column holding
  the storefront sections as an **ordered** `{ key, enabled }[]` (`banners`,
  `categories`, `featured`, `newArrivals`, `bestSellers`,
  `categoryRows`, `catalog`; default order, all enabled — the owner drags to
  reorder and toggles each). The last two are **flag-free**: they merchandise
  the catalog as it stands (a product row per category, and the newest
  products shop-wide), so a seller who has ticked no merchandising flags still
  has a stocked homepage. They sit below the curated rows, so flagging always
  outranks them.
  Each entry may also carry an optional `settings` object — `title`,
  `subtitle` and `layout` — which is what the Store
  Builder writes when a seller renames a heading or picks another
  composition. All of it is optional and **absent means "platform default"**,
  so a store that has never been customised stores the same bare
  `{ key, enabled }` rows it always did. `layout` is validated against
  `HOMEPAGE_SECTION_LAYOUTS`, which lists per key the compositions the
  storefront can actually draw (`categories`:
  chips·tiles·pills·labels·tabs; `featured`: spotlight·rail·grid; `newArrivals`/`bestSellers`:
  rail·grid; `catalog`: grid·rail; `banners`/`categoryRows`: none) — a value
  that section has no shape for is a `422`, so the column can never name a
  layout nobody renders.
  `resolveHomepage` normalises it on read, tolerating null, the legacy
  boolean-map shape, and back-filling any newly-added section key so old
  stores get it without a migration — at its **canonical position** in
  `HOMEPAGE_SECTION_KEYS`, not appended, so a section defined first
  (`banners`) reaches existing stores at the top rather than demoted to
  last. A **retired** key is dropped on read like any unknown one: the
  Welcome Hero (`hero`, with its `split`/`minimal` layouts and the hero-only
  `ctaLabel` setting) was removed on 15 Oct 2026 and data migration
  `20261015120000_remove_welcome_hero` stripped it from every stored row.
  `resolveSectionSettings` does the same job one level down: blank
  strings, nulls, unknown fields and retired layouts are dropped, and a
  section left with nothing stores no `settings` key at all. A `footer` JSON column (same evolve-without-migration pattern)
  holds the owner-managed storefront footer: `locations[]` (max 10 —
  label/address/contactPerson/phone/altPhone/email/hours/isPrimary plus an
  optional `lat`/`lng` map pin; ids minted server-side, exactly one primary
  kept), `social` (facebook/instagram/youtube live + whatsapp/x/linkedin/
  telegram/pinterest future-ready; whatsapp is a number, the rest URLs),
  `info` (about, establishedYear, gstNumber, registrationNumber), `support`
  (email/phone/whatsapp/hours), `policies` (privacy/terms/shipping/returns/
  cancellation as optional external URLs until policy pages land), `links[]`
  (custom label+url, max 10) and `copyrightText` (null = default
  "© {year} {store name}. All Rights Reserved."). `resolveFooter`
  (`stores.schema.ts`) normalises the column on read — each section parses
  independently and falls back to its default, so a malformed value never
  breaks a response — and both the owner responses and the public shell
  return the footer fully resolved. Updated via `PATCH /stores/:id/footer`,
  whose body is any subset of the sections (a present section replaces that
  section wholesale). A `payments` JSON column holds the payment acceptance
  switches `{ acceptOnlinePayment, acceptCod }` — how customers PAY
  (`resolvePayments` defaults: COD on, online off), updated via
  `PATCH /stores/:id/payments`; a `shipping` JSON column holds the
  fulfilment mode `{ mode: DELIVERY | PICKUP | BOTH }` — how customers
  RECEIVE orders (`resolveShipping` default DELIVERY) — **and the store's
  default delivery-area rule** `deliveryRule: { type: ALL | INCLUDE |
  EXCLUDE, pincodes }` — WHERE it delivers, by 6-digit pincode (default
  ALL) — **and the store's default shipping rate** `rate: { type: FREE |
  FLAT, amount, freeAbove }` — HOW MUCH it charges per order (default FREE;
  FLAT = one amount per order, waived at/above the optional `freeAbove`
  subtotal), all updated as a partial merge via `PATCH /stores/:id/shipping`.
  The delivery-rule shape, its Zod schema, the product-override precedence
  (`effectiveDeliveryRule`: a product's own `StoreProduct.deliveryRule`
  replaces the store default) and the pincode match (`isDeliverable`) all
  live in `modules/stores/deliveryRules.ts`; the rate/override schemas and
  the **one shipping calculation** `quoteShipping` (an order pays the
  HIGHEST applicable per-order rate across its lines — the store rate after
  its threshold for default lines, or a line's own override — never the
  sum; pickup = 0) live in `modules/stores/shippingRates.ts`. Order
  placement, the checkout quote endpoint and the public delivery check all
  call these — one evaluation, never two, and **never on the client**. The
  public shell exposes `shipping.mode` and `shipping.rate`: pincode lists
  never leave the server;
  a `checkout` JSON column holds the **checkout field toggles**
  `{ name, phone, email, address, pincode, state, country }` — which
  customer details the checkout collects (`resolveCheckoutFields`, all
  default true; disabled = hidden from the customer and excluded from
  validation), plus `customFields` — the seller's own questions (Post
  Office, Tehsil…; `checkoutCustomFieldSchema`: id, label, description,
  type TEXT/NUMBER/CHOICE, section CONTACT/DELIVERY, required, choices; max
  10) — updated via `PATCH /stores/:id/checkout`. All three are
  included resolved in the owner responses and the public shell so the
  checkout knows what a store offers/asks. A `profile` JSON column holds the
  **business identity** — `businessName`, `sellerName`, contact `phone` /
  `email`, a structured `address`, and `tax`
  (`pan`, `gstin`, `gstExempt`, `registrationNumber` — all optional;
  `gstExempt` is the old "not registered for GST" declaration, no longer
  asked for and kept as stored) — updated via
  `PATCH /stores/:id/profile` and normalised by `resolveProfile`
  **field-by-field**, so one unparseable value costs that field rather than
  the seller's whole profile. It is deliberately distinct from `footer`:
  `profile` is operational truth (orders, payouts, compliance read it, and
  customers mostly never see it), `footer` is the branch list the owner
  chooses to *display*. Collapsing them would mean hiding a footer location
  also loses their business address. It is the one address the platform holds
  — sellers hand parcels to a courier office themselves, so there is no
  separate ship-from point, and store pickup is not offered yet (where
  customers collect would be a Shipping setting when it is, not a profile
  field). Every field is nullable so a half-finished profile is
  a legal, resumable state; what is *required* is decided per capability by
  the requirement registry (see **Store readiness**), never by the column.
  Addresses use the canonical `storeAddressSchema` (line1/line2, city, state,
  6-digit pincode, country, optional lat/lng) so `state` and `pincode` are
  real queryable fields for the shipping-charge rules to come, not substrings
  of a paragraph. `phone` and `email` are the exception to "any valid value
  goes": `assertVerifiedContact` requires each to equal one of the owner's own
  **verified** account identifiers and stores the account's canonical spelling
  (phones compared on digits alone), so the contact a shopper sees and the
  address an order alert goes to is always one the seller proved they control.
  Changing one is a verification, not an edit — it goes through the auth
  package's `me/link` OTP flow, which already refuses an identifier linked to
  another account, so uniqueness and proof-of-control hold here without a
  second OTP implementation. The denormalised copy cannot go stale because a
  customer's verified identifier only ever goes from unset to verified
  (`customerUpdateSchema` carries `name`/`altPhone`/`avatarUrl` only).
  And `isPublished` (default false) —
  the switch that makes the public storefront page live — plus `publishedAt`,
  stamped on the **first** publish only (never reset), so the marketplace
  "Top Stores" index breaks ties by real publish time and re-publishing an
  old store doesn't bump it. Module: `modules/stores`
  (owner routes behind `requireCustomer`, ownership enforced in the service —
  foreign ids 404; `:id` params accept id or slug). A separate unauthenticated
  surface under `/api/v1/public/stores/:slug` serves **published** stores only
  (unpublished → 404) — except for the **owner draft preview**: the customer
  session is resolved best-effort (`optionalCustomerId`, never a 401) and an
  unpublished store resolves for its own owner, with `isPublished: false` in
  the shell so the client can flag the draft. It is **split per storefront
  page** rather than
  returning one catalog blob — shell (branding + category tree, no products),
  `/home` (merchandising sections), `/products` (paginated, filtered and
  sorted in SQL), `/categories/:categorySlug` and `/products/:productSlug` —
  so a store with thousands of products never ships its whole catalog to
  render a page. Implemented in `publicStore.{schema,service,controller}.ts`.
- **StoreCategory / StoreProduct / StoreProductVariant** — the catalog
  *inside* a customer store, following Store → Categories (a tree) →
  Product → Variants. A product is created as a **draft** (`isActive`
  false, `publishedAt` null) and filled in step by step; publishing needs a
  photo and a price above ₹0 and stamps `publishedAt` once. `shapeProduct`
  derives `isDraft` and a `completeness` score (photo 35 · price 35 ·
  description 20 · specifications 10) with the `missing` list the seller's
  UI turns into next steps. A product may also belong to product
  **families** — separate products that are the same item in another colour
  — see **ProductGroup** below. `StoreCategory` has a `parentId` self-relation of
  **any depth** — shelves mirror the global taxonomy, so they nest as deep
  as it does (`MAX_CATEGORY_DEPTH` = 5 levels, enforced on the taxonomy).
  One shelf per taxonomy node per store (`@@unique([storeId, categoryId])`);
  names are unique among siblings (service-enforced), so "Accessories" can
  sit under both Men and Women. Deletes are `Restrict`ed (category with
  products or subcategories → 409). Tree questions (visibility down the
  chain, descendants, breadcrumbs) are answered in memory by
  `stores/shelfTree.ts` from one query per store — the same approach as
  `categoryTree.ts` — and `activeShelfChain()` expresses "whole chain
  active" as a fixed Prisma nesting for cross-store queries (discovery,
  product visibility). Both `StoreCategory` and `StoreProduct` carry a **`slug`** that is
  unique per store, generated from the name on create and **stable across
  renames** — it is the storefront's URL identity
  (`/store/{storeSlug}/category/{slug}`, `.../product/{slug}`), so a rename
  never breaks a shared link. `StoreProduct` also carries owner-controlled
  **merchandising flags** (`isFeatured`, `isBestSeller`, `isNewArrival`,
  `hideFromSearch`). Each section flag maps to **exactly one** storefront
  homepage row and nothing else — the curated sections are strictly flag-driven
  with no fallback, so a flag never leaks a product into another row. An
  unflagged shop is covered by the separate flag-free sections
  (`categoryRows`, `catalog`) rather than by relaxing that rule.
  `StoreCategory.isFeatured` drives the Shop-by-Category row **and** which
  categories get a `categoryRows` product row (when no category is starred,
  both fall back to all categories). A StoreCategory also carries
  `sortOrder` (lower first, ties by age), an optional `imageUrl` (a pasted URL —
  no upload pipeline) and `categoryId`, the global `Category` this shelf **is**.

  A seller CHOOSES that category; they never type a shelf name. The shelf takes
  the node's name and position, so every shelf created today is classified by
  construction and one shop cannot invent vocabulary the rest of the platform
  is measured by. `StoreProduct.globalCategoryId` always follows its shelf —
  taken on create, re-taken when the product moves shelf — so a product's
  classification can never contradict where it sits.

  `categoryId` is nonetheless **nullable**, for the shelves that predate the
  rule: free text a seller typed ("Bag", "Cricket Bats", "KTM"). The intent is
  for those to go away. An admin **converts** each one through
  `adminCategoryMapping.service.ts`: the row is renamed and re-parented to
  match the chosen node (products reclassified in place), or, when the store
  already holds that node, merged into it and deleted. It is one-way and
  planned first — the console shows the server's plan before it runs; a
  shelf's own subcategories come along with it. Brand and model shelves are
  the admin's call: convert them to the nearest category, or leave them typed.
  What a typed shelf costs is measured by `getCoverage` (same service,
  `GET /admin/catalog/coverage`): of the products a `/c/` page could list
  (`DISCOVERABLE_PRODUCT` from `browse.service.ts`), how many are on one,
  how many have no category (unconverted shelf) or a disabled one, and which
  stores hold the most — the console's "Convert first" list. Sellers see a
  typed shelf flagged "not shown on UnieMax category pages" but cannot
  convert it themselves.
  `StoreProduct` requires a category — root or subcategory — of the
  same store, and holds `name`, optional `description`, and two JSON columns:
  **`optionTypes`** (ordered `[{ name, values[] }]` — the dimensions it is
  sold along, e.g. Size × Colour) and **`specifications`** (ordered `[{ label,
  value }]` descriptive rows for the spec table). It has **no price or stock
  column**. **The variant is the unit of sale** — `StoreProductVariant`
  (cascade delete with its product) is **one combination of option values**,
  carrying `optionValues` (`{ Size: "M", Colour: "Red" }`), a **required**
  `price Decimal(10,2)`, its own `stockQuantity`, an optional `sku` (unique
  within the store, service-checked case-insensitively — a packing slip must
  never be ambiguous), an optional `compareAtPrice` (strike-through MRP,
  kept above `price`), an optional `mediaId` → `StoreProductMedia` (the
  photo that shows this variant; `SetNull` when it is deleted; null = the
  cover — the cart and order snapshots prefer it), and a `name` that is
  **derived** from the values (joined `" / "` in type order → `"M / Red"`) and
  unique per product — which is what keeps `OrderItem.variantName`, the cart
  and every label render unchanged. **The variant set is any subset of the
  cartesian product** of the option types (at least one — a seller lists only
  what they sell), and it changes only as a set through
  `replaceProductOptions` (`PUT …/options`), which reconciles rows by `id` in
  one transaction (update in place → cart/order links survive; create the
  rest; delete the remainder) with a two-pass rename so label swaps cannot
  trip the unique constraint. Limits (`OPTION_LIMITS`): ≤ 3 types, ≤ 30
  values/type, ≤ 100 combinations, 40-char names/values, ≤ 30 spec rows.
  Values are strings only — deliberately **no unit system**. The pure logic
  (`variantLabel`, `cartesian`, `validateOptionMatrix`)
  lives in `productOptions.ts`, Prisma- and Zod-free, mirrored line-for-line
  on the frontend; the JSON columns are read through `resolveOptionTypes` /
  `resolveOptionValues` / `resolveSpecifications` (`resolveFooter` pattern,
  via the shared `parseRows`). Every product owns at least one variant: a
  product without options carries a single implicit one flagged `isDefault`,
  so there is exactly one place a price can live; `PUT …/options` with
  `optionTypes: []` demotes back to it (cheapest price, summed stock) and
  clears both JSON columns.
  Product-level `price` (cheapest), `priceMax`, `stockQuantity` (total) and
  `hasVariants` are **derived** in the service and are read-only; the public
  storefront never sees the default variant, so a simple product still arrives
  with `variants: []`.
  **Denormalised aggregates:** `StoreProduct` also stores `priceMin` /
  `priceMax` / `stockTotal`, maintained by `recomputeProductAggregates()`
  (`modules/stores/catalogSlug.ts`) on every variant mutation and on product
  create, mirroring the **sellable** view (active variants only). They exist
  because price lives on the *variant*, so without them the storefront could
  not sort or filter by price in SQL — it would have to load every product
  into memory, defeating pagination. `priceMin = null` means nothing is
  sellable, which is exactly the "hide from the storefront" condition the
  public queries filter on. The helper accepts a transaction client so it
  commits atomically with the variant change that triggered it.
  The mandatory category is what enforces the setup
  sequence: category first, then products. All three carry `isActive`
  (default true) — the enable/disable switch for the public storefront: a
  product is publicly visible only when it and its category chain are
  active (a disabled root hides its subcategories' products); disabling
  never touches the children's own flags. **Enabling a product requires at
  least one photo** (`400` otherwise): the photo cannot be demanded at create
  time — media is attached by product id, so it can only follow the product —
  so the invariant is enforced at the moment the product would become
  visible. Disabling is never blocked.
  A nullable `deliveryRule` JSON column carries the product's **delivery-area
  override** (`{ type: ALL | INCLUDE | EXCLUDE, pincodes }`, same shape as
  the store default in `Store.shipping.deliveryRule`); null = follow the
  store default, set = replace it for this product (`resolveProductDeliveryRule`
  never resolves garbage to ALL — that would silently widen delivery). The
  public product detail only says whether delivery is `restricted`;
  `GET /public/stores/:slug/delivery-check` answers for one pincode.
  A nullable `shippingOverride` JSON column (`{ type: FREE | FLAT, amount }`)
  is the same idea for the **shipping charge** — null = follow
  `Store.shipping.rate`, set = this product's own per-order rate
  (`resolveProductShippingOverride`, garbage → null, never FREE). A
  `codAvailable` boolean (default true) says whether **cash on delivery**
  may be chosen for an order containing the product; the effective answer
  (store switch AND product flag) is what the public detail returns and what
  placement enforces.
  Handled by the `storeCatalog.*` files in `modules/stores` (routes nested
  under `/stores/:id/…`, same ownership rules), with slug/aggregate helpers in
  `catalogSlug.ts` and the anonymous storefront surface in `publicStore.*`.
- **StoreBankAccount** — a seller **payout account** (cascade delete with its
  store; unique per store on `accountNumberHash + ifsc`; service caps at 5).
  Fields: holder name (hub characters only), account number (9–18 digits,
  **encrypted at rest** — see *Bank number encryption* below),
  `accountNumberHash` (keyed HMAC of the number, for lookups and
  uniqueness), IFSC, bank name, branch, optional UPI
  id and phone. Exactly **one per store is `isPrimary`** — the only account
  that receives payouts from UnieMax (first saved account is primary
  automatically; promoting one demotes the current primary in the same
  transaction — unless the current primary is VERIFIED and the new one is
  not, which sets `promoteWhenVerified` instead; deleting the primary never
  auto-promotes — payouts hold until one is picked).
  **Archive**: `archivedAt` is set instead of deleting when the seller
  removes an account that an `OrderPayout.payeeAccountId` names. The row keeps
  its full details for the money record. It is hidden from the seller, never
  primary, and not editable, checkable or verifiable; late check answers are
  dropped. A never-paid account is deleted for real. Adding the same
  number + IFSC again restores the row as a fresh, `PENDING` account (the
  unique index covers archived rows). Editing another account onto an
  archived row's details → `409`.
  **Bank number encryption**: `accountNumber` on this model and on
  `StoreBankAccountChange` is stored as `enc:v1:<base64 iv|tag|ciphertext>`
  (AES-256-GCM, `utils/bankCrypto.ts`, key `BANK_DATA_KEY`). A Prisma
  extension in `config/prisma.ts` seals it on every write (and sets
  `accountNumberHash`) and decrypts it on every read, nested reads included,
  so services handle plain numbers. Rule: **never filter on
  `accountNumber`**; filter on `accountNumberHash` (`bankNumberIndex()`).
  `prismaRaw` (unextended) is only for `bankNumberBackfill.ts`, which runs
  before the server listens and seals any plain-text row left. Other copies
  stay masked (payout snapshot, history: last 4). PaymentHub stores no full
  number either.
  **Verification**: `verificationStatus` (`PENDING`/`VERIFIED`/`FAILED`,
  default `PENDING`), `verificationMethod` (`THIRD_PARTY` = a PaymentHub
  bank check / `MANUAL` = an admin's decision), `verificationRef` (latest hub
  check id `vf_…`, indexed for the `verification.updated` webhook),
  `verifiedBy` (admin id, manual only), `verificationNote` (seller-visible only when `FAILED`; on any other status
  an internal admin note, nulled in the seller response),
  `verifiedAt`. The last check: `checkStatus` (enum **BankCheckStatus**
  `VALID`/`NEEDS_REVIEW`/`INVALID`/`RETRY_LATER`, plus our `UNAVAILABLE` =
  the check could not run), `checkReasonCode` (admin-only), `checkRegisteredName`,
  `checkNameMatch`, `checkedAt`. Handled by the `storeBank.*` files in
  `modules/stores` (owner routes under `/stores/:id/bank-accounts`); the
  check by `bankCheck.ts` (pure rules), `bankCheck.hub.ts` (the hub call +
  retries, no Prisma) and `bankCheck.service.ts` (saving answers, the admin
  "Verify with bank", the webhook).
- **StoreBankAccountChange** — new details for a **VERIFIED** payout account,
  held aside (cascade with the account): the same detail fields + its own
  `verificationRef` / `check*` fields, `status` (enum **BankChangeStatus**
  `OPEN`/`APPLIED`/`DISCARDED`/`SUPERSEDED`), `resolvedAt`. At most one
  `OPEN` per account (service-enforced). A VALID check copies it onto the
  account in one transaction; until then payouts stay on the verified
  details. Unverified accounts are edited in place instead.
- **StoreBankAccountEvent** — append-only payout-account history (cascade
  with the store; `accountId` has **no** FK so it outlives a deleted
  account): `action` (enum **BankEventAction**), `actor` (enum
  **BankEventActor** `SELLER`/`ADMIN`/`SYSTEM`) + `actorId`, `details`
  (masked JSON `{ holder, last4, ifsc, bankName, branch }` — never the full
  number), `checkStatus`, `note` (admin-only: reason code / manual note).
  Written by `storeBank.history.ts` in the same transaction as the change.
- **OtpPurpose `BANK_CHANGE`** — the step-up code for payout-bank changes,
  issued by the auth package's `requestActionCode` / `confirmActionCode`
  (`package/auth/customer/actionCode.ts`, exported from the facade): verified
  phone (SMS) first, else email; a wrong code is `403` (not `401`, which web
  clients answer with a session refresh + replay).
- **StoreProductMedia** — media attached to a store product (cascade delete):
  up to **20 IMAGEs + 1 VIDEO** (service-enforced), each holding a storage
  **object key** (never a URL), optional `altText` (accessibility) and
  `displayOrder`; a variant may point at one of the images as its own photo.
- **StoreProductVariantMedia** — a variant's **ordered photo list**
  (`variantId`, `mediaId`, `position`; PK `(variantId, mediaId)`, both FKs
  cascade). Many to many: one photo may show several variants, and the wizard
  writes the same list to every size of a colour. Position 0 is the main photo,
  mirrored in `StoreProductVariant.mediaId` (cart, orders, swatches read that).
  Written by the options PUT (`variants[].mediaIds`) and the variant PATCH
  (a single `mediaId` = a one-photo list). Deleting a photo removes it from
  every list and promotes the next photo to main. Photos no variant lists are
  "all colours" photos. Dropship copies rebuild each variant's list with the
  copied photo ids. (Replaced v1.106's per-photo `lookOption` / `lookValue`,
  migration `20261112140000_variant_photo_lists` copied them over.)
  The image with the lowest `displayOrder` is the product's
  **cover** — there is no separate cover flag to fall out of sync. Reordering
  rewrites the image orders 0..n-1; the video sits at a high order outside
  the image sequence. Owner endpoints under
  `/stores/:id/products/:productId/media` (upload/replace are multipart);
  the public listing sends only the cover, the product page the full gallery.
- **Banner** — a platform-wide promo banner on the **marketplace** homepage,
  managed by admins (`/admin/banners`) and read anonymously at
  `/public/banners`. Like `StoreBanner` it holds one `imageKey`
  (object key, never a URL), always **16:9** (shown as cards in a swipeable row, not one wide strip) — and a narrower
  `BannerLinkType` (NONE · STORE · URL): the marketplace homepage has no store
  context, so "a category" and "a product" would be ambiguous across stores.
  STORE holds a `Store.id` and resolves to that shop, reporting `missing`
  once it is unpublished, suspended or deleted. Max 10, module
  `modules/banners/`.
  This table **predates the multi-store platform and was dead** — it held a
  full `imageUrl` and a free `linkUrl` and nothing referenced it but the media
  audit's legacy scan. It was reshaped in place (both databases were empty)
  rather than left as clutter beside a near-identical new table.
- **StoreBanner** — an owner-managed promo banner on the storefront homepage
  (cascade delete), rendered as the `banners` section: an auto-advancing
  carousel when more than one is active. Max **10 per store**
  (service-enforced). Holds one `imageKey` — a storage **object key**, never a
  URL — always 16:5, which the storefront scales by width at every breakpoint
  (1920px → 600px tall, 390px → 122px), so there is no phone variant to keep in
  sync; a `title` that doubles as alt text and the admin row's label;
  `displayOrder`; and its own `isActive` — independent of the homepage
  section switch, so one banner can be retired between campaigns without
  hiding the strip.
  `linkType` (`StoreBannerLinkType`: NONE · CATEGORY · PRODUCT · URL) with
  `linkValue` holds the destination. CATEGORY/PRODUCT store the target's
  **id**, never a path, so the link survives a rename and degrades to unlinked
  (not a 404) once the target is deleted or deactivated; the service resolves
  ids to live slugs on read and validates on write that the target is in
  **this** store. URL is the only kind that leaves the site and must be
  `http(s)` — a `javascript:`/`data:` href in an owner-supplied field would
  run in every shopper's browser.
  **Relational, not a `Store.banners` JSON column** (unlike theme / homepage /
  footer): a banner owns uploaded files, and object keys need a lifecycle —
  delete the row, delete the object, and `auditMedia` must see the key column
  to know the object is still referenced. Module:
  `storeBanner.{schema,service,controller}.ts`; owner endpoints under
  `/stores/:id/banners` (create and image replace are multipart, every
  mutation answers with the full list; the image PUT takes no variant); the storefront reads the active subset
  through `listPublicBanners`, which the public `/home` payload embeds.
- **ProductGroup / ProductGroupMember** — a product **family**: separate
  `StoreProduct`s that are the same item on ONE axis ("Colour": Maroon /
  Blue / Tan), each keeping its own photos, price, offer, stock, variants and
  URL — the **"Other products"** mode of an option in the seller wizard,
  beside the typed mode whose values become variants. One `ProductGroup` per
  family (`storeId`, `optionName` for display, `optionKey` = trimmed
  lower-case, **immutable** — renaming the axis is a new family) and one
  `ProductGroupMember` per product (`value` = its position on the axis,
  `position` = the seller's order, and a copy of `optionKey`). Two uniques
  make the model self-policing: `[groupId, value]` (each colour once per
  family) and `[productId, optionKey]` (one family per axis per product). A
  product may be in several families on different axes; an axis is never
  both typed and a family on one product (service check in both
  `replaceProductOptions` and `replaceProductGroups`, since `optionTypes` is
  JSON) and `OPTION_LIMITS.types` counts both kinds. **Membership changes
  nothing about visibility**: every member is an ordinary product — listed,
  searchable, countable and buyable under `PUBLIC_PRODUCT_VISIBILITY` like
  any other; the family only appears as the swatch row on each member's
  page (the public product detail carries `groups`: members as listing
  cards + `value` + `isCurrent`). `replaceProductGroups` replaces the
  caller's whole membership set in one transaction (delete-all + recreate
  per family, so two members swapping values never hit the unique);
  `deleteProduct` dissolves a family left with one member; `copyProduct`
  makes a draft twin (shared details, never photos or variants) behind the
  wizard's "Create new product for this value". Owner routes:
  `/stores/:id/products/:productId/{groups,group-candidates,copy}`.
- **CustomerAddress** — the customer's **address book** (cascade delete
  with the customer; service caps at 10). Fields: optional `label`
  ("Home"/"Work"), name, phone, optional email, addressLine, pincode,
  state, country (default "India"). Exactly one per customer is
  `isPrimary` — the default checkout suggestion (first saved is primary
  automatically; promoting demotes the current one transactionally;
  deleting the primary promotes the oldest remaining — unlike payout
  accounts, an address book should always have a default). Module:
  `modules/addresses` behind `requireCustomer` at `/api/v1/addresses`;
  checkout reads the list as selectable suggestions.
- **Cart / CartLine** (+ **CartLineStatus** `ACTIVE | SAVED`) — the
  signed-in customer's **durable cart**: one `Cart` per customer (unique
  `customerId`, cascade delete), spanning every store they shop from.
  `CartLine` is one unit of sale — `cartId` + `storeId` + `productId` +
  `variantId` + `quantity` + `status`, unique on `(cartId, variantId)`.
  Design notes:
  - **The browser owns the cart; the server keeps it.** localStorage is the
    hot path (guests, instant taps, offline); this table is the durable copy
    that survives a new device or a cleared browser. The storefront mirrors
    its cart with `PUT /cart` and reconciles once at sign-in with
    `POST /cart/merge` (quantity-wise union, so signing in never costs an
    item and signing out and back in never doubles one).
  - **No money is read from it.** Prices/stock come from the live catalog on
    every read and checkout re-prices independently — a line is a reference,
    a quantity and an intent. `priceAtAdd` is written on create only and is
    for "cheaper since you added it" hints, never for charging.
  - **A line always points at a real variant** (the unit of sale), including
    a product's implicit `isDefault` one; the service maps that to/from the
    `variantId: null` the public API uses, so `(cartId, variantId)` is a
    true unique with no nullable caveat. Store/product ids are stored
    alongside because grouping by store and "how many carts hold this
    product" are what the table is read for.
  - **Extension points that need no migration:** `status` (save-for-later /
    wishlist), `Cart.metadata` (coupon code, gift note) and
    `CartLine.metadata` (gift wrap, engraving, subscription interval) —
    JSON like `Store.theme`. `@@index([updatedAt])` on `Cart` exists for
    abandoned-cart sweeps; `@@index([storeId])` for seller demand signals;
    `@@index([storeId, status, updatedAt])` for seller leads (a store's
    ACTIVE lines touched in the last 30 days — `modules/leads`). Every
    cart sync re-writes every line, so a line's `updatedAt` means "the
    shopper's cart was last synced", which leads read as last activity.
  - Deleting the store, product or variant cascades the line away: a cart
    line is a pointer at something buyable, and there is nothing to keep
    when that stops existing. Placing an order clears that store's lines
    (best-effort, after the placement fully succeeds), so the basket empties
    on every signed-in device. Module: `modules/cart` behind
    `requireCustomer` at `/api/v1/cart`.
- **WishlistItem** — a product the customer saved with the heart button.
  `customerId` + `productId` (unique together — one row per customer per
  product, not per variant) + `createdAt`; cascades from both sides; indexed
  on `productId` for a future "saved by N shoppers" count. Hidden products
  keep their row (the list omits them until visible again). Capped at 500
  per customer in the service. Module: `modules/wishlist` behind
  `requireCustomer` at `/api/v1/wishlist`.
- **OAuthAccount** — social identity linked to a Customer; unique on
  `(provider, providerAccountId)` (the provider's stable `sub`). Supports Google now,
  Apple later (enum value already present).
- **Bill** (`bills`) — a seller's bill (`modules/bills`): an order the
  SELLER fills in from the store's own products for a phone / in-shop
  customer, paid from a shared link `/b/{token}`. `number` (8 digits, unique
  across bills AND orders — the paid order reuses it when it can), `token`
  (unique, random, the link's secret), `customerName?` / `customerPhone`,
  `fulfilment` (DELIVERY, or PICKUP for a pickup-only store), `items` JSON
  line snapshots (`BillLine`: productId, variantId — null for a product
  without options — stockVariantId, names, sku, imageKey, unitPrice,
  quantity, lineTotal; money as strings), `subtotal`, `shippingCharge`,
  `discountType`/`discountValue` as entered + `discount` in rupees, `total`,
  `note`, `status` (`BillStatus`: OPEN → PAID | CANCELLED; EXPIRED is not
  stored — OPEN past `expiresAt` reads EXPIRED), `sharedAt` + `shares` JSON
  (`[{ at, via: WHATSAPP | COPY | SHARE }]` — the seller's taps, not the
  chat), `openedAt`, `paidAt`, `cancelledAt`, `orderId` (unique, the paid
  order). Prices are fixed at creation; an OPEN bill holds no stock and no
  order. `payWay` (`BillPayWay`: LINK default | OFFLINE — already paid to the
  seller), `offlineMode` (CASH | UPI | BANK | OTHER, text), `offlineRef`,
  `handedOver` (taken in the shop), `address` JSON (`{ address, pincode,
  state }`, OFFLINE delivery). Indexed `(storeId, createdAt)`, `(status, expiresAt)`.
  **Order** carries `source` (`OrderSource`: CHECKOUT default | BILL) and
  `billId` (indexed, not unique — a payment attempt whose window closed is
  cancelled and the next attempt is a new order), `offlineMode` (OFFLINE
  orders) and `paidByName` / `paidByPhone` (a bill order paid by someone other
  than its customer). `PaymentMethod` has `OFFLINE` (a seller's bill paid to
  the seller directly; never at checkout).
- **Order / OrderItem** — customer orders, placed **per store** at the
  storefront checkout (`modules/orders`; placement runs behind
  `requireCustomer` — only signed-in customers can order, and every order
  is attached to its account; browsing stays anonymous, and the
  confirmation lookup authenticates optionally — contact + delivery fields
  only for the buyer, redacted for anyone else. A guest's cart is anonymous too — it
  lives in their browser until they sign in; see **Cart / CartLine**).
  Order snapshots the store
  (`storeId` SetNull + `storeName`/`storeSlug`), fulfilment
  (`OrderFulfilment`: DELIVERY/PICKUP), the contact + delivery fields (all
  **nullable** — sellers choose what their checkout collects), an optional
  `billingAddress` JSON snapshot (null = same as delivery), a
  `customFields` JSON snapshot of the answers to the store's own questions
  (`[{ id, label, section, value }]`, checked by
  `orders/customFields.ts#collectCustomAnswers`; null = none), money
  (`subtotal`, `shippingCharge` + its customer-facing `shippingMethod`
  label + a `shippingBasis` JSON explaining the charge, `tax` and
  `discount` — reserved columns held at 0 until tax config and coupons
  exist — and `total`, the grand total = subtotal − discount + shipping +
  tax; **all computed server-side**, the same `priceOrder` the checkout
  quote runs), `paymentMethod` (ONLINE/COD/…),
  `paymentStatus`, `paymentRef` (Cashfree `cf_payment_id` once paid, or
  `"DEV-SIMULATED"` when the gateway keys are absent in dev), plus the
  gateway attempt fields `cfOrderId` (unique — the order id registered
  with Cashfree, `orderNumber` or `orderNumber~R<n>` on retries) and
  `paymentSessionId` (latest Cashfree session for the web SDK; see
  `docs/CASHFREE_PAYMENTS.md`), `paymentIntentId` (unique — the PaymentHub
  intent `pi_…` of the latest hub payment, how hub webhooks find the order;
  null until UnieMax creates payments through the hub), and `idempotencyKey` — the placement
  request's `Idempotency-Key` header, unique per `(customerId,
  idempotencyKey)`, so a retried/double-fired Place Order returns the order
  already created (a concurrent duplicate loses on the index and its whole
  transaction, stock decrement included, rolls back). Indexed as
  `(storeId, placedAt)` and `(customerId, placedAt)` — every order list is one
  store's or one buyer's orders newest-first — plus `status`, `paymentStatus`
  and `customerPhone`. `cancelOrder`'s guarded update matches the
  `paymentStatus` it read as well as the status, so a payment webhook landing
  mid-cancel turns into a 409 (the retry sees PAID and flags REFUNDED) rather
  than a cancelled-but-paid order. Items reference
  `StoreProduct`/`StoreProductVariant` (SetNull)
  and snapshot name/variant label/slug/cover `imageKey`/price, so history
  survives catalog edits and deletions. The variant label is the derived
  `"M / Red"` name — there is no per-dimension snapshot yet (a `variantOptions
  Json?` would be the addition if per-option analytics are ever wanted). Order creation re-prices every
  line from the live catalog, enforces the seller's payment (store switch
  AND every product's `codAvailable` for COD)/shipping/
  delivery-area (pincode)/
  checkout configs, and decrements variant stock with a **guarded
  `updateMany` inside the transaction** (concurrent orders can't oversell),
  recomputing product aggregates in the same transaction.
  **Seller order management** (owner-scoped under `/stores/:id/orders`):
  list (status/search filters, paginated), detail, `PATCH …/status`
  (forward-only lifecycle `PENDING → CONFIRMED → PACKED → SHIPPED →
  DELIVERED` — an online order enters at `PENDING` only once paid,
  from `AWAITING_PAYMENT`; jumps ahead allowed — pickup orders skip SHIPPED; each move
  stamps `confirmedAt`/`packedAt`/`shippedAt`/`deliveredAt`; delivering a
  COD order flips `paymentStatus` to PAID, and closes any parcel still on
  its way) and `POST …/cancel` (before SHIPPED, or once every parcel came
  back; stamps `cancelledAt` + optional `cancelReason`, **restores stock**
  transactionally — items that never shipped always, items that came back
  only when `restockReturned` says so — and recomputes aggregates,
  **terminates the Cashfree order** of an unpaid ONLINE order so the returned
  stock can't still be paid for, flips a PAID payment to REFUNDED and queues
  the refund in the same transaction — `queueRefund`, sent to PaymentHub
  right after commit). Every status
  change goes through ONE pair of helpers — `writeStatusChange` (the guarded
  write, inside the caller's transaction; COD → PAID on DELIVERED) and
  `announceStatusChange` (after commit: the customer message unless the
  caller sends its own, plus the `order.status` / `order.paid` events) — used
  by the status button and by parcels alike. The **buyer** can cancel
  too (`POST /public/stores/:slug/orders/:orderId/cancel`, `cancelMyOrder`) —
  only while `PENDING` and unpaid; it shares `restockItems`, sets
  `cancelledByCustomer` (so both sides are told who cancelled) and notifies
  the seller (`notifyCustomerCancelled`). Both mutations use a guarded
  `updateMany` re-checking the read status, so concurrent updates conflict
  (409) instead of double-applying. Order responses are shaped per audience
  (`shapeOrder(row, audience)`): the parcels' proof-of-delivery photo is the
  seller's (and admins'), the buyer sees courier + tracking, and anyone else
  on an order link gets tracking numbers nulled.
- **OrderAddressChange** (`order_address_changes`) — one correction of an
  order's delivery address after placement (`modules/orders/orderAddress.service.ts`,
  `PATCH /stores/:id/orders/:orderId/address`): `before` / `after` JSON
  snapshots `{ addressLine, pincode, state, country, answers[] }` (answers =
  the store's DELIVERY questions), `changedBy` (`OrderAddressEditor` SELLER |
  SUPPORT), `actorId`, `createdAt`. The order row holds the current address;
  these rows are never edited. Shaped into `addressChanges` for the seller
  audience only.
- **OrderShipment** (`order_shipments`) — one **parcel** of an order
  (`modules/orders/shipments.service.ts`; rules in
  [dropshipping/shipments](./dropshipping/shipments/context.md)):
  `carrierCode` (from `modules/orders/couriers.ts` — null for a typed
  "Other"), `carrier` (the name, snapshotted), optional `trackingNumber`,
  `trackingUrl` (only a link the seller pasted — no per-number links are
  guessed), `senderName` / `source` (`ShipmentSource` SELLER | PACKAGE) /
  `externalRef` for packages, `shippedAt` / `deliveredAt` / `returnedAt`,
  `expectedDeliveryAt` (`@db.Date`, a calendar day an admin types from the
  courier's estimate) + `expectedDeliveryVisible` (the admin's "Show to
  customer" tick — `shapeShipment` leaves the date out of the customer and
  public views until it is on),
  `restocked` (its returned items went back in stock on cancel) and an
  optional `podKey` (proof-of-delivery photo, media bucket under
  `pod/{storeId}/{orderId}/`, referenced by `npm run audit-media`). Each line
  that ships points at its parcel through **`OrderItem.shipmentId`**
  (SetNull). Sending takes everything not already on its way (never sent,
  or in a parcel that came back — "send again") under a guarded write that
  holds the order's row lock, so a cancel from another tab can't cross it;
  a parcel is delivered OR comes back, forward-only. When nothing is on its
  way and every item went out, the order becomes DELIVERED through
  `writeStatusChange`. Customer messages for parcels (shipped with the
  tracking, *"Tracking updated"*) are `notifyParcelShipped` /
  `notifyTrackingUpdated` in `orders.notifications.ts`, which HTML-escape
  every seller-typed value. **`OrderItem.fulfilledBy`** is an opaque tag a
  package sets in `order.placing` for a line another party ships (null = the
  store): the seller's send takes only untagged lines, the order becomes
  SHIPPED only once no line is left unsent, and the seller's status `PATCH`
  to SHIPPED / DELIVERED is refused (409) while tagged lines exist — the
  order moves on as their parcels do (`createPackageShipment`,
  `source: PACKAGE`, tracking number required).
- **OrderPayout** (`order_payouts`) — one payout to the seller for an order
  (an order can have several: a failed try and its retry, or a split).
  `method` `MANUAL | GATEWAY`; `status` `PENDING | PROCESSING | SUCCEEDED |
  FAILED | REVERSED | CANCELLED`; `amount` Decimal(10,2). Snapshots the
  store's primary bank account at the time (`payeeName/Bank/Ifsc/Last4`,
  `payeeAccountId` — last 4 digits only). MANUAL: `senderName`, `senderBank`,
  `senderLast4` (never a full number), `paidAt` + `paidAtTimeKnown` (India
  time; false = day only), `utr`, `notes`. GATEWAY: `gateway`, `hubPayoutId`
  (unique — webhooks find the row by it), `gatewayRef`, `hubRequest`,
  `hubResponse` (JSON), `failureReason`. `createdById` / `createdByEmail`
  (snapshot), `idempotencyKey` unique per order. `onDelete: Restrict` on the
  order — a financial record keeps its order.
- **OrderPayout** also has `duesDeducted` (COD dues settled by the payout
  instead of sent) and `ledgerStatus` (status the seller ledger last matched;
  the finance sweep syncs rows where it differs from `status`), `isAdvance`
  (paid before delivery) and `advanceOutcome` (enum **AdvanceOutcome**
  `SETTLED | DUES` — how an advance was cleared; null = not yet), and
  `policyVersionId` — the PolicyHub PYO-001 version in force (at delivery, or
  at creation for an advance); plain string, no FK; null = before PolicyHub
  (docs/policyhub §10).
- **Seller finance** (`finance.prisma`) — **FeeRule** (`fee_rules`, versioned,
  never edited), **OrderFinancials** (`order_financials`, one per order,
  `Order.financials`, Restrict), **SellerBalance** (`seller_balances`, per
  store, no FK so history outlives a deleted store) and **SellerLedgerEntry**
  (`seller_ledger_entries`, immutable, unique `idempotencyKey`). Enums
  `FeeKind`, `FeeScope`, `FeeBearer`, `LedgerBucket` (`PAYABLE | IN_PAYOUT |
  OWED | ADVANCE` — `seller_balances` has one column each), `LedgerEntryType`
  (incl. `ADVANCE_PAID | ADVANCE_SETTLED | ADVANCE_TO_DUES`). Field
  meanings and posting rules: [`docs/seller-finance/README.md`](./seller-finance/README.md).
- **OrderPayoutEvent** (`order_payout_events`) — append-only history of a
  payout: `fromStatus` (null on creation) → `toStatus`, `source` `ADMIN |
  HUB_RESPONSE | HUB_WEBHOOK`, `actorId/Email`, `note`, `hubEventId`,
  `payload` (the hub answer or webhook data as received).
- **OrderRefund** (`order_refunds`) — one refund of an online payment through
  PaymentHub: `orderId`, `amount`, `status` (`RefundStatus`: PENDING →
  SUCCEEDED | FAILED), `reason`, `intentId` (the paid hub intent, saved before
  the hub call), `hubRefundId` (unique), `gatewayRefundId`, `attempts`,
  `failureReason`, `requestedAt`, `processedAt`. Written by
  `payments/refunds.service.ts`: queued when a PAID order is cancelled or a
  payment lands on a cancelled order, sent with idempotency key
  `refund:<row id>`, settled by the hub's `refund.*` webhooks, retried by the
  payments job (5 tries, then FAILED + admin notification). An admin can start
  a FAILED one again (`retryFailedRefund` — a new row; audit action
  `order.refund.retry`).
- **Order.paidNotifiedAt** — when the "paid" follow-up (`afterOrderPaid`: the
  `order.paid` event + placed / refund messages) ran for a gateway order.
  Null on a PAID gateway order = it never finished; the payments job redoes it.
- **PaymentHubEvent** (`payment_hub_events`) — dedupe log for PaymentHub
  webhooks: `id` = the hub's event id, `type`, `receivedAt`, `processedAt`
  (set in the same transaction as the order update; null = reprocess on the
  hub's retry). UnieMax's only PaymentHub table — the hub's own tables live in
  schema `paymenthub` of the same database, which UnieMax's Prisma never
  lists and never touches (keep `paymenthub` out of `schemas`).
- **ShippingRule** — `FIXED` / `DISTRICT` / `STATE` / `FREE` with `priority`.
  **Legacy, unused**: shipping pricing lives in `Store.shipping.rate` +
  `StoreProduct.shippingOverride` (see `shippingRates.ts`); this table has no
  code path and is a candidate for removal.
- **Otp** — hashed verification code with `channel` (SMS/EMAIL), `destination`, `purpose`
  (LOGIN / LINK / EMAIL_VERIFY / PASSWORD_RESET / ORDER_PLACEMENT), optional `customerId`
  (account-bound codes), expiry + attempts.
- **StoreThemeTemplate** — a curated storefront palette a seller applies in one
  click (`name`, `description`, `isActive`, `displayOrder` + a `theme` JSON
  column holding the same five colors as `Store.theme`). Deliberately holds
  **colors and nothing else**, and there is **no relation to Store**: applying a
  template copies its colors onto the store, so editing, disabling or deleting
  one never changes a storefront, and a seller's customisation never writes
  back. Sellers see `isActive` rows only; `/admin/theme-templates` owns the
  full list. Seeded from real, well-configured stores (colors only) by
  `npm run seed-theme-templates`.
- **Banner** — home carousel.
- **Admin** — email + hashed password, roles (multi-admin ready).
- **AuthSession** — refresh-token session for `package/auth/core`. Domain-agnostic on purpose:
  opaque `principalId` + `principalType` (no FK), `refreshHash` (sha256, unique), `role`
  snapshot, `expiresAt`, `revokedAt`, `replacedById` (rotation chain), `userAgent`/`ip`.
- **PushSubscription** — one browser's Web Push registration.
  Domain-agnostic like `AuthSession`: opaque `principalId` +
  `principalType` (`ADMIN`/`CUSTOMER`), never a FK. `endpoint` is **unique** —
  the browser keeps it stable, which is what makes re-subscribing idempotent
  — plus the device's own `p256dh`/`auth` keys (they encrypt the payload, so
  the push service can't read it). `disabledAt` retires an endpoint the push
  service permanently rejected (404/410) or that failed `failureCount` ≥ 5
  times in a row; a returning endpoint clears both.
- **Notification** — the delivered-notification feed, so a recipient has a
  bell menu independent of whether a push reached a device. Same opaque
  principal. `kind` (`ORDER_PLACED`/`ORDER_STATUS`/`PAYMENT`/`STORE`/
  `ACCOUNT`/`ANNOUNCEMENT`), `title`, `body`, optional in-app `url` and `data`
  JSON, `readAt`. Indexed for the two queries that exist: the feed and the
  unread count. Seller-facing `url`s point at `/mystores/{slug}/…` (the store
  management prefix); admin-facing ones at the console's own `/stores/{id}`.
  Rows written before the seller prefix was renamed still carry `/stores/…`,
  which the storefront router forwards — a stored URL is a permanent record,
  so the *frontend* absorbs the rename rather than a migration rewriting
  history.
- **SupportTicket / SupportTicketMessage** — the seller↔platform
  conversation (`modules/support`). The ticket is owned by the `Customer`
  who raised it (cascade) and optionally points at the `Store` it is about
  (`SetNull` + a `storeName` snapshot, so a deleted store never takes the
  thread with it). Carries a quotable `ticketNumber` (unique,
  "TKT-MT66KRBQ-FDYR"), `subject`, `category`
  (`SupportTicketCategory`), `status` (`SupportTicketStatus` —
  OPEN/IN_PROGRESS/RESOLVED/CLOSED), `priority` (`SupportTicketPriority`,
  admin-set), `contactEmail`/`contactPhone` **snapshots** (an account's email
  can change; a ticket must stay answerable by the details actually given),
  and `lastMessageAt` — bumped by every message on either side, so the queue
  sorts by "who is waiting longest" without joining the message table.
  `recipient` (`SupportRecipient` — PLATFORM/STORE) says **who answers**, the
  one thing `storeId` cannot express: a seller writing *about* a store and a
  shopper writing *to* it both name the same store. Together the two columns
  separate all three flows with nothing to keep in sync.
  `SupportTicketMessage` is one post in the thread: `authorType` reuses
  `PrincipalType` (the same vocabulary as sessions and notifications) with an
  `authorName` snapshot, so a thread still reads correctly after an admin
  account is removed.
- **AdminAuditLog** — append-only record of every state-changing admin
  action. Nothing in the app updates or deletes a row, which is what keeps it
  trustworthy for an incident review. Holds `adminId` **plus a snapshot of
  `adminEmail`** (the trail outlives the account), a dotted `action`
  (`store.suspend`, `customer.block`…), `entityType`/`entityId`, free-form
  `meta` (previous value, reason, affected counts), `ip` and `userAgent`.
- **Store** additions: `suspendedAt` / `suspendedReason` — the admin
  moderation switch, independent of the owner's `isPublished` (see "The
  platform admin console"). `verifiedAt` / `verifiedBy` / `verifiedGstin` —
  **manual store verification**: an admin checked the GSTIN by hand
  (`setStoreVerification` in `adminStores.service.ts`; a store needs a GSTIN to
  be verified). `updateStoreProfile` clears all three when the GSTIN or
  business name changes. Verified stores rank first in `GET /public/stores`.
  `advancePayoutsAllowed` (default false) — an admin lets UnieMax pay this
  store before delivery (docs/seller-finance §9).
- **Customer** additions: `blockedAt` / `blockedReason` — set when an admin
  blocks the account; every sign-in strategy checks it and blocking revokes
  all sessions. `metaSellerSignupSentAt` — set when the Meta Conversions API
  `CompleteRegistration` event is delivered for this account (`modules/meta`),
  so a repeat sign-up call is idempotent for the lifetime of the account.

Enums: `OrderStatus` (`AWAITING_PAYMENT` first — online orders until paid),
`PaymentMethod`, `PaymentStatus`, `ShippingType`,
`OtpChannel`, `OtpPurpose`, `AuthProvider`, `AdminRole`, `StoreMediaType`,
`BankVerificationStatus`, `BankVerificationMethod`, `PrincipalType`,
`NotificationKind` (includes `SUPPORT`, `AFFILIATE`, `DROPSHIP`), `SupportRecipient`,
`SupportTicketStatus`, `SupportTicketCategory`, `SupportTicketPriority`.

**Affiliate marketing** (`prisma/schema/affiliate.prisma`, Postgres schema
`affiliate`, tables prefixed `affiliate_` plus `store_affiliates`; no
`@relation` crosses into `public` — core ids are plain indexed strings with a
display snapshot beside them):
- **AffiliateProgram** — one per store (`storeId` unique): `enabled`, default
  `commissionType` (`PERCENTAGE | FIXED`) + `commissionRate`, `attributionDays`
  (how long a click keeps earning, default 30), `holdDays` (return window
  after delivery before approval, default 7).
- **AffiliateProductRule** — per-product exception under a programme: switch a
  product off (`enabled`) or give it its own rate. No row = programme default.
- **Affiliate** — one per customer (`customerId` unique): `displayName`,
  `status` (`ACTIVE | SUSPENDED`). Never used as the customer id.
- **AffiliateInvitation** — seller → person: `token` (unique), name, email,
  optional negotiated rate, `status` (`PENDING | ACCEPTED | EXPIRED |
  CANCELLED`), `expiresAt`, `affiliateId` once accepted.
- **StoreAffiliate** — the partnership (`affiliateId + storeId` unique):
  `status` (`ACTIVE | PAUSED | REMOVED`), optional affiliate-specific rate,
  store name/slug snapshot.
- **AffiliateLink** — `token` (unique, the `/a/:token` part), optional product
  (id + name/slug snapshot), `channel`, `label`, `enabled`, `clickCount`.
- **AffiliateClick** — append-only click log (ip / UA / referer), pruned after
  `AFFILIATE_CLICK_RETENTION_DAYS`; the counter on the link survives.
- **AffiliateAttribution** — one per click: `token` (unique, what the browser
  carries), `expiresAt`, `orderId` (unique, set once an order used it).
- **AffiliateCommission** — one per **order line** (`orderItemId` unique) so a
  partial return reverses exactly one line: order/store/product snapshots,
  `lineTotal`, `commissionType`, `commissionRate`, `amount`, `status`
  (`PENDING | APPROVED | PAID | CANCELLED | REVERSED | REJECTED`), `maturesAt`,
  `approvedAt`, `paidAt`, `note`.
- **AffiliateFraudEvent** — recorded suspicion (`SELF_PURCHASE` today) for a
  human to review; nothing is punished automatically.

Core touch points: `Order.affiliateRef` (nullable opaque token from checkout)
and `NotificationKind.AFFILIATE`.

### PolicyHub (`prisma/schema/policy.prisma`, `policyhub` schema)

`Policy` (`policies`, unique `project + code`) → `PolicyVersion`
(`policy_versions`: `version` 1, 2, 3…, `DRAFT | PUBLISHED`, `body` with
`{{placeholders}}`, `settings` JSON, `effectiveFrom`, who created / published)
→ `PolicyEvent` (`policy_events`, append-only audit). Links use `(id, project)`
so the database refuses a version or event in another project. No relation to
any core model. Field-by-field: [`docs/policyhub/README.md`](./policyhub/README.md) §6.

### WhatsApp (`prisma/schema/whatsapp.prisma`, `public` schema)

Standalone — no relation to a core model. Ids are cuids like the rest of the
schema (not `BigInt`: it does not survive `JSON.stringify` into responses).
- **WaWebhookEvent** — every verified webhook body, verbatim (`payload` JSON) —
  the replay source.
- **WaContact** — keyed by Meta's digits-only `waId`; `name` (profile name),
  `optedOut` (STOP/UNSUBSCRIBE ↔ START), `marketingOptInAt` + `marketingOptInSource`
  (`import` | `admin` | `start` — marketing consent; cleared by STOP), `tags` (String[],
  GIN-indexed), `unreadCount`, `inboxState` (`WaInboxState`: `OPEN | DONE`; an inbound
  message reopens), `lastInboundAt` (opens the 24h window), `lastMessageAt` (either
  direction — orders the admin inbox; indexed).
- **WaMessage** — `direction` (`WaDirection`: `IN | OUT`; indexed with `createdAt`),
  `wamid` (unique; null only for a send Meta refused), `type`, `body`, `mediaId`,
  `templateName`, `lastStatus` (`accepted → sent → delivered → read`, or `failed`),
  `errorCode` / `errorTitle` / `errorDetails` (Meta's reason when failed), optional
  `campaignId` → **WaCampaign** (`SetNull` on delete), optional `automationKey`.
- **WaMessageStatus** — one row per `(wamid, status)` (unique — webhook retries
  are no-ops) with `recipientId`, `statusTimestamp` and Meta's error fields.
- **WaCampaign** — `name`, `templateName`, `languageCode`, `category`, `status`
  (`WaCampaignStatus`: `SCHEDULED | SENDING | PAUSED | COMPLETED | CANCELLED`;
  indexed with `scheduledAt`), `audience` + `mapping` (JSON, as sent), `requireOptIn`,
  `frequencyCapHours`, `scheduledAt` / `startedAt` / `finishedAt`, `createdBy`
  (admin id), counters `total` · `sent` · `skipped` · `failed`.
- **WaCampaignRecipient** — the send queue: one row per `(campaignId, waId)`
  (unique; `Cascade`), `name`, `bodyParams` / `buttonParams` (JSON string arrays,
  final values incl. tracking codes), `status` (`WaRecipientStatus`:
  `PENDING | SENDING | SENT | SKIPPED | FAILED`; indexed with `campaignId`), `note`
  (skip/fail reason), `messageId` → **WaMessage** (unique, `SetNull`), `processedAt`.
- **WaLink** — tracked link: `code` (id), `url`, optional `campaignId` (`Cascade`) and
  `waId`, `clicks`, `firstClickedAt`, `lastClickedAt`.
- **WaSegment** — saved audience: `name`, `definition` (JSON sellers/contacts filter).
- **WaAutomation** — keyed by registry `key`: `enabled`, `enabledAt`, `templateName`,
  `languageCode`, `mapping`, `config` (JSON), `updatedBy`.
- **WaAutomationRun** — one per `(automationKey, refKey)` (unique — the once-per-event
  guarantee): `waId`, `storeId`, `status` (`PENDING | SENT | SKIPPED | FAILED`), `note`,
  `messageId`; indexed by `(automationKey, createdAt)`.
- **WaQuickReply** — `title`, `body` for the inbox composer.

---

## Database & Prisma 7 Notes

- **Two connection URLs** (Supabase):
  - `DATABASE_URL` — pooled (PgBouncer, `:6543`, `?pgbouncer=true`). Used by the app at
    runtime via the pg **driver adapter**.
  - `DIRECT_URL` — direct (`:5432`). Used by the Prisma CLI for migrations.
- In Prisma 7 the schema `datasource` has **no `url`** — connection config lives in
  `prisma.config.ts` (migrations) and in the `PrismaClient({ adapter })` constructor
  (runtime). The client is generated into `src/generated/prisma` so it typechecks under
  the strict `rootDir`.
- **Formal migrations are adopted**: `prisma/migrations/0_init` is the
  baseline of the full schema (marked applied on the existing database via
  `prisma migrate resolve`). Workflow: edit `schema.prisma` → `npm run
  db:migrate` (dev — creates + applies a migration) → commit the migration
  folder → `npm run db:deploy` on production. `npm run db:status` shows
  pending migrations. `prisma db push` is no longer used.
- **Multi-file schema, four Postgres schemas.** `prisma.config.ts` points at the
  `prisma/schema/` folder; every model and enum carries `@@schema("public")`,
  `"affiliate"`, `"dropship"` or `"policyhub"` (Prisma's `multiSchema` — GA in
  Prisma 7, so the datasource lists `schemas = ["public", "affiliate",
  "dropship", "policyhub"]`). One generated client covers them all. The generator `output` is relative to the schema folder, hence
  `../../src/generated/prisma`.
- When `migrate dev` refuses because the dev database carries a migration the
  local folder does not (history drift), do **not** reset. Generate the exact
  delta instead — `prisma migrate diff --from-config-datasource --to-schema
  prisma/schema --script` — save it as a new migration folder, review it, and
  apply with `npm run db:deploy`. That is how `affiliate_v1` was created.

---

## NPM Scripts

| Script            | Purpose                                             |
| ----------------- | --------------------------------------------------- |
| `npm run dev`     | `tsx watch src/server.ts` (hot reload)              |
| `npm run build`   | `tsc` → `dist/`                                      |
| `npm start`       | `node dist/server.js`                               |
| `npm run typecheck` | `tsc --noEmit`                                    |
| `npm run db:check`  | Connectivity probe (`SELECT 1;` over `DIRECT_URL`) |
| `npm run db:migrate` | Create + apply a migration from schema changes (dev) |
| `npm run db:deploy` | Apply pending migrations (production deploys)      |
| `npm run db:status` | Show applied/pending migrations                    |
| `npm run create-admin -- <email> <pw> [name]` | Bootstrap/reset an admin account |
| `npm run push-keys` | Generate a VAPID key pair for Web Push (run once per environment) |
| `npm run seed-theme-templates` | Create the five starter store appearance templates — palettes (colors only) lifted from real configured stores, topped up from curated fallbacks. Idempotent; `-- --force` tops an existing table back up to five |
| `npm run seed-categories` | Seed the global category taxonomy (29 top-level + 125 sub) from `scripts/data/globalCategories.ts` — upserts by slug, idempotent, never deletes; fills `optionTemplates`/`specTemplates` from `scripts/data/categoryPresets.ts` only where never set; `-- --dry-run` reports without writing |
| `npm run audit-media` | List every S3 object and which DB rows reference it (logo/media/order-item keys + bucket-hosted legacy URLs); run per env, `-- --merge <other-env.json>` on the second run yields objects referenced by neither DB. Read-only unless `--delete-orphans --yes` on a merged run. Reports go to `migration-backups/` |
| `npm run optimize-media` | Bring stored images up to the upload rules and render their missing derived images — sized copies for all, link previews for covers (share images) and logos (store cards) (see Media storage). Dry run unless `-- --apply`; `--only=products,logos,store-banners,marketplace-banners`, `--limit=N`. Per environment; never deletes |
| `npm run test:unit` | Unit tests for pure logic (`test/unit/*.test.ts` via `tsx --test`) — no server or DB |
| `npx prisma generate` | Regenerate client after schema edits            |

**Environment files are layered, never edited to switch.** `config/loadEnv.ts`
resolves `mode = APP_ENV ?? NODE_ENV ?? "development"` and loads
`.env.<mode>` (wins) then `.env` (shared fallback). It is the **first import**
of every entrypoint — `server.ts`, `prisma.config.ts`, and the `scripts/` —
so the Prisma CLI always targets the same database the server would. The
`import "dotenv/config"` lines inside `package/*` stay as extraction-ready
fallbacks; they no-op once the loader has run. Invariant: a key lives in
either `.env` or a per-mode file, never both. `config/env.ts` prints
`env: mode=… NODE_ENV=… db=<host> web=…` at boot. On the server pm2 supplies
`APP_ENV=production` via `backend/ecosystem.config.cjs`.

Key env vars. App-level (`config/env.ts`): `DATABASE_URL`, `DIRECT_URL`, `CORS_ORIGIN`,
`TRUST_PROXY`, plus `HOST`/`PORT`/`LOG_LEVEL`, the platform support contact
`SUPPORT_EMAIL` / `SUPPORT_PHONE` / `SUPPORT_HOURS` (all defaulted to the live
UnieMax details, so no environment has to set them), and the Cashfree gateway set
`CASHFREE_APP_ID` / `CASHFREE_SECRET_KEY` / `CASHFREE_ENV`
(`sandbox`/`production`) / `CASHFREE_API_VERSION` (`2023-08-01`) /
`PUBLIC_API_URL` (webhook `notify_url` origin) — see
`docs/CASHFREE_PAYMENTS.md` — and the PaymentHub set: `PAYMENTHUB_WEBHOOK_SECRET`
(webhook signing secret, per environment; unset → that route answers 503),
`PAYMENTHUB_URL` + `PAYMENTHUB_API_KEY` (the matching hub and its key) and
`PAYMENTS_VIA_HUB` (`true` = new ONLINE orders pay through the hub; boot fails
if the set is incomplete or the key's mode doesn't fit the environment) and
`PAYMENTHUB_PAYOUTS_ENABLED` (`true` = admins can send seller payouts through
the hub; default `false` — manual payouts work either way).
Mail-level
(`package/mail/index.ts`): reuses `RESEND_API_KEY`/`EMAIL_FROM`, plus optional
`PUBLIC_WEB_URL` (storefront origin for deep links in order emails).
Push-level, parsed by `package/push/config.ts`: `VAPID_PUBLIC_KEY` /
`VAPID_PRIVATE_KEY` (both required for real delivery — without them a console
driver logs instead), optional `VAPID_SUBJECT` (contact URL/mailto) and
`PUSH_TTL_SECONDS` (86400). Generate the pair with `npm run push-keys`;
rotating it invalidates every existing browser subscription — see
`docs/PUSH_NOTIFICATIONS.md`.
**Production fail-fast guards** — with `NODE_ENV=production` the server
refuses to boot when: `DATABASE_URL`/`DIRECT_URL` missing, `CORS_ORIGIN="*"`,
`OTP_BYPASS=true`, `AUTH_COOKIE_SECURE=false`, `JWT_SECRET` shorter than 32
chars, `STORAGE_DRIVER` is not `s3`, or only one of the two Cashfree keys
is set. Auth-level, parsed by the package itself
(`package/auth/core/config/env.ts`): `JWT_SECRET` (required), `JWT_ACCESS_EXPIRES_IN`
(access TTL, `15m`), `JWT_ADMIN_EXPIRES_IN` / `JWT_CUSTOMER_EXPIRES_IN` (**refresh**
TTLs, `7d` / `30d`), `AUTH_COOKIE_SECURE` / `AUTH_COOKIE_SAMESITE` / `AUTH_COOKIE_DOMAIN`,
`OTP_LENGTH` / `OTP_TTL_MINUTES` / `OTP_MAX_ATTEMPTS` / `OTP_BYPASS` / `OTP_DEV_CODE`,
delivery providers `RESEND_API_KEY` / `EMAIL_FROM` (email) and
`MESSAGE_CENTRAL_CUSTOMER_ID` / `MESSAGE_CENTRAL_AUTH_TOKEN` /
`MESSAGE_CENTRAL_SEND_URL` / `MESSAGE_CENTRAL_VERIFY_URL` / `SMS_COUNTRY_CODE` (SMS
OTP), and `GOOGLE_CLIENT_ID` / `APPLE_CLIENT_ID` (for the real OAuth verifiers later).
Storage-level, parsed by `package/storage/config.ts`: `STORAGE_DRIVER`
(`local` default / `s3`), `AWS_REGION` / `AWS_ACCESS_KEY_ID` /
`AWS_SECRET_ACCESS_KEY`, `STORAGE_LOGO_BUCKET` / `STORAGE_MEDIA_BUCKET`
(required when `s3`), optional `STORAGE_LOGO_PREFIX` /
`STORAGE_MEDIA_PREFIX` (folder inside the bucket — lets both kinds share one
physical bucket; applied at the driver, never stored in DB keys), optional
`STORAGE_LOGO_PUBLIC_URL` /
`STORAGE_MEDIA_PUBLIC_URL` (CDN bases), `STORAGE_LOCAL_DIR` (`uploads`), and
the upload rules `MEDIA_MAX_IMAGE_MB` (5) / `MEDIA_MAX_VIDEO_MB` (50) /
`MEDIA_MAX_LOGO_MB` (2) / `MEDIA_IMAGE_TYPES` / `MEDIA_VIDEO_TYPES`. All read
from the same `.env`.

---

## Status & Roadmap

**Done:** base server, env/logging, Prisma wiring, error/response conventions, health
check, **Category** + **Product** APIs (public browse + admin CRUD), standalone
**`package/auth`** (access + rotating refresh tokens, DB-backed sessions, reuse detection,
**web-cookie + mobile-bearer** profiles, CSRF, provider-agnostic strategy layer) powering
**admin** (password) and **customer** (email+password · phone OTP) auth with
self-service profile/orders/verification/linking, with **real delivery providers** —
Resend (email) and Message Central (SMS), each with a console fallback when
credentials are absent. Google sign-in is **disabled** (no verifier registered). All
verified end-to-end.

Also done: **affiliate marketing** — `package/affiliate` (seller programmes,
email invitations, partner short links, click attribution, per-line
commissions with delivery + hold-period approval, admin oversight) on its own
`affiliate` Postgres schema, driven by the new `package/events` bus. Payout
of `APPROVED` commissions waits for the platform ledger. See
`docs/AFFILIATE.md`.

Also done: **WhatsApp Cloud API** (`modules/whatsapp`) — HMAC-verified webhook
(contacts, inbound messages, opt-out keywords, delivery statuses), admin
template/text/media sends with the 24h window and a dev recipient allowlist,
marketing campaigns (audiences from live seller data, per-person mappings,
consent and frequency rules, scheduling, a restart-safe queue, tracked links,
retargeting, CSV export), seller automations, and the inbox (unread, done,
tags, quick replies, linked seller/customer). Off unless `WA_ENABLED`.

Also done: **marketplace discovery** (`modules/discovery` + the public store
index in `modules/stores`) powering the marketplace homepage —
`GET /public/stores` (stores with ≥ 2 photographed products, ranked in
`rankListedStores` — rules in API.md), `GET /public/search` (grouped stores/categories/products;
capped per group; category/product hits carry their owning store) and
`GET /public/stats` (60 s in-process cache). All three reuse the storefront's
exported `PUBLIC_PRODUCT_VISIBILITY` rule (`publicStore.service.ts`), so
discovery can never surface what a store page would hide.

Also done: **global category pages** — `modules/discovery/browse.service.ts`
serves `GET /public/browse` (every taxonomy node with something in it) and
`GET /public/browse/:slug` (one `/c/{slug}` landing page), aggregating
products across every published store through `StoreProduct.globalCategoryId`.
This is the platform's only surface addressed by a *kind of product* rather
than by a shop, and so the only one that can rank for a category term:
everything else lives at `/store/{slug}/…`, which is right for shopping and
useless for search, since nobody googles a shop they have never heard of.
Branch matching (the node **and** its descendants) comes from
`getCategoryBranch` in `category/categoryTree.ts`, resolved out of that
module's in-memory taxonomy cache — a recursive CTE per page view would be
the one expensive thing on an otherwise cheap page.

Also done: **SEO** — `modules/seo`: XML sitemaps under `/api/v1/public`
and **page shells**, root-level `GET /`, `GET /sell`, `GET /store/*` and
`GET /c/*` that serve the built `index.html` with that page's head written in
(absolute URLs) and a real `404` for a dead slug (nginx forwards those paths
here). Both reuse the public
visibility predicates. Design, per-page rules, failure modes, caching and the
roadmap: [`SEO.md`](./SEO.md); contracts: `API.md` → Sitemaps / Page shells.

Also done: **orders** — `modules/orders` places per-store orders from the
storefront checkout (**signed-in customers only** — placement runs behind
`requireCustomer`; guests browse and fill a cart but must sign in to
order), re-pricing from the live catalog,
enforcing the seller's payment/shipping/checkout-field configs, quoting
shipping (`shippingRates.ts` — store flat rate / free / free-above, product
overrides, per-product COD) and
decrementing stock transactionally. `POST …/orders/quote` serves the
checkout's price summary from the very same pricing functions, so the
client never computes money. COD is live end-to-end; ONLINE payment
runs through **Cashfree** (`modules/payments` — session on placement,
HMAC-verified webhook, reconcile fallback — on page visit and every 10
minutes for ONLINE orders 5 min – 48 h old still unpaid (`payments.jobs.ts`,
settle-only: it never cancels or releases stock; cancelled orders are watched
for 3 h; a paid order with no `paidNotifiedAt` gets its follow-up run again) —,
pay/retry endpoint;
a gateway order is born **`AWAITING_PAYMENT`** — hidden from the seller
(`SELLER_VISIBLE` in `orders.service.ts` filters every seller list, count,
detail and action) — and becomes `PENDING` in the same transaction as the
PAID flip (`releaseToSeller`); one still unpaid 60 min after placing is
cancelled by the same job (`expireUnpaidOrder`: last gateway check, then the
normal cancel — stock back, checkout closed, silent, reason "Payment not
completed"). `writeStatusChange` and the parcel send refuse any online order
not `PAID`; see
`docs/CASHFREE_PAYMENTS.md`) when the gateway keys are configured, and
falls back to the dev **simulation** (`paymentRef: "DEV-SIMULATED"`) /
production 503 without them. The module also serves
the anonymous confirmation lookup, the customer's order history
(`GET /orders`), the per-store **seller dashboard**
(`GET /stores/:id/dashboard` — today's/pipeline counters, revenue, latest
orders) and **seller order management** (`/stores/:id/orders` —
list/detail, forward-only status progression with lifecycle stamps, and
pre-shipment cancellation with transactional stock restore). **Order
emails** (`orders.notifications.ts` over `package/mail`) fire-and-forget on
placement (customer confirmation + seller alert) and on Confirmed /
Shipped / Delivered / Cancelled (customer) — a mail failure never fails
the order flow.

Also done: the **platform admin console** (`modules/admin`, behind
`requireAdmin`) — one-request dashboard (totals, today, per-day series, order
pipeline, payment split, top stores/products, low stock, integration health),
store + seller oversight with **suspension**, customer oversight with
**blocking** (revokes every session), platform-wide order and payment views,
seller-catalog oversight with a **hide/restore** moderation switch, **manual
payout-account verification**, **seller payouts** per order (manual records
now; PaymentHub payouts built but switched off until the hub offers them —
`modules/payouts`), **seller finance** — versioned platform / gateway fee %,
per-order fee snapshots and a per-store ledger with COD dues deducted from
payouts and **advance payouts** before delivery for trusted stores
(`modules/finance`, docs/seller-finance/), an append-only **audit trail** of every admin
write, and SUPER_ADMIN-only **admin-account management** (create / role /
deactivate / password reset, each revoking that admin's sessions). Verified
end to end against the live database.

Also done: **notifications + Web Push** — `package/push` (VAPID, `web-push`,
console fallback) under `modules/notifications` (feed, per-device
subscriptions, `notify()`/`notifyAdmins()` dispatch, admin broadcast).
Order placement and every status change now fire email **and** push from the
same function; store suspension, product moderation and payout verification
notify the seller. Full reference: `docs/PUSH_NOTIFICATIONS.md`.

Also done: **support tickets** — `modules/support` covers all three
conversations the product has, over one table:

1. **Shopper → UnieMax** from the account menu's Help & Support.
2. **Seller → UnieMax** from their store's UnieMax Support section.
3. **Shopper → the shop they buy from**, raised at
   `/store/{slug}/support` and answered by the owner in that store's
   Customer Support section.

`recipient` + `storeId` separate them; the console answers (1) and (2) from
one queue filterable by audience and never sees (3). Every message and status
change notifies the other side over the existing feed + Web Push, and every
admin write lands in the audit trail.

**Not yet (hooks in place):**
1. **Partial refunds** — a refund is always the whole order total, started
   by a cancel (`payments/refunds.service.ts`). Orders paid straight through
   Cashfree (before PaymentHub) are still refunded by hand.
2. Shipping beyond the MVP rates (weight bands, courier APIs, state-level
   delivery restriction — pincode areas and flat/free/free-above rates with
   product overrides are DONE, see `deliveryRules.ts` / `shippingRates.ts`),
   tax configuration and coupons (the `Order.tax` / `Order.discount`
   columns exist and are held at 0), Inventory alerts, Banners.
3. OAuth verification: Google (verifier currently unregistered — endpoints return 400)
   and Apple Sign-In. Email (Resend) + SMS (Message Central) delivery are DONE;
   adapters slot into `package/auth/providers/` — see
   [`backend/docs/PACKAGE_AUTH.md`](../backend/docs/PACKAGE_AUTH.md).
4. (Media storage is DONE —
   `package/storage` with S3 + local drivers powers store logos and product
   images/videos; switch to S3 via `STORAGE_DRIVER=s3` + bucket env vars.
   Payments provider is DONE — Cashfree, `modules/payments`.)
5. Socket.IO real-time layer.
6. Formal Prisma migrations for production.
