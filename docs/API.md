# API Reference — White-Label E-Commerce Platform

> Version 1 (`/api/v1`). See [BACKEND_CONTEXT.md](./BACKEND_CONTEXT.md) for
> architecture and conventions.

**Base URL (dev):** `http://localhost:4000`

## Conventions

- **Success:** `{ "success": true, "data": … }`
- **List:** `{ "success": true, "data": [ … ], "meta": { total, page, pageSize, totalPages } }`
- **Error:** `{ "success": false, "statusCode", "error", "message", "issues"? }`

| Status | When                                                        |
| ------ | ----------------------------------------------------------- |
| 200    | OK                                                          |
| 201    | Created                                                     |
| 400    | Bad request / bad foreign key                               |
| 404    | Not found                                                   |
| 409    | Conflict (duplicate `sku`/`slug`, delete guard)             |
| 422    | Validation failed (`issues[]` has field-level detail)       |
| 429    | Rate-limited — per-IP 300/min globally; stricter on code-sending (5 / 5 min), login/verify (10/min) and order placement (10/min). Password logins also cool down **per account**: 10 failures for one email in 15 min → 429 for 15 min from any IP |
| 500    | Server error                                                |

**Auth:** short-lived **access token** (JWT) + long-lived **refresh token** (opaque,
DB-backed, rotating), issued by the standalone `package/auth` module. Two principal kinds,
distinguished by a `type` claim (`admin` / `customer`).

Each login comes in **two client profiles**:
- **Web** (`/web/*`) → tokens delivered as **httpOnly cookies** plus a readable
  CSRF cookie. State-changing cookie calls (e.g. `/web/refresh`) require that
  cookie's value echoed in an `X-CSRF-Token` header (double-submit). CORS is
  credentialed; the browser sends cookies automatically.

  **Every cookie-authenticated mutation requires it too** — any
  non-`GET`/`HEAD`/`OPTIONS` request under `/api/v1/admin/**` without a
  matching `um_admin_csrf` cookie and `X-CSRF-Token` header, and any
  customer-guarded (🔒 customer) one without a matching `csrf_token` cookie and
  header, gets `403 "Invalid or missing CSRF token"`. `SameSite=Lax`
  already stops a cross-site page from making such a request; this is the
  second layer, so a future cookie-policy change cannot silently become the
  only one. Requests authenticated with an `Authorization: Bearer` header are
  exempt: a browser never attaches that automatically, so they are not exposed
  to CSRF in the first place.

  **Cookie names are namespaced per principal**, because the storefront and the
  admin console share one origin and a browser keys cookies by
  `(name, domain, path)` — the port is *not* part of that key, so a shared name
  would let one login evict the other's session:

  | Principal | Access | Refresh | CSRF | Token path |
  | --------- | ------ | ------- | ---- | ---------- |
  | customer  | `access_token` | `refresh_token` | `csrf_token` | `/` |
  | admin     | `um_admin_access` | `um_admin_refresh` | `um_admin_csrf` | `/api/v1/admin` |

  Both sessions can therefore be live in the same browser, and signing out of
  one never touches the other. The CSRF cookie stays at `/` for both (a page at
  `/admin` cannot read a cookie scoped to `/api/v1/admin`); it is isolated by
  name, which is sufficient — it is not a credential.
- **Mobile** (`/mobile/*`) → tokens returned in the JSON body
  (`accessToken`, `refreshToken`, `expiresIn`); the app sends
  `Authorization: Bearer <accessToken>`.

Guards accept the access token from **either** the Bearer header or the cookie. A
customer token on an admin route (or vice-versa) returns `403`; missing/invalid/expired
→ `401`. The access **cookie** outlives its JWT (it carries the refresh cookie's
`maxAge`), so an expired token still reaches the server and fails as `401 Invalid or
expired token` — the web client answers any 401 with one silent `/web/refresh` and a
replay. When a **rotated** (already-used) refresh token is presented, every session for
that principal is revoked (theft defence) — except within **30 s** of that rotation,
when the presenter is taken for a sibling tab of the same browser and is rotated
forward from the successor session instead. Public browse endpoints need no token and
only ever return active data; **placing an order requires a customer token** (guests
browse and fill a cart, but must sign in to order).

**Session endpoints** (same shape on both auth surfaces; `{surface}` = `auth` for
customers, `admin/auth` for admins):
| Endpoint                              | Purpose                                       |
| ------------------------------------- | --------------------------------------------- |
| `POST /{surface}/web/refresh`         | Rotate via refresh **cookie** (needs CSRF)    |
| `POST /{surface}/web/logout`          | Revoke this session, clear cookies            |
| `POST /{surface}/web/logout-all` 🔒    | Revoke all of this principal's sessions       |
| `POST /{surface}/mobile/refresh`      | Rotate via `{ refreshToken }` in body         |
| `POST /{surface}/mobile/logout`       | Revoke `{ refreshToken }`                      |
| `POST /{surface}/mobile/logout-all` 🔒 | Revoke all of this principal's sessions       |

---

## Health

### `GET /health`
Liveness/readiness probe (no `/api/v1` prefix). Not wrapped in the envelope.
```json
{ "status": "ok", "uptime": 12.34, "timestamp": "2026-07-13T02:22:07.318Z" }
```

---

## Customer Auth (`/api/v1/auth`)

Customers browse as **guests**; an account is needed to place orders and for their
own profile/orders. Three sign-in methods (see
[`backend/docs/PACKAGE_AUTH.md`](../backend/docs/PACKAGE_AUTH.md) for the architecture):

| Method | Endpoints | Notes |
| ------ | --------- | ----- |
| **Email + password** (primary) | `/register/request` → `/{web,mobile}/register/verify` · `/{web,mobile}/login` | **verify-first** — the account is created only after the emailed code is confirmed |
| **Google Sign-In** | `/{web,mobile}/google` | **disabled** — no verifier registered; both endpoints return `400 "GOOGLE sign-in is not enabled"` |
| **Mobile number + OTP** | `/otp/request` → `/{web,mobile}/otp/verify` | **sign in or sign up** — a linked number signs in to its account; a number nobody owns gets a new phone-only account (no email, no password) on first verify |

Apple Sign-In is planned (same shape as Google). Email and phone are each unique to
one account. Every login method returns the same `customer` object (includes
`hasPassword`, never the hash) and delivers tokens per profile (web cookies / mobile
JSON body).

> **Email codes are real** — delivered via Resend; they are never echoed in responses
> and there is no bypass. **SMS codes are provider-managed** — Message Central
> generates, delivers, and validates them once its credentials are set in `.env`.
> Without credentials a console fallback issues a local code (echoed as `devCode`
> in non-production responses); `OTP_BYPASS=true` would instead accept the fixed
> `OTP_DEV_CODE` (**`123456`**).
>
> Every code-sending endpoint (`register/request`, `otp/request`, `password/forgot`,
> `me/link/request`) answers **`429`** — `"Please wait N seconds before requesting
> another code."` — when a code went to the same destination for the same purpose
> less than 30 seconds ago. A code allows `OTP_MAX_ATTEMPTS` wrong guesses in total,
> concurrent requests included, and can be redeemed once.

### `POST /api/v1/auth/register/request` → `201`
```jsonc
{ "email": "ravi@example.com", "password": "Passw0rd123", "name": "Ravi" }  // name optional
```
Step 1 of **verify-first registration**: validates the whole form (password ≥ 8 chars —
errors surface before any code is sent), checks the email is free (`409` if registered),
and emails a verification code (via Resend). **No account is created yet**, and the code
is never included in the response.
```jsonc
{ "success": true, "data": { "channel": "EMAIL", "destination": "ravi@example.com",
                             "expiresInMinutes": 5 } }
```
`502` if the email could not be sent.

### `POST /api/v1/auth/web/register/verify`  ·  `POST /api/v1/auth/mobile/register/verify` → `201`
```jsonc
{ "email": "ravi@example.com", "password": "Passw0rd123", "name": "Ravi", "code": "123456" }
```
Step 2: consumes the code and **creates the account** (email pre-verified) + signs the
customer in (cookies on web; tokens in body on mobile):
```jsonc
{ "success": true, "data": { "customer": { …, "emailVerifiedAt": "…", "hasPassword": true },
                             "isNewUser": true } }
```
`401` on a wrong/expired code; `409` if the email was claimed in the meantime.

### `POST /api/v1/auth/web/login`  ·  `POST /api/v1/auth/mobile/login`
```jsonc
{ "email": "ravi@example.com", "password": "Passw0rd123" }
```
`401` on bad credentials — same message whether the email is unknown, the password is
wrong, or the account has no password (social/OTP-only). `429` for 15 min after 10
failures for the same email within 15 min, from any IP (unknown emails count too).

### `POST /api/v1/auth/password/forgot` → `201`
```jsonc
{ "email": "ravi@example.com" }
```
Always reports success (no account enumeration); a reset code is emailed only when the
address belongs to an account. The code appears only in that email.

### `POST /api/v1/auth/password/reset`
```jsonc
{ "email": "ravi@example.com", "code": "123456", "newPassword": "NewPassw0rd" }
```
Sets the new password and **revokes every session** for the account. `401` on a bad code.

### `POST /api/v1/auth/web/google`  ·  `POST /api/v1/auth/mobile/google`
```jsonc
{ "idToken": "<Google ID token>" }
```
Resolution: already-linked Google account → sign in; else a customer owning the
(Google-verified) email → Google gets linked to them; else a new customer is created
with the email pre-verified. Response is `{ customer, isNewUser }` + tokens per profile.
`401` on an invalid token.
> **Disabled for now:** the provider registry has **no Google verifier registered**
> (`providers/index.ts` — the mock verifier file exists but is unplugged), so both
> endpoints currently answer **`400 "GOOGLE sign-in is not enabled"`**. Enabling it =
> registering a verifier (real verification: google-auth-library + `GOOGLE_CLIENT_ID`).

### `POST /api/v1/auth/otp/request` → `201`
```jsonc
{ "phone": "9876543210" }
```
Works for any number — linked or new. Nothing is created here; a new number becomes
an account only when its code is verified. `429` if a code for this number is already in flight (Message Central); `502` if the
SMS service fails.
```jsonc
{ "success": true, "data": { "channel": "SMS", "destination": "9876543210",
                             "expiresInMinutes": 5 } }   // devCode only on the dev fallback
```

### `POST /api/v1/auth/web/otp/verify`  ·  `POST /api/v1/auth/mobile/otp/verify`
```jsonc
{ "phone": "9876543210", "code": "123456" }
```
Verifies the code and signs in the account that owns the phone (re-stamps
`phoneVerifiedAt`). If no account owns it, creates a phone-only customer (phone
verified, no email, no password) and signs it in with `isNewUser: true`. `401` on
wrong/expired code or after `OTP_MAX_ATTEMPTS` failures.

### `GET /api/v1/auth/me` 🔒 customer
The logged-in customer's profile (includes `hasPassword`).

### `PATCH /api/v1/auth/me` 🔒 customer
```jsonc
{ "name": "Ravi", "altPhone": "9123456780", "avatarUrl": "https://…" }   // all optional
```
Only `name` / `altPhone` / `avatarUrl` are editable here. Email and phone are **login
identifiers** and can only be changed via the verified linking flow below.

### `GET /api/v1/auth/me/orders` 🔒 customer
The customer's own orders (most recent first), each with its line items.

### `POST /api/v1/auth/me/password/code` 🔒 customer → `201`
Body `{}`. Emails a code (purpose `PASSWORD_RESET`, bound to this customer) to the
account's **own** email. `400` if the account has no email (a password signs in with
the email — link one first). Same response shape as other code sends.

### `POST /api/v1/auth/me/password` 🔒 customer
```jsonc
{ "currentPassword": "old…", "newPassword": "new…" }   // change
{ "code": "531542", "newPassword": "new…" }            // set first / forgot current
```
Proof is **either** `currentPassword` **or** `code` (from `/me/password/code`), never
both (`400`). An account with no password yet **must** send `code` (`400` otherwise) —
a signed-in session alone never sets a password. `401` if `currentPassword` is wrong or
the code is invalid/expired. `400` if the account has no email.
Every **other** session is revoked (a leaked password must not leave stolen sessions
alive); the session that made the change stays signed in. Response:
`{ "passwordChanged": true, "revokedSessions": 2 }`.

### Account linking 🔒 customer
Add the *other* identifier to your account, verified by a code to the new identifier.
This is how an email account adds a mobile number for OTP sign-in, or a phone-only
account adds an email.
There is no separate post-register email-verify flow — emails are verified **before**
the account is created.

**`POST /api/v1/auth/me/link/request`** → `201`
```jsonc
{ "phone": "9876500011" }   // OR { "email": "…" } — the identifier you don't have yet
```
`409` if that email/phone is already linked to another account (or already on yours).

**`POST /api/v1/auth/me/link/verify`**
```jsonc
{ "phone": "9876500011", "code": "531542" }
```
On success the identifier is set + marked verified on your account. `409` if it was
claimed by another account in the meantime.

---

## Admin Auth (`/api/v1/admin/auth`)

### `POST /api/v1/admin/auth/web/login`  ·  `POST /api/v1/admin/auth/mobile/login`
```jsonc
{ "email": "you@example.com", "password": "…" }
```
Verifies credentials, then delivers per profile:
```jsonc
// web  → Set-Cookie: um_admin_access, um_admin_refresh, um_admin_csrf
{ "success": true, "data": { "admin": { id, email, name, role, … } } }
// mobile
{ "success": true, "data": { "admin": { id, email, name, role, … },
    "accessToken": "…", "refreshToken": "…", "expiresIn": "15m" } }
```
`401` on bad credentials (same message whether email or password is wrong). `429` for
15 min after 10 failures for the same email within 15 min, from any IP.

### `GET /api/v1/admin/auth/me` 🔒 admin
The logged-in admin's profile.

> **Bootstrap the first admin** (no signup endpoint by design):
> `npm run create-admin -- <email> <password> ["Full Name"]`

---

## Customer Stores — `/api/v1/stores` 🔒 customer

A customer account can own multiple stores; every endpoint is scoped to the
signed-in customer (someone else's store id → `404`, never `403`). Lists are
small, so no pagination. The `:id` param accepts the store's **id or slug**
interchangeably.

> **These endpoints exist twice.** Everything in this section is also served at
> `/api/v1/admin/manage/stores/**` 🔒 admin, from the same handlers, so platform
> support can fix a seller's shop on request. Identical request and response
> shapes; the only difference is that an admin resolves any store rather than
> only their own. Three groups are **not** served there — `GET`/`POST
> /api/v1/stores`, the payout bank accounts and the support inboxes — and every
> write through that mount is audited. See
> [Store management as an admin](#store-management-as-an-admin-apiv1adminmanagestores--admin).

### `GET /api/v1/stores`
The customer's stores, oldest first. Each: `{ id, name, slug, logoUrl, theme,
homepage, footer, profile, readiness, isPublished, createdAt, updatedAt }`.
`profile` is the business identity (see `PATCH …/profile`) and `readiness` the
setup evaluation (see **Store readiness** below), both always returned
resolved on every store response. `theme` is the Appearance JSON
(`backgroundColor`, `primaryColor`, plus nullable `secondaryColor` —
links/prices/highlights —, `surfaceColor` — cards/panels — and
`buttonTextColor` — text on CTA buttons; `null` means Auto: secondary
follows primary, surface derives from the background, button text is
white/black by the primary's luminance).
`homepage` is the
storefront section list — an **ordered** array of `{ key, enabled }` over
`banners`, `categories`, `featured`, `newArrivals`, `bestSellers`,
`categoryRows`, `catalog` (default: that order, all enabled). `slug` is auto-generated from the name
(unique, stable across renames) and forms the store's public URL;
`isPublished` (default `false`) gates the public page. `footer` is the
storefront footer configuration (see `PATCH …/footer` below), always returned
resolved to its complete shape.

### `POST /api/v1/stores` (multipart) → `201`
Two parts, **both required**: a text field `name` (1–60 chars) and a `file`
part carrying the logo (image; validated against the `logo` rule of
`GET /public/media-config`). Missing file → `400`, oversized → `413`,
unsupported type → `400`.

The store is created with the default theme, an auto-generated unique `slug`,
and `isPublished: false`. A store never exists without a logo: if storing the
object fails, the new row is rolled back.

The `profile` is **seeded from the owner's account** — `sellerName` plus the
account's **verified** `phone` and `email`, so the onboarding wizard's next
step opens pre-filled and nothing already verified is asked for twice. An
unverified channel is seeded as `null` rather than copied, because the
contact fields only accept verified identifiers (see `PATCH …/profile`);
seeding an unverified value would pre-fill something its own save rejects.

### Store readiness

Every store response carries a `readiness` object: the server's evaluation of
what the store still needs, computed from **one requirement registry**
(`modules/stores/storeReadiness.ts`) that also enforces the gates below. The
client renders its setup checklist from exactly what the server would reject
on, so the two can never disagree.

```jsonc
{
  "steps": [                          // registry order; wizard steps first
    { "key": "business",              // store · business · catalog ·
                                      //   address · tax · payout
      "title": "Business & contact",
      "blurb": "Who is selling, and how we reach you about orders.",
      "wizard": true,                 // a numbered Create Store step
                                      //   (only `store` and `business` are)
      "href": "business",             // relative to /mystores/:slug
      "stepNumber": 2,                // 1-based; null for checklist-only steps
      "requirements": [
        { "key": "business.phone", "label": "Contact phone number",
          "step": "business", "gates": ["PUBLISH"], "met": false }
      ],
      "complete": false, "metCount": 3, "totalCount": 4 }
  ],
  "gates": {
    "PUBLISH":        { "gate": "PUBLISH", "allowed": false,
                        "blockers": ["Contact phone number", "At least one live product"],
                        "blockerKeys": ["business.phone", "catalog.product"] },
    "PAYOUT_SETUP":   { "gate": "PAYOUT_SETUP", "allowed": false,
                        "blockers": ["Business address"],
                        "blockerKeys": ["address.business"] },
    "ONLINE_PAYMENT": { "gate": "ONLINE_PAYMENT", "allowed": false,
                        "blockers": ["Primary payout bank account"],
                        "blockerKeys": ["payout.bankAccount"] },
    "PICKUP":         { "gate": "PICKUP", "allowed": false,
                        "blockers": ["Business address"], "blockerKeys": ["address.business"] }
  },
  "complete": false, "metCount": 6, "totalCount": 10
}
```

**The four gates and what they require**

| Gate | Blocks | Requirements |
| --- | --- | --- |
| `PUBLISH` | `PATCH …/publish` with `isPublished: true` | store name + logo · business name · seller name · contact phone · contact email · ≥ 1 category · ≥ 1 live product (drafts and disabled products don't count) |
| `PAYOUT_SETUP` | `POST …/bank-accounts` (adding any payout account) | the business address |
| `ONLINE_PAYMENT` | `PATCH …/payments` turning `acceptOnlinePayment` **on** | a primary payout bank account |
| `PICKUP` | `PATCH …/shipping` with mode `PICKUP` / `BOTH` | the business address |

The address is **not** needed to publish — a cash-on-delivery shop can open
without it. It becomes mandatory at `PAYOUT_SETUP`, the first point at which the
platform has to know where the business it pays is (the seller's bank page asks
for it in place). **PAN and GSTIN are never required**: without a PAN, TDS on
online sales is withheld at 5% instead of 1%, and GSTIN is only for registered
sellers. No requirement reads the `tax` profile fields.

A blocked request returns `400` naming every missing requirement at once, e.g.
`"Before you can publish your store, please add: Contact phone number, At least one live product."`

Requirements that do not apply are omitted rather than reported unmet — a
delivery-only store has no pickup-address requirement at all. Turning a
capability **off** is never gated, and neither is unpublishing.

With dropshipping on, the `store.publishing` hook also refuses (409) a **supplier account** (a
supply-only store has no shop; see [dropshipping D-49](./dropshipping/decisions.md)).

**Grandfathering.** The `PUBLISH` gate is enforced only on a store's **first**
publish (`publishedAt === null`). Stores that were already live before these
requirements existed can still unpublish and re-publish freely.

### `GET /api/v1/stores/:id`
One of the customer's stores. `404` if not found / not owned.

### `GET /api/v1/stores/:id/dashboard`
Seller dashboard for one store — order counters + the latest 8 orders.
```jsonc
{ "stats": {
    "today": 3,            // orders placed since local midnight
    "pending": 5,          // status PENDING (new orders)
    "processing": 0,       // CONFIRMED + PACKED  ─┐ progressed via the
    "shipped": 0,          //                      ├ seller order endpoints
    "completed": 0,        // DELIVERED           ─┘ below
    "cancelled": 0,
    "refunded": 0,         // paymentStatus REFUNDED (via cancelling a
                           // paid order — see the cancel endpoint's note)
    "totalOrders": 5,
    "revenue": "12495.00"  // sum of non-cancelled order totals
  },
  "recentOrders": [ { "id", "orderNumber", "status", "fulfilment",
    "customerName", "paymentMethod", "paymentStatus", "total",
    "placedAt", "itemCount" } ] }
```

### Seller order management — `/api/v1/stores/:id/orders`

The store's orders, worked by the seller. The lifecycle is **forward-only**:
`PENDING → CONFIRMED → PACKED → SHIPPED → DELIVERED`, with jumps ahead
allowed (a pickup order goes `PACKED → DELIVERED` without ever being
`SHIPPED`) and never backwards. `CANCELLED` sits outside the sequence and
has its own endpoint because it restores stock.

**Unpaid online orders never reach the seller.** An `ONLINE` order whose
`paymentStatus` is `PENDING`/`FAILED` (status `AWAITING_PAYMENT`, or
cancelled when its payment window closed) is left out of this list, the
dashboard counts, the detail (`404`) and every action. As a second guard,
no status change or parcel is accepted for an online order that is not
`PAID` (`409 "This order isn't paid yet…"`).

**`GET /api/v1/stores/:id/orders`** — newest first, server-paginated.

| Query      | Type | Default | Notes                                        |
| ---------- | ---- | ------- | -------------------------------------------- |
| `status`   | enum | –       | `PENDING · CONFIRMED · PACKED · SHIPPED · DELIVERED · CANCELLED` |
| `q`        | string | –     | Matches order number or customer name/phone  |
| `page`     | int  | 1       |                                              |
| `pageSize` | int  | 20      | max 100                                      |

List envelope of summary rows: `{ id, orderNumber, status, fulfilment,
customerName, paymentMethod, paymentStatus, total, placedAt, itemCount,
hasPackageLines }` — `hasPackageLines` is true when another party (a supplier)
ships any line of the order.

**`GET /api/v1/stores/:id/orders/:orderId`** — one order, full shape (same
as order placement below, incl. the lifecycle stamps and its parcels —
`shipments[]` with the proof-of-delivery photo, see **Parcels** below).
`404` if not this store's.

**`GET /api/v1/stores/:id/orders/:orderId/receipt`** — the order's bill / receipt PDF,
the seller's full copy (phone + street address), at **any stage** ("Print bill", to put
in the parcel). Delivered or paid (`paymentStatus` PAID) → a **Receipt** ("Paid");
not yet paid (cash on delivery / at pickup) → a **Bill** ("Payment due", "Ship to").
`409` for a `CANCELLED` or `AWAITING_PAYMENT` order.
`application/pdf`, `attachment; filename="Receipt-{orderNumber}.pdf"` (or
`"Bill-{orderNumber}.pdf"` when unpaid), `no-store`,
`noindex`. Drawn by `orders/orderReceipt.ts` with the seller-bill renderer
([bills §5.8](./bills/README.md)).

**`PATCH /api/v1/stores/:id/orders/:orderId/status`**
```jsonc
{ "status": "CONFIRMED" }   // CONFIRMED | PACKED | SHIPPED | DELIVERED
```
Moves the order forward and stamps the matching timestamp
(`confirmedAt` / `packedAt` / `shippedAt` / `deliveredAt`). Marking a COD
order `DELIVERED` also flips `paymentStatus` to `PAID` (cash changed hands
at the door), and closes any parcel still on its way (its `deliveredAt` is
set). `409` when the move isn't forward, the order is cancelled, or a
concurrent update won the race — and for SHIPPED / DELIVERED on an order
with lines another party ships (`items[].fulfilledBy` set): those orders
move on as their parcels do. Returns the full order. Sending a delivery
order with a courier and tracking number is the **Parcels** endpoint below;
this one stays for confirm / pack, pickup orders and orders sent before
parcels existed.

**`PATCH /api/v1/stores/:id/orders/:orderId/address`** — correct the delivery address
```jsonc
{
  "address": "House 12, near JK Bank, Manasbal",  // 5–300 chars
  "pincode": "191 131",                            // checked per country, stored normalised
  "state": "Jammu and Kashmir",                    // optional
  "country": "India",                              // optional
  "answers": { "po": "Tullmulla" }                 // store DELIVERY questions by id; blank removes
}
```
For when the customer gave an incomplete address and the seller got the right
one (usually by phone). Delivery orders only, while `PENDING` / `CONFIRMED` /
`PACKED` / `SHIPPED` — `409` for a pickup, delivered or cancelled order.
Only the address changes: name, phone and email stay as the customer gave
them, and no money moves (the shipping charge is not re-quoted). The store's
DELIVERY questions are the ones asked today plus any older answer whose
question was removed; a required one can't be blanked, CHOICE / NUMBER rules
apply to changed values. Each real change writes an **`OrderAddressChange`**
(before + after, `changedBy` SELLER | SUPPORT) and the customer gets
*"Delivery address updated"* (push + email, with the new address); saving
with nothing changed writes nothing. Returns the full order — its
`addressChanges` (oldest first, `{ id, changedBy, changedAt, before, after }`)
are filled for the seller and admins only, `[]` for the customer. A supplier
shipping part of the order reads the address live, so it sees the correction.
Both mounts (owner, and the super-admin store mount — audited).

**`POST /api/v1/stores/:id/orders/:orderId/cancel`**
```jsonc
{
  "reason": "Out of stock",   // optional (≤ 300 chars); body may be empty
  "restockReturned": true     // only for an order whose parcel came back — see below
}
```
Cancels the order — allowed while it hasn't shipped (`PENDING` /
`CONFIRMED` / `PACKED`), or once it shipped **and every parcel came back**
(`returnedAt` set); a delivered order, or one with a parcel still on its
way, answers `409`. In one transaction stock is **restored**: items that
never shipped always; items that came back only when `restockReturned` is
`true` (they may be damaged, so it is asked — `400` when the order has such
items and the field is missing; their parcels get `restocked: true`). Lines
whose product/variant was deleted since are skipped, and product aggregates
recompute. An **unpaid ONLINE** order also
has its Cashfree order terminated, so a customer sitting on the hosted
checkout can no longer pay for stock that just went back on sale; a payment
that still races through is recorded and flagged for refund rather than
confirmed (see [CASHFREE_PAYMENTS.md](./CASHFREE_PAYMENTS.md)). A `PAID`
order flips to `paymentStatus: REFUNDED` and a **refund is started through
PaymentHub** in the same transaction (the order's `refund` field shows where
it stands — see [CASHFREE_PAYMENTS.md](./CASHFREE_PAYMENTS.md) → Refunds). An
order paid straight through Cashfree (before the hub) can't be refunded this
way: its refund is marked `FAILED` and the admins are told to do it by hand.
Returns the full order (`cancelledAt` + `cancelReason` set).

Every order response (customer, seller) carries `refund`: `null`, or
`{ status: "PENDING" | "SUCCEEDED" | "FAILED", amount, processedAt }` for the
latest refund (always `null` in the redacted public view). The admin order
detail carries `refunds[]` with `id`, `status`, `amount`, `reason`,
`failureReason`, `hubRefundId`, `attempts`, `createdAt`, `processedAt`.

### Seller bills — `/api/v1/stores/:id/bills` 🔒 owner

A bill is an order the **seller** fills in from the store's own products for a
phone / in-shop customer; the customer pays it from its link (public section
below) — or, `payWay: OFFLINE`, the seller was already paid (cash / UPI to
their own number / bank) and the bill is saved as a paid order at once, sent
as a receipt. Owner only — never on the admin store mount. Design: `docs/BACKEND_CONTEXT.md`
→ Seller bills.

The **bill** shape: `{ id, number, link, state: OPEN|PAID|CANCELLED|EXPIRED,
stage: NEW|SHARED|OPENED, store { id, name, slug }, customerName, customerPhone,
fulfilment, payWay: LINK|OFFLINE, offlineMode: CASH|UPI|BANK|OTHER|null,
offlineRef, handedOver, address: { address, pincode, state } | null, items[{ productId, variantId, productName, variantName, sku,
productSlug, imageUrl, unitPrice, quantity, lineTotal }], itemCount, subtotal,
shippingCharge, discountType, discountValue, discount, total, note, expiresAt,
sharedAt, shares[{ at, via }], openedAt, paidAt, cancelledAt, createdAt,
order: { id, orderNumber, status, paymentRef, paidByName, paidByPhone } | null }`
(`paidBy*` = someone other than the bill's customer paid). `link` is
`PUBLIC_WEB_URL/b/{token}`. `EXPIRED` = OPEN past `expiresAt`.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/:id/bills?tab=ALL\|WAITING\|PAID\|CLOSED&page&pageSize` | Newest first; the list envelope plus `summary { waiting, waitingTotal, notShared, tabs { ALL, WAITING, PAID, CLOSED } }` |
| `POST` | `/:id/bills` → `201` | Body `{ customerPhone, customerName?, items[{ productId, variantId \| null, quantity }] (1–50), shippingCharge: number \| null (null = the store's delivery rate), discountType: AMOUNT\|PERCENT, discountValue, note? (≤200), expiryDays: 1\|3\|7, payWay: LINK\|OFFLINE (default LINK), offlineMode?: CASH\|UPI\|BANK\|OTHER, offlineRef? (≤60), handover?: DELIVER\|TAKEN, address?, pincode?, state? }`. Priced once from the live catalog (visible products, active variants, stock checked — checkout's pricing) and kept. **OFFLINE**: `offlineMode` required; `DELIVER` needs address (≥10), a 6-digit pincode and state; `TAKEN` = PICKUP, no delivery charge. The order is made at once (`paymentMethod: OFFLINE`, `PAID`, `paymentRef` = `offlineRef`, stock taken) — `DELIVERED` when TAKEN, else `CONFIRMED` — and the bill answers `PAID`; the published / online-payment checks are skipped. `409` (LINK) paused / unpublished shop or online payment off; `409` stock / vanished item; `409` (OFFLINE) a line the supplier ships (dropship); `400` discount over the items or total ≤ 0 |
| `GET` | `/:id/bills/:billId` | One bill |
| `GET` | `/:id/bills/:billId/pdf` | The bill as a PDF (`application/pdf`, attachment `Bill-{number}.pdf`, or `Receipt-{number}.pdf` once paid) — the seller's copy, full phone and address. `409` cancelled / expired. Design: `docs/bills/README.md` §5.8 |
| `POST` | `/:id/bills/:billId/share` | Body `{ via: WHATSAPP\|COPY\|SHARE }` — records the seller's tap (first one sets `sharedAt`); `409` on a closed bill |
| `POST` | `/:id/bills/:billId/cancel` | OPEN only (`409` otherwise). Cancels any payment attempt still open (stock back, checkout closed) |
| `GET` | `/:id/bills/catalog?q&categoryId&page&pageSize(≤50, default 30)` | The item picker: sellable products; every word of `q` must match the name, category name, a variant's name (size / colour) or SKU; `categoryId` includes its sub-categories; in stock first. Rows `{ id, name, category ("Parent › Child"), imageUrl, optionTypes[{ name, values }], priceMin, stock, variants[{ id \| null (default variant), name, optionValues, price, stock, sku, imageUrl }] }` |
| `GET` | `/:id/bills/catalog/categories` | `[{ id, name, parentId, count }]` — sellable products per category (children counted in the parent), empty ones left out |
| `GET` | `/:id/bills/catalog/often` | Up to 6 `{ product, variant }` — the variants this store billed or sold most recently, with today's price and stock |

### Seller leads — `GET /api/v1/stores/:id/leads` 🔒 owner

The **Leads** tab on Orders: people who nearly bought. Read-only; also on the
admin manage mount. Query: `kind` (required: `PAYMENT_PENDING` · `ACTIVE` ·
`ABANDONED`), `page`, `pageSize` (≤ 50), optional `from` / `to` (ISO dates —
the date filter). One kind per page, plus the count of every kind.

**Date filter** (`leadRange` in `leads.rules.ts`): applies to the chosen
`kind` only; the other kinds' counts keep their default windows. No `from` =
the kind's default (PAYMENT_PENDING 7 days, ABANDONED 30 days). A `from`
further back than the kind keeps is moved up to its limit: PAYMENT_PENDING
367 days (a year plus slack), ABANDONED 30 days (cart lines have no history).
ACTIVE ignores it. `from` after `to` → 400. The response's `range` says what
was applied (`null` for ACTIVE).

- `PAYMENT_PENDING` — ONLINE orders with `paymentStatus` PENDING / FAILED,
  placed in the date range, not cancelled by the shopper. Dropped when the
  same shopper (account, or last 10 digits of the phone) placed a
  seller-visible order in this store later; one per shopper (the newest).
  While the order is still `AWAITING_PAYMENT` the shopper can pay it until
  `closesAt` (`PAYMENT_WINDOW_MS`, 60 min after placing); the payment job
  (every 10 min) then checks the gateway once more and cancels it, so a row
  can read past `closesAt` for up to ~10 min before turning `EXPIRED`.
  `canContact` is true only in the first 7 days after placing
  (`CONTACT_WINDOW_MS`) — the app shows Call / WhatsApp only then.
- `ACTIVE` / `ABANDONED` — ACTIVE cart lines of this store, one lead per cart,
  last activity ≤ 24 h / 1–30 days (ABANDONED: last activity inside the date
  range). The store owner's own cart and blocked
  customers are left out. `id` is the cart's id (never the customer id).
  `customer` = `{ name, phone, email }` (each may be null) on **ACTIVE** only,
  when `canSeeCartContacts` allows it (every store today; later a
  subscription plan); `null` on ABANDONED — those stay anonymous. `value` counts only lines buyable now, at today's price.

```jsonc
{
  "counts": { "PAYMENT_PENDING": 1, "ACTIVE": 2, "ABANDONED": 0 },
  "rows": [
    { "kind": "PAYMENT_PENDING", "id": "<orderId>", "orderNumber", "at": "<placedAt>",
      "state": "PAYING" | "FAILED" | "EXPIRED",   // window open · failed · window closed
      "closesAt": "<placedAt + 60 min>" | null,   // payment window end; null once closed
      "customerName", "customerPhone", "canContact": true, "amount": "1350.00", "quantity": 3,
      "items": [ { "name", "variantName", "quantity", "imageUrl" } ] },
    { "kind": "ACTIVE", "id": "<cartId>", "at": "<last activity>", "addedAt",
      "customer": { "name", "phone", "email" } | null,   // ACTIVE only; null on ABANDONED
      "value": "900.00", "quantity": 2,
      "items": [ { "name", "variantName", "quantity", "imageUrl", "available": true } ] }
  ],
  "meta": { "total", "page", "pageSize", "totalPages" },
  "range": { "from": "<ISO>", "to": "<ISO>" | null } | null
}
```

### Parcels — `/api/v1/stores/:id/orders/:orderId/shipments`

A delivery order goes out in **parcels**: a courier, an optional tracking
number, an optional tracking link the seller pasted, and what happened to
it. The customer is told the moment a parcel is sent — email + push with
the courier, number and link (plus WhatsApp when the parcel turns the order
Shipped). Rules and failure cases:
[dropshipping/shipments](./dropshipping/shipments/context.md). Same two
mounts as the rest of this router (owner, and super-admin support —
audited). Every action answers with the **full order** (`shipments[]`
included); every write is guarded on the state read before it, so a repeat
or a second tab gets `409`, never a duplicate. A parcel a supplier made
(`source: PACKAGE`) can't be edited, delivered or marked returned from here: those three
refuse it with `409` — the supplier updates it.

**Parcel shape** (`shipments[]`, oldest first; each order item carries
`shipmentId`, null until it ships):
```jsonc
{
  "id": "…",
  "carrierCode": "delhivery",   // from GET /public/couriers; null = typed ("Other")
  "carrier": "Delhivery",       // shown to the customer ("Own delivery" for the store's own)
  "trackingNumber": "2123456789012", // null for own delivery / not given
  "trackingUrl": null,          // only a link the seller pasted — never guessed
  "courierSite": "https://www.delhivery.com/", // "Open Delhivery" when there's no link
  "senderName": null,           // "Shipped by …" — null = the store itself
  "source": "SELLER",
  "shippedAt": "…", "deliveredAt": null, "returnedAt": null,
  "expectedDeliveryAt": "2026-11-10", // "YYYY-MM-DD" set by an admin; null = none (or not shown)
  "expectedDeliveryVisible": true, // the admin's "Show to customer" tick — seller + admin views only
  "restocked": false,           // seller + admin views only
  "podUrl": null                // proof-of-delivery photo — seller + admin views only
}
```
The buyer's views (`GET /api/v1/orders`, their order link) carry neither
`restocked` nor `podUrl` nor `expectedDeliveryVisible`, and get
`expectedDeliveryAt` only when the admin ticked "Show to customer" (otherwise
`null`); anyone else opening an order link gets
`trackingNumber` and `trackingUrl` as `null` too (a courier's site can show
the delivery address).

**`POST /api/v1/stores/:id/orders/:orderId/shipments`** → `201`
```jsonc
{
  "carrierCode": "delhivery",          // required — a code from GET /public/couriers
  "carrierName": "Speed Couriers",     // required when carrierCode is "other" (≤ 60)
  "trackingNumber": "2123 4567 8901 2",// optional; spaces dropped → 4–40 of A–Z 0–9 -
  "trackingUrl": "https://…"           // optional; http(s) only, ≤ 500
}
```
Sends everything not already on its way — items never sent, or items whose
parcel came back (**send again**) — as one parcel. Moves the order to
`SHIPPED` (stamped) when it isn't yet; on an order already `SHIPPED` (sent
before parcels existed, or sent again) it only adds the parcel. `"self"`
(own delivery) keeps no number or link. `409` for a pickup, cancelled or
delivered order, or when nothing is left to send.

**`PATCH /api/v1/stores/:id/orders/:orderId/shipments/:shipmentId`** — same
body; corrects the courier, number or link while the parcel is on its way
(`409` once it is delivered or came back). The customer gets *"Tracking
updated"* only when something changed.

**`POST /api/v1/stores/:id/orders/:orderId/shipments/:shipmentId/delivered`**
— JSON `{}`, or multipart with one `file` part: an optional proof-of-delivery
photo (the `image` rule of `GET /public/media-config`, stored as WebP like
any upload). Marks the parcel delivered once (`409` after). When nothing is
left on its way and every item went out, the order becomes `DELIVERED`
exactly as the status endpoint does it (COD → `PAID`, customer message,
`order.status` / `order.paid` events).

**`POST /api/v1/stores/:id/orders/:orderId/shipments/:shipmentId/returned`**
— `{}`. The parcel came back undelivered (`returnedAt`). Its items stay with
the order: send it again (POST above), or cancel — the cancel then asks
`restockReturned`.

### `GET /api/v1/public/couriers` (no auth)

The courier list behind the **Mark as sent** sheet — static, cached for an
hour. `[{ code, name, site, tracking }]`: `site` is the courier's own
website (null when it could not be confirmed); `tracking: false` for
`"self"` (own delivery); `"other"` has an empty `name` (the seller types
it). The list has no per-number tracking links on purpose — see
[dropshipping/shipments](./dropshipping/shipments/context.md).

### `PATCH /api/v1/stores/:id`
Update `name`. Renaming does **not** change the slug, so shared links keep
working.

### `PUT /api/v1/stores/:id/logo` (multipart)
Replace the store logo — one multipart `file` part (image; validated against
the `logo` rule of `GET /public/media-config`). Stored in the dedicated
**logo bucket**; the DB keeps only the object key and responses carry a
derived `logoUrl`. Returns the full store. Oversized → `413`, unsupported
type → `400`.

There is no `DELETE` counterpart: the logo is mandatory from creation onward,
so it can only be swapped. (`logoUrl` can still be `null` on stores created
before the logo became required.)

### `PATCH /api/v1/stores/:id/theme`
Partial update of the theme object (unknown keys rejected; colors must be
`#rrggbb`; `secondaryColor`/`surfaceColor`/`buttonTextColor` also accept
`null` = reset to Auto — button text on Auto is white or near-black picked
from the primary color's luminance). Returns the full store with the merged
theme.

```jsonc
{
  "backgroundColor": "#0f1115",
  "primaryColor":    "#ff6b00",
  "secondaryColor":  null,       // null = Auto (follows primary)
  "surfaceColor":    null,       // null = Auto (derived from background)
  "buttonTextColor": null,       // null = Auto (from primary's luminance)
  "templateId":      "clx…",     // which appearance template these colors
                                 // came from — PROVENANCE, not a live link
  "themeName":       "My Shop"   // the seller's name for a customised palette
}
```

`templateId` / `themeName` (both nullable, `themeName` ≤ 60 chars) record how
the seller arrived at these colors. Applying a template **copies** its five
colors here, so a template that is later edited, disabled or deleted changes
no storefront, and a seller's customisation never writes back to the template.
While `themeName` is null the store is simply sitting on the named template.

### `GET /api/v1/theme-templates` 🔒 customer
The appearance templates a seller can apply — **enabled ones only**, ordered
by `displayOrder` then oldest first. Colors only; nothing else about a store.
Also served at `/api/v1/admin/manage/theme-templates` 🔒 admin, for the same
Appearance screen rendered by the console.
```jsonc
{ "data": [ {
  "id": "clx…", "name": "Obsidian Amber",
  "description": "Dark canvas with an amber call to action — food, groceries and everyday retail.",
  "theme": { "backgroundColor", "primaryColor", "secondaryColor",
             "surfaceColor", "buttonTextColor" },
  "isActive": true, "displayOrder": 0, "createdAt", "updatedAt"
} ] }
```

### `PATCH /api/v1/stores/:id/homepage`
```jsonc
{ "sections": [                        // FULL ordered list, not a subset
  { "key": "newArrivals",  "enabled": true,
    "settings": { "title": "Just landed", "layout": "grid" } },
  { "key": "banners",      "enabled": true },
  { "key": "featured",     "enabled": false },
  { "key": "categories",   "enabled": true },
  { "key": "bestSellers",  "enabled": true },
  { "key": "categoryRows", "enabled": true },
  { "key": "catalog",      "enabled": true }
] }
```
Set the storefront homepage section **order**, per-section visibility and
per-section presentation in one write — a reorder, a toggle and a renamed
heading are the same operation. `sections` must be a complete permutation of
every known key (`banners`, `categories`, `featured`, `newArrivals`,
`bestSellers`, `categoryRows`, `catalog`), each with an `enabled` flag; a
missing, duplicate or unknown key is a `422` — including `hero`, the retired
Welcome Hero (removed 15 Oct 2026: migration
`20261015120000_remove_welcome_hero` stripped it from stored rows, and on read
it is dropped like any unknown key). Returns the full store (with
`homepage` normalised to the ordered list).

**`settings` is optional and every field in it is optional.** Absent means
"use the platform default", so a store that has never been customised stores
nothing and renders exactly as it always has.

| Field      | Max | Applies to               | Absent means                        |
| ---------- | --- | ------------------------ | ----------------------------------- |
| `title`    | 60  | every section with a heading | the platform's own name for the row |
| `subtitle` | 120 | the same                 | the platform's own strapline, or none |
| `layout`   | 20  | sections with more than one shape | the section's default composition |

`layout` is validated **against the section it is on** — a value that section
has no composition for is a `422`:

| Section        | Layouts                             |
| -------------- | ----------------------------------- |
| `categories`   | `chips` (default) · `tiles` · `pills` · `labels` · `tabs` |
| `featured`     | `spotlight` (default) · `rail` · `grid` |
| `newArrivals`  | `rail` (default) · `grid`            |
| `bestSellers`  | `rail` (default) · `grid`            |
| `catalog`      | `grid` (default) · `rail`            |
| `banners`, `categoryRows` | none — their shape follows their data |

A layout stays a *preference*: the storefront still falls back to its capped
grid row when a section holds too few products for the shape asked for, so
choosing `spotlight` for a three-product row cannot leave a hole.

Blank strings, `null`s and an empty `settings` object all **collapse back to no
settings** on write, so clearing a renamed heading leaves the column as it was
before the seller ever customised it. On read, a stored layout the storefront
no longer draws is dropped (the section falls back to its default composition)
rather than kept.

Enabling a section can only ever *reveal* it — it never forces an empty row to
appear, since a merchandising row still needs products flagged for it. Disabled
sections are not queried at all. Adding a new section key later makes it appear
for existing stores automatically — enabled, and at its **canonical position**
in the key list rather than appended (`banners`, defined first, arrives at the
top). No migration.

### Storefront banners

The owner-managed promo carousel rendered as the `banners` homepage section
(first on the page by default). Stored in the **`store_banners` table**, not a
JSON column — a banner owns uploaded files, and object keys need a lifecycle.

**One image per banner, always 16:5.** The storefront scales it by width at
every breakpoint, so there is no phone variant and no `variant` parameter.

**Every one of these endpoints answers with the store's FULL banner list**, in
`displayOrder`, so a client re-renders from one authoritative array:

```jsonc
{ "success": true, "data": [
  { "id": "cmu0…",
    "title": "Festive sale",          // also the image's alt text; may be null
    "imageUrl": "https://…/x.png",    // the one 16:5 image
    "linkType": "CATEGORY",           // NONE | CATEGORY | PRODUCT | URL
    "linkValue": "cmtu…",             // category/product **id**, or the address
    "displayOrder": 0,
    "isActive": true,
    "target": {                       // resolved destination, or null for NONE
      "label": "Fashion",             // the name — never the raw id
      "href": "/store/my-shop/category/fashion",   // null once unlinkable
      "missing": false                // deleted, or switched off
    } }
] }
```

`linkType` `CATEGORY`/`PRODUCT` store the target's **id**, never a path, so a
link survives a rename and degrades to unlinked (rather than a 404) once the
target is deleted or deactivated. A `CATEGORY`/`PRODUCT` id that is not in this
store is a `400`. `URL` must start with `http://` or `https://` — a
`javascript:` or `data:` href would run in every shopper's browser, and a
relative path must go through `CATEGORY`/`PRODUCT` instead of a string that
silently rots.

#### `GET /api/v1/stores/:id/banners`
The owner's full list, inactive rows included.

#### `POST /api/v1/stores/:id/banners`
**multipart/form-data** — `file` (the image, required) plus optional text
fields `title`, `linkType`, `linkValue`, `isActive` (`"true"`/`"false"`;
multipart has no booleans). Appended last. `201`. Max **10 banners** per store
(`409` beyond that); the image is validated against the `image` media rule
served by `/public/media-config`.

#### `PATCH /api/v1/stores/:id/banners/:bannerId`
`{ title?, linkType?, linkValue?, isActive? }` — any subset. The link is
validated as it will be **after** the patch, since a body may change only the
kind or only the value; switching to `NONE` clears `linkValue`.

#### `PUT /api/v1/stores/:id/banners/:bannerId/image`
**multipart/form-data** — `file`. Swaps the image, keeping the banner's title,
link and position. The previous object is deleted only after the row points at
the new one, so a failed delete can never leave a banner with no image.

#### `DELETE /api/v1/stores/:id/banners/:bannerId`
Deletes the row and its storage object.

#### `PATCH /api/v1/stores/:id/banners/order`
`{ "bannerIds": ["…", "…"] }` — the **complete** id list in the wanted order;
anything else is a `400`, for the same reason the homepage PATCH takes the
whole section list.

### `PATCH /api/v1/stores/:id/footer`

Update the storefront **footer** content. The body carries any subset of the
footer **sections** — a present section replaces that section wholesale (the
management page saves one card at a time); absent sections are untouched. At
least one section is required (`422` otherwise). Returns the full store.

```jsonc
{
  "locations": [                    // max 10 — business locations
    {
      "id": "…",                    // omit/null on a new row — the server mints one
      "label": "Head Office",       // optional branch name
      "address": "12/4 MG Road, Kochi, Kerala 682016",   // REQUIRED
      "contactPerson": "Rahul",     // optional
      "phone": "+91 98765 43210",   // REQUIRED
      "altPhone": null,             // optional
      "email": "hello@store.com",   // REQUIRED
      "hours": "Mon–Sat, 9 AM – 8 PM",   // optional
      "isPrimary": true,            // exactly one is kept primary (first wins)
      "lat": 9.9312, "lng": 76.2673 // optional map pin — both or neither
    }
  ],
  "social": {                       // URLs; whatsapp is a NUMBER (wa.me link)
    "facebook": "https://facebook.com/…", "instagram": null, "youtube": null,
    "whatsapp": null, "x": null, "linkedin": null, "telegram": null,
    "pinterest": null
  },
  "info": { "about": "…", "establishedYear": 2005,
            "gstNumber": null, "registrationNumber": null },
  "support": { "email": null, "phone": null, "whatsapp": null, "hours": null },
  "policies": {                     // external URLs until policy PAGES land
    "privacy": null, "terms": null, "shipping": null,
    "returns": null, "cancellation": null
  },
  "links": [ { "label": "FAQ", "url": "https://…" } ],  // max 10; url may also
                                                        // be an in-app /path
  "copyrightText": null             // null = "© {year} {store name}. All Rights Reserved."
}
```

Stored as the `Store.footer` JSON column (same evolve-without-migration
pattern as `theme` / `homepage`). Every store response returns `footer`
**resolved** to the complete shape above — missing sections defaulted, at
most one primary location — so clients never normalise it themselves.

### `PATCH /api/v1/stores/:id/profile`

**Owner only** — one of the four endpoints in this section with no admin
counterpart (see [Store management as an admin](#store-management-as-an-admin--apiv1adminmanagestores--admin)).
Support can fix a seller's catalog and storefront, but a business's legal
identity is the seller's own declaration to make.

The store's **business identity** — the legal entity, the accountable seller,
the business contact, the structured addresses and the tax IDs. Stored as the
`Store.profile` JSON column. The body carries any subset of the keys below; a
present key replaces that key wholesale, absent keys are untouched. At least
one key is required (`422` otherwise). Returns the full store. A change to
`tax.gstin` or `businessName` **clears the store's admin verification**
(`PATCH /admin/stores/:id/verification`) until an admin checks it again.

```jsonc
{
  "businessName": "Anwin Sports Pvt Ltd",   // ≤ 120
  "sellerName": "Anwin Paulji",             // ≤ 80
  "phone": "+91 98765 43210",               // must equal the owner's VERIFIED
  "email": "anwin@example.com",             //   account phone / email — see below
  "address": {                              // canonical postal address
    "line1": "12 Mount Road",               // required
    "line2": "Near Spencer Plaza",          // nullable
    "city": "Chennai",                      // required
    "state": "Tamil Nadu",                  // required; validated against the
                                            //   state list when country=India
    "pincode": "600002",                    // required; ^[1-9]\d{5}$
    "country": "India",                     // defaults to India
    "lat": 13.06, "lng": 80.26              // both or neither, nullable
  },
  "tax": {
    "pan": "ABCDE1234F",                    // ^[A-Z]{5}[0-9]{4}[A-Z]$
    "gstin": "33ABCDE1234F1Z5",             // 15 chars; must contain the PAN
    "gstExempt": false,                     // declared not GST-registered
    "registrationNumber": "U52100TN2020PTC" // CIN/LLPIN/Udyam — free text
  }
}
```

Every field is nullable, so a partially-completed profile is a legal state and
onboarding is resumable — what a field is *required for* is decided per gate
by **Store readiness** above, not by this endpoint. Validation still applies to
whatever is present: a malformed PAN, GSTIN or pincode is rejected with `422`.

`address` is the one address the platform holds. Sellers hand parcels to a
courier office themselves, so there is no separate ship-from or collection
point to record; if store pickup is offered later, where customers collect
will be a Shipping setting, not a profile field.

**`phone` and `email` are not free text.** Each must equal one of the owner's
own **verified** account identifiers; anything else is rejected with `400`,
and so is any value at all on a channel the account has not verified. They are
the addresses order notifications and platform notices go to and that shoppers
see on the storefront, so a seller must have proven they control them.

The value is stored in the account's canonical spelling, not the caller's
(`ME@X.COM` is accepted as a match and saved as `me@x.com`); phones are
matched on digits alone, so `+91 98765 43210` and `+919876543210` are the same
number.

To use a different address or number, the owner **verifies it on their
account** — `POST /auth/me/link/request` → `/auth/me/link/verify` — which
sends a code to it and refuses an identifier already linked elsewhere. That
keeps one OTP implementation on the platform, and means cross-account
uniqueness and proof-of-control hold here without this endpoint re-checking
either. A customer's verified identifier can only go from unset to verified
(`PATCH /auth/me` cannot touch `email`/`phone`), so the stored copy cannot go
stale.

### `PATCH /api/v1/stores/:id/payments`
```jsonc
{ "acceptOnlinePayment": true, "acceptCod": true }
// any subset (≥ 1 key) — absent keys are kept
```
The store's payment acceptance switches (**how customers pay**), stored as
the `Store.payments` JSON column (defaults: COD **on**, online off).
`acceptOnlinePayment` = customers pay through UnieMax (payouts go to the
seller's primary bank account; the gateway arrives with the payments
module), `acceptCod` = cash on delivery. Every store response returns
`payments` resolved to the complete shape, and the **public shell** includes
it too, so the checkout can show what the store accepts. Returns the full
store.

Turning `acceptOnlinePayment` **on** is gated by `ONLINE_PAYMENT` (a primary
payout account) — see **Store readiness**. Turning it off never is.

### `PATCH /api/v1/stores/:id/shipping`
```jsonc
{ "mode": "DELIVERY",                       // DELIVERY · PICKUP · BOTH
  "deliveryRule": { "type": "INCLUDE",      // ALL · INCLUDE · EXCLUDE
                    "pincodes": ["629154", "629001"] },
  "rate": { "type": "FLAT",                 // FREE · FLAT
            "amount": 80,                   // per ORDER (FLAT only, > 0)
            "freeAbove": 1000 } }           // optional: subtotal at/above which shipping is free
// any subset (≥ 1 key) — absent keys are kept
```
The store's shipping settings, stored as the `Store.shipping` JSON column
and returned resolved on every store response:

- **`mode`** — the fulfilment mode (**how customers receive orders**): the
  seller delivers, customers pick up from a business location, or both
  (default `DELIVERY`). `PICKUP` and `BOTH` are gated by `PICKUP` — the
  store needs a business address before it can offer collection.
- **`deliveryRule`** — the store's **default delivery areas** by pincode
  (default `ALL`): `ALL` delivers everywhere (`pincodes` is ignored and
  stored empty); `INCLUDE` delivers **only** to the listed pincodes;
  `EXCLUDE` delivers everywhere **except** them. Pincodes are 6-digit Indian
  PIN codes (`422` otherwise), normalised (spaces/hyphens stripped) and
  de-duplicated; ≤ 2000 per rule; `INCLUDE`/`EXCLUDE` need at least one.
  Every product follows this rule unless it carries its own `deliveryRule`
  override (see the product endpoints), which then **replaces** it for that
  product. Enforced at order placement and queried by the public
  delivery check. The public shell exposes `shipping.mode` and
  `shipping.rate` — the pincode lists never leave the server.
- **`rate`** — the store's **default shipping charge** (default `FREE`):
  `FREE` = ₹0; `FLAT` = one `amount` per **order** (not per item), waived
  once the order subtotal reaches `freeAbove` when that is set. `FLAT`
  needs `amount > 0` (`422` otherwise); `FREE` stores `amount: 0,
  freeAbove: null`. Every product follows this rate unless it carries its
  own `shippingOverride` (see the product endpoints). **The charge is only
  ever computed server-side** (`shippingRates.ts#quoteShipping`): an order
  pays the **highest** applicable per-order rate among its lines — the store
  rate (after its free-above threshold) for lines that follow the default,
  or a line's own override — never the sum; FREE lines add nothing, and a
  product override is not waived by the store's threshold. Pickup orders
  ship free. Quoted to the checkout by `POST …/orders/quote` and snapshotted
  on the order (`shippingCharge`, `shippingMethod`, `shippingBasis`).

Returns the full store.

### `PATCH /api/v1/stores/:id/checkout`
```jsonc
{ "name": true, "phone": true, "email": false, "address": true,
  "pincode": true, "state": true, "country": false,
  "customFields": [                 // optional — REPLACES the whole list
    { "id": "qpost1a2b3c",          // 4–32 of A–Z a–z 0–9 _ -, unique; answers are keyed by it
      "label": "Post Office",       // 1–40 chars, renamable
      "description": "Your nearest post office", // ≤ 120, optional
      "type": "TEXT",               // TEXT | NUMBER | CHOICE
      "section": "DELIVERY",        // CONTACT (every order) | DELIVERY (delivered orders only)
      "required": true,
      "choices": [] }               // CHOICE only: 2–20 options (ignored otherwise)
  ] }
// any subset (≥ 1 key) — absent keys are kept
```
Which customer fields this store's **checkout collects** — stored as the
`Store.checkout` JSON column, all seven default **true**. A disabled field
is hidden from the customer and excluded from checkout validation.
`name`/`phone`/`email` are contact fields (asked even for store pickup);
`address`/`pincode`/`state`/`country` are delivery fields (skipped for
pickup orders). `customFields` are the seller's **own questions** (Post
Office, Tehsil, District, a GST number…) — up to 10, in the order customers
see them; a stored question that no longer parses is dropped on read.
Returned resolved on every store response and in the public shell (old
stores: `customFields: []`). Returns the full store.

### `PATCH /api/v1/stores/:id/publish`
```json
{ "isPublished": true }
```
Publish / unpublish the store's public page. Returns the full store.

A store's **first** publish is gated by `PUBLISH` — see **Store readiness**;
`400` lists everything still missing. Unpublishing is never gated, and stores
that have published before are grandfathered past the check.

### Payout bank accounts — `/api/v1/stores/:id/bank-accounts`

The seller's payout accounts (max **5** per store). Exactly one account is
**primary** — the only account that receives payouts from UnieMax when
customers pay through the platform. Dropship suppliers use the same
endpoints. Owner only (`403` for any other actor; not on the admin mount).

- **Saving runs a bank check** through PaymentHub (`POST /v1/verifications/
  bank-account`, ONBOARDING.md §4.6) and answers `{ account, check }` — up to
  ~50 s. `payeeRef` is `store_<storeId>` from the store row; a `payeeRef` in
  the body is ignored. Idempotency key `bank-verify:<storeId>:<accountId or
  changeId>.<updatedAt ms>` — retried with the same key on timeout / `5xx` /
  `409 IDEMPOTENCY_IN_PROGRESS` (max 3 tries, 45 s each, 52 s in total).
- **Every write but the first account needs a step-up code** (`otp` in the
  body, from `POST …/bank-accounts/otp`). Missing → `428`; wrong / used /
  expired → `403`. After the change the owner gets an in-app notification and
  an email.
- **A VERIFIED account is never edited in place.** New details are held as a
  pending change (`pendingChange`) and checked; only `VALID` copies them onto
  the account — until then payouts stay on the verified details. Likewise
  making an unverified account main while a VERIFIED account is main sets
  `promoteWhenVerified` instead; it takes over once verified.
- **The full account number is never returned** — `accountNumberLast4`.
- **Writes that can run a check** (`POST`, `PATCH`, `…/check`) are limited
  to **10 per 10 min per store** (`429`), on top of the hub's 5 new checks a
  day per store.
- Every write is recorded in the history (`GET …/history`).

`check` (null when nothing was checked, e.g. only `isPrimary` changed):
```jsonc
{ "status": "VALID | NEEDS_REVIEW | INVALID | RETRY_LATER | UNAVAILABLE | null",
  "error": null | { "reason": "LIMIT | INPUT | TIMEOUT | UNAVAILABLE | NAME", "message" },
  "reused": false }   // true = the hub returned a recent result for free
```

| Hub answer | Account / change | Seller sees |
| --- | --- | --- |
| `VALID` | `VERIFIED` (`THIRD_PARTY`); a change is applied; bank name + branch take the hub's values | "Verified", the name the bank holds |
| `NEEDS_REVIEW` | stays `PENDING`; `verification.updated` settles it later | "Under review" |
| `INVALID` | `FAILED`, fixed note (a change stays pending as INVALID) | "Could not verify" — edit and save again |
| `RETRY_LATER` | stays `PENDING` | "Bank didn't answer" — Check again |
| `502 VERIFIER_ERROR` · `503 VERIFIER_NOT_CONFIGURED` · `429 VERIFICATION_APP_LIMIT` · key refused · hub not configured | `checkStatus: UNAVAILABLE`, status unchanged — **never** `FAILED`; admins alerted (max once per 30 min) | "Unavailable" — Check again later |
| `429 VERIFICATION_LIMIT` | nothing saved | `error.reason: LIMIT` — "Too many attempts today" |
| `422 VALIDATION_ERROR` / `VERIFICATION_INPUT_INVALID` | nothing saved | `error.reason: INPUT` with the hub's message |
| timeout / unreachable | nothing saved (the next try reuses the key) | `error.reason: TIMEOUT` |
| holder name with no English letters (old data) | not sent | `error.reason: NAME` — UnieMax checks by hand |

**`GET /api/v1/stores/:id/bank-accounts`** — the store's accounts, oldest
first. Each:
```jsonc
{ "id", "accountHolderName", "accountNumberLast4", "ifsc", "bankName", "branch",
  "upiId", "phone",               // null when not provided
  "isPrimary",                    // the payout target — at most one true
  "promoteWhenVerified",          // becomes main once verified
  "verificationStatus": "PENDING | VERIFIED | FAILED",
  "verificationMethod": "THIRD_PARTY | MANUAL | null",
  "verificationNote": null,       // why it failed — FAILED only; always null otherwise (an admin note on any other status is internal)
  "verifiedAt": null,
  "checkStatus": null,            // last check (see table) — no reason code
  "checkRegisteredName": null,    // the name the bank holds, VALID only
  "checkedAt": null,
  "pendingChange": null | { "id", "accountHolderName", "accountNumberLast4", "ifsc",
    "bankName", "branch", "upiId", "phone", "checkStatus", "checkRegisteredName",
    "checkedAt", "createdAt" },
  "createdAt", "updatedAt" }
```

**`POST /api/v1/stores/:id/bank-accounts/otp`** — send the step-up code
(`BANK_CHANGE`) to the owner's **verified phone** (SMS), else their email.
→ `{ channel: "SMS" | "EMAIL", destination (masked), expiresInMinutes,
devCode? }` (`devCode` only for SMS outside production). 30 s cooldown per
destination; 5 requests per 10 min.

**`POST /api/v1/stores/:id/bank-accounts`** → `201 { account, check }`
```jsonc
{
  "accountHolderName": "Anwin Paulji",   // required — letters, digits, spaces, . - / & (≤100)
  "accountNumber": "50100123456789",     // required — 9–18 digits
  "ifsc": "HDFC0001234",                 // required — [A-Z]{4}0[A-Z0-9]{6} (uppercased)
  "bankName": "HDFC Bank",               // required (1–100)
  "branch": "MG Road, Kochi",            // required (1–100)
  "upiId": "name@okhdfcbank",            // optional (VPA shape)
  "phone": "9876543210",                 // optional — 8–13 digits, sent to the check
  "isPrimary": true,                     // optional — the FIRST account is
                                         // primary automatically regardless
  "otp": "123456"                        // required unless this is the first account
}
```
`400` while the `PAYOUT_SETUP` gate is blocked (see *Store readiness*) —
the business address must be in first (the seller's bank page asks for it in
place); the message names every missing one. `409` on the 6th account or when the same
`accountNumber` + `ifsc` is already saved for this store. If those details
belong to an account the seller removed earlier that payouts name (archived,
see `DELETE` below), that row is restored as a fresh `PENDING` account
instead (same `id`).

**`PATCH /api/v1/stores/:id/bank-accounts/:accountId`** → `{ account, check }`
— partial update (≥ 1 field besides `otp`; `otp` always required). A left-out
`accountNumber` keeps the current one. Changed details on an unverified
account: edited in place, reset to `PENDING`, checked. On a VERIFIED account:
held as a pending change (any older pending change is `SUPERSEDED`) and
checked. `isPrimary` accepts **only `true`** — promoting demotes the current
primary in the same transaction (or queues it, see above). `409` when the new
details match an archived account (the seller is told to add it again as a
new account, which restores it).

**`POST /api/v1/stores/:id/bank-accounts/:accountId/check`** →
`{ account, check }` — run the check again (after `RETRY_LATER`,
`UNAVAILABLE`, a timeout, or for an account saved before checks existed).
Checks the pending change if there is one. No code needed. `409` when the
account is already verified and nothing is pending.

**`DELETE /api/v1/stores/:id/bank-accounts/:accountId/change`** → the
account — withdraw pending new details (the account keeps its verified ones).
`404` when nothing is pending.

**`DELETE /api/v1/stores/:id/bank-accounts/:accountId`** →
`{ "data": { "id" } }`. No code needed (it cannot redirect money); the
owner is still alerted. Deleting the primary does **not** auto-promote
another account (payouts must never silently retarget) — the seller picks
the next primary explicitly, and payouts stay on hold until they do.
An account that a payout names (`payeeAccountId`) is **archived**, not
deleted. Its row keeps the full details for the money record, its pending
change is `DISCARDED`, and it leaves this API (list, edit, check and delete
all answer `404`). An account never paid is deleted for real. Same
`ACCOUNT_DELETED` history event either way.

**`GET /api/v1/stores/:id/bank-accounts/history`** — newest first (50):
`{ id, accountId, action, actor: "SELLER" | "ADMIN" | "SYSTEM", details:
{ holder, last4, ifsc, bankName, branch } | null, checkStatus, createdAt }`.
`action` is one of `ACCOUNT_ADDED · DETAILS_CHANGED · CHANGE_REQUESTED ·
CHANGE_APPLIED · CHANGE_DISCARDED · PRIMARY_CHANGED · PRIMARY_QUEUED ·
ACCOUNT_DELETED · CHECK_RESULT · MANUAL_VERIFIED · MANUAL_FAILED ·
MANUAL_RESET`. Admin notes and reason codes are left out.

### Store catalog — categories, products & variants

The catalog **inside one customer store**, following the hierarchy **Store →
Categories (a tree) → Product → Option types → Variants**. The setup sequence
is enforced: a product requires a category of the same store, so at least one
category must exist before the first product can be added. Shelves mirror the
global taxonomy, so they nest as deep as it does — at most
`MAX_CATEGORY_DEPTH` (5) levels, root included.

A store category is the seller's own **shelf**, but it is **chosen from the
global taxonomy, never named**: create takes a `categoryId` and the shelf
inherits that node's name and position. So every shelf created through this API
is classified by construction, which is what makes catalogs comparable across
tenants and what every product on the shelf takes as its own classification.

Shelves that predate this rule keep the free text a seller typed — often a brand
("KTM"), a vehicle model ("Duke 200") or a tier ("Pro Edition"), none of which
is a category. Those keep `categoryId: null`, which is a **legitimate state,
not a gap** until an admin converts it (`POST /admin/catalog/shelves/:id/convert`),
which replaces the typed shelf with the platform one. Nothing on this API can
rename a shelf or change what it is tagged with.

**`GET /api/v1/stores/:id/categories`** — the store's categories (the whole
tree, flat — nest by `parentId`), by `sortOrder` then oldest first. Each:
`{ id, name, slug, parentId, isActive, isFeatured, sortOrder, imageUrl,
categoryId, taxonomy, productCount, subcategoryCount, createdAt }`
(`parentId` is `null` for root categories). `slug` is the category's URL
identity on the storefront (`/store/{storeSlug}/category/{slug}`), generated
from the name on create and **stable across renames**. `isFeatured` surfaces a
root category in the storefront homepage's Featured Categories row.
`categoryId` is the global taxonomy node the shelf IS, and `taxonomy` resolves
it to `{ id, name, slug, pathLabel, optionTemplates, specTemplates }` (the
last two being the product form's presets for this shelf), so a client can print
"Automotive > Motorcycle Parts" without fetching the tree. `null` (with
`taxonomy: null`) only on shelves typed before the taxonomy existed, until an
admin converts them.

**`POST /api/v1/stores/:id/categories`** → `201`
```jsonc
{ "categoryId": "cmr…",       // required — the taxonomy node this shelf IS
  "imageUrl": "https://…",    // optional shelf artwork (a URL; no upload here)
  "sortOrder": 0 }            // optional, default 0
```
There is no `name` and no `parentId`: both come from the chosen node. Picking a
deep node **creates its ancestor shelves too**, so one call to add
"Fashion › Women › Sarees" yields the whole chain — and the response is the
shelf for the node that was actually picked.

`categoryId` must name an **active** taxonomy node (`400` otherwise — a seller
must not be able to file their catalog under a category an admin retired).
`409` if the store already has that category. A shelf that is already tagged
with the node is reused rather than duplicated, and an **untagged shelf of the
same name in the same position is adopted** — that is how an "Electronics" typed
before the taxonomy existed becomes the classified one instead of gaining a
twin. A name held by some other shelf is a `409`. Created enabled.

**`PATCH /api/v1/stores/:id/categories/:categoryId`** — partial update;
send any subset (at least one required, `422` otherwise).
```jsonc
{ "isActive": false }        // enable/disable
{ "isFeatured": true }       // show in the homepage Featured Categories row
{ "imageUrl": "https://…" }  // null clears the artwork
{ "sortOrder": 3 }           // lower sorts first; ties fall back to age
```
Presentation and visibility only. `name`, `slug`, `categoryId` and the parent
are all **absent on purpose**: the name is the chosen category's, the slug keeps
shared links working, and re-pointing a shelf at a different category is an
admin action. `isActive` enables/disables the category on the public storefront
(a disabled category hides everything inside it publicly — products and
subcategories; their own flags are untouched). Returns the updated category.

**`DELETE /api/v1/stores/:id/categories/:categoryId`** — `409` if the
category still has products **or subcategories**. → `{ "data": { "id" } }`

> **The variant is the unit of sale.** A product has no price column of its
> own: every product owns at least one variant, and a product *without*
> options carries a single implicit variant named `Default`. Product-level
> `price` / `priceMax` / `stockQuantity` in responses are **derived** from the
> variants and are read-only.
>
> **Variants are combinations of option values.** A product declares ordered
> `optionTypes` — `[{ "name": "Size", "values": ["S","M"] }, { "name":
> "Colour", "values": ["Red","Blue"] }]` — and its variants are **any subset
> of the cartesian product** of those values (at least one; a seller lists
> only the combinations they sell). Each variant carries `optionValues`
> (`{ "Size": "M", "Colour": "Red" }`) and its `name` is **derived** from them
> (values joined `" / "` in type order → `"M / Red"`) — clients never send it.
> Every variant may also carry a **`sku`** (free text ≤ 64, unique within the
> store, case-insensitive → `409` naming the product that holds it), a
> **`compareAtPrice`** (strike-through MRP, must be above `price` → `422`) and
> a **`mediaId`** — one of the product's own images that shows this variant
> (`400` otherwise; `null` = the cover; cleared when that photo is deleted).
> Limits: ≤ 3 option types, ≤ 30 values per type, ≤ 100 combinations; names
> and values ≤ 40 chars, free text (`"500 ml"` is a value — there is no unit
> system).

**`GET /api/v1/stores/:id/products`** — the store's products, newest first.
Each:
```jsonc
{
  "id": "cmr…", "name": "iPhone 17", "slug": "iphone-17", "description": null,
  "price": "89900.00",      // cheapest variant ("from" price); null if nothing sellable
  "priceMax": "109999.00",  // dearest variant — equal to price unless options differ
  "stockQuantity": 28,      // total across variants
  "hasVariants": true,      // false → only the implicit Default variant
  "isDraft": false,         // never published yet — created step by step, not finished
  "completeness": { "percent": 70, "missing": ["description", "specifications"] },  // photo 35 · price 35 · description 20 · specs 10
  "defaultVariant": null,   // { id, price, stockQuantity, sku, compareAtPrice } when hasVariants is false
  "isActive": true,
  // Merchandising — each flag maps to exactly one storefront section
  "isFeatured": false, "isBestSeller": false, "isNewArrival": false,
  "hideFromSearch": false,
  // Where the product sits in the GLOBAL taxonomy, independent of its shelf.
  // null = deliberately unclassified. globalCategory resolves the id to
  // { id, name, slug, pathLabel } so a client can print the full path.
  // Read-only here: it is the shelf's category, set when the shelf was chosen.
  "globalCategoryId": "cmr…", "globalCategory": { "pathLabel": "Electronics > Mobiles" },
  "category": { "id": "cmr…", "name": "Smartphones", "slug": "smartphones", "parentId": "cmr…" },
  "optionTypes": [ { "name": "Storage", "values": ["128 GB", "256 GB"] } ],   // [] for a simple product
  "specifications": [ { "label": "Chip", "value": "A19" } ],                  // ordered; [] = none
  "deliveryRule": { "type": "INCLUDE", "pincodes": ["629154"] } | null,        // own override; null = store default
  "variants": [ { "id", "name", "price", "compareAtPrice", "stockQuantity", "isActive", "sku",
                  "mediaId",                                  // one of media[] (IMAGE), or null = cover
                  "optionValues": { "Storage": "128 GB" }, "createdAt" } ],
  "media":    [ { "id", "type": "IMAGE|VIDEO", "url", "altText", "displayOrder" } ],
  // Product families this one is in — the "Other products" option mode (see PUT …/groups)
  "groups":   [ { "id", "optionName": "Colour", "value": "Maroon",
                  "members": [ { "productId", "name", "slug", "imageUrl", "price", "isDraft",
                                 "value", "position" } ] } ],
  "createdAt": "…"
}
```
`variants` lists **real combinations only, in matrix order** — the implicit
`Default` is never included; edit it through `defaultVariant.id` instead.
Decimals serialize as strings. `media` is ordered (images by `displayOrder` —
the first image is the **cover** — video last); `url` is derived from storage
config, the DB holds only object keys.

**`POST /api/v1/stores/:id/products`** → `201`

Creates a **draft**: disabled, `publishedAt` null, `isDraft: true`. A name
and a category are all it takes — the product exists from that moment and
the seller fills in the rest step by step (photos against the id, options
through `PUT …/options`, everything else through `PATCH`). A simple product
may bring its price along; otherwise the implicit Default variant starts at
₹0 / 0 stock, which the publish guard refuses.
```jsonc
{
  "name": "English Willow Bat",   // required (1–120 chars)
  "categoryId": "cmr…",           // required — a category of this store (400 otherwise)
  "description": "…",             // optional (max 2000)
  "price": 4999,                  // optional (>= 0) — the single variant's price
  "stockQuantity": 20,            // optional (int >= 0)
  "compareAtPrice": 5999,         // optional MRP, must be > price (422 otherwise)
  "sku": "BAT-EW-01"              // optional, unique within the store (409 otherwise)
}
```
Delivery areas, shipping charge and cash on delivery for the product are set
afterwards through `PATCH …/products/:productId` (`deliveryRule`,
`shippingOverride`, `codAvailable` — see below); they default to the store's
settings. Options and their combinations arrive through `PUT …/options`.

`422` with a field-level `issues[]` for a missing name / category or an MRP
not above the price; `400` for a category of another store.

> The wire field is `stockQuantity` (not `stock`) everywhere — request bodies,
> responses and the DB column all use the same name.

**`PATCH /api/v1/stores/:id/products/:productId`** — partial update; send any
subset (at least one field required, `422` otherwise).
```jsonc
{ "name": "…" }              // rename (the slug/public URL never changes)
{ "description": "…" }       // set the description; null (or "") clears it
{ "categoryId": "…" }        // move to another category of the SAME store
{ "isActive": false }        // enable/disable on the storefront
{ "isFeatured": true }       // Featured Products row
{ "isBestSeller": true }     // Best Sellers row
{ "isNewArrival": true }     // New Arrivals row
{ "hideFromSearch": true }   // excluded from search; still browsable by category
{ "specifications": [ { "label": "Material", "value": "Memory foam" } ] }  // ordered rows; null or [] clears
{ "deliveryRule": { "type": "INCLUDE", "pincodes": ["629154"] } }         // own delivery areas; null = follow the store default
{ "shippingOverride": { "type": "FREE" } }                                // own shipping charge; null = follow the store rate
{ "codAvailable": false }                                                 // cash on delivery allowed for this product
```
`categoryId` must reference a category (root or subcategory) of the same
store — anything else is a `400`, exactly as on create. A product's
**`globalCategoryId` is never sent by a client**: it is always the shelf's
`categoryId`, taken on create and re-taken whenever `categoryId` moves the
product to another shelf, so a product's classification can never contradict
where it sits. A product on a legacy untagged shelf stays unclassified until an
admin maps that shelf, which re-files everything on it in the same move. `isActive` controls
storefront visibility (visible publicly only when the product **and** its
category — and, for subcategories, the parent — are active). The `is*`/`hide*`
booleans are **merchandising** flags letting a merchant curate the homepage
without code changes. Each section flag maps to **exactly one** row and
affects nothing else. Price and stock are not here — they live on the
variants (PATCH the variant, or `defaultVariant.id` for an option-less
product) — and neither are option types, which change together with the
variant set through `PUT …/options`. Returns the updated product.

**`DELETE /api/v1/stores/:id/products/:productId`** → `{ "data": { "id" } }`
Variants are deleted with the product.

**Options & variants** — every mutation returns the **full parent product**
(with `optionTypes` and `variants`), so clients can replace one product row
in place. Variants change only **as a set**:

**`PUT /api/v1/stores/:id/products/:productId/options`** — the **full target
state**: every option type and every combination sold (a combination left out
is simply not offered and can be added back later). The server reconciles the
stored variants to it in **one transaction** — rows sent with an `id` are
updated in place (new values, label, price, stock, on/off — so a renamed or
re-priced combination keeps its variant id and every cart line and order
pointing at it), rows without an `id` are created, and stored variants not
referenced are **deleted** (orders keep their snapshot; a cart line pointing
at one revalidates to "no longer available").
```jsonc
{
  "optionTypes": [ { "name": "Size", "values": ["S", "M", "XL"] } ],
  "variants": [
    { "id": "cmr…", "optionValues": { "Size": "S" },  "price": 499, "stockQuantity": 3, "isActive": true, "sku": "TEE-S", "compareAtPrice": 699, "mediaId": "cmr…" },
    { "id": "cmr…", "optionValues": { "Size": "M" },  "price": 499, "stockQuantity": 0, "isActive": false },
    {               "optionValues": { "Size": "XL" }, "price": 549, "stockQuantity": 2,
                    "mediaIds": ["cmrA…", "cmrB…"] }   // new combination with 2 photos
  ]
}
```
**Variant photos** — `variants[].mediaIds` (optional) is the variant's
**ordered photo list** (max 10, no repeats — else `422`; every id an image of
this product — else `400`). The first is its **main photo** and is mirrored
in the variant's `mediaId`. Lists may share photos (one photo can show Pink
and Green). It wins over `mediaId`; a variant with only `mediaId` gets
`[mediaId]`; with neither it has no photos of its own. Photos no variant lists
are "all colours" photos. The wizard picks per colour and sends the same list
for every size of that colour.
Same `422` matrix rules as create; `400 "Variant "…" does not belong to this
product"` for a foreign or stale `id`. `{ "optionTypes": [], "variants": [] }`
turns the product **back into a simple one**: every variant is replaced by a
single `Default` carrying the cheapest price and the summed stock, and the
option data is cleared. There is deliberately no per-variant `POST` or
`DELETE` — a variant *is* a combination, so it cannot exist or vanish on its
own.

**`PATCH /api/v1/stores/:id/products/:productId/variants/:variantId`**
```jsonc
{ "price": 5499, "stockQuantity": 2, "isActive": false,           // all optional; no `name` — it is derived
  "sku": "IP17-256", "compareAtPrice": 5999, "mediaId": "cmr…" }  // null clears each of these three
```
A variant's price can be changed but never cleared; the MRP rule
(`compareAtPrice` above `price`) holds for the resulting state whichever half
is patched. This is also how the price, MRP, stock and SKU of an option-less
product are edited — patch its `defaultVariant.id`.

**Product groups** — the **"Other products"** option mode. Where a typed
option's values become variants *inside* the product, a products option's
values are **other products of the store**: a *family* of separate products
that are the same item on one axis ("Colour": Maroon / Blue / Tan), each with
its own photos, price, offer, stock, variants and URL, **listed like any
other product**. The group only ties them together so each one's storefront
page can switch to the others. Every mutation returns the **full parent
product** (with `groups`), and every member sees the same family from its
own row.

**`PUT /api/v1/stores/:id/products/:productId/groups`** — the **full set** of
families this product is in (set semantics, like `…/options`): a family in
the body is written member-for-member (an existing family on that axis keeps
its id), one missing from the body is dissolved, `{ "groups": [] }` leaves
them all. One transaction. Member order is the storefront's swatch order.
```jsonc
{ "groups": [ { "optionName": "Colour",
                "members": [ { "productId": "cmr…A", "value": "Maroon" },
                             { "productId": "cmr…B", "value": "Blue" } ] } ] }
```
Rules: 2–30 members, the calling product among them, every member a product
of this store; values unique per family (case-insensitive); ≤ 3 option
names per product counting typed options **and** families; an axis is one
kind or the other — `400` when any member carries the same name as a typed
option (and `PUT …/options` refuses a typed option named like one of the
product's families); `409` when a member is already in a *different* family
on that axis. `optionName` is immutable per family — renaming the axis makes
a new family.

**`GET /api/v1/stores/:id/products/:productId/group-candidates?optionName=Colour&q=`**
— the store's other products as candidates for that axis, same shelf first,
each saying why it can or cannot be picked:
```jsonc
[ { "id", "name", "slug", "imageUrl", "price", "isDraft", "category": { "id", "name" }, "sameShelf": true,
    "eligibility": "eligible | in-this-group | in-other-group | has-typed-option | too-many-options",
    "conflictGroup": { "optionName", "otherName" } | null } ]   // set for in-other-group: names another member of that family
```

**`POST /api/v1/stores/:id/products/:productId/copy`** → `201` — a new
**draft** that starts as this product's twin: name (or `{ "name" }` from the
body), shelf, description, specifications, delivery rule, shipping override
and COD copied once. **Not** copied: photos, variants, option types,
merchandising flags, group memberships. The copy is independent from then
on — the wizard's "Create new product for this value" uses it, then adds the
copy to the family through `PUT …/groups`.

A product cannot be **published** (`PATCH …/products/:productId` with
`isActive: true`) without a photo (`400` "Add at least one photo before
enabling this product") or without a price above ₹0 on an active variant
(`400` "Set a price before publishing this product"). The first successful
publish stamps `publishedAt`; from then on `isDraft` is false for good, even
when the product is disabled again. Disabling is always allowed.

**Media** — up to **20 images + 1 video** per product; the image with the
lowest `displayOrder` is the **cover**. Files go to the product-media bucket;
rows store only object keys. Like variants, every mutation returns the **full
parent product**:

**`POST /api/v1/stores/:id/products/:productId/media`** (multipart) → `201`
One `file` part — an image or a video (the content type picks the rule from
`GET /public/media-config`). New images append after existing ones; a 21st
image or 2nd video is a `409`. Oversized → `413`, unsupported type → `400`.

**`PUT /api/v1/stores/:id/products/:productId/media/order`**
```jsonc
{ "mediaIds": ["…", "…"] }   // ALL image ids, in the desired order
```
Reorders the images — the first id becomes the cover. Must be exactly the
product's image ids (`400` otherwise); the video is not part of the ordering.

**`PATCH /api/v1/stores/:id/products/:productId/media/:mediaId`**
```jsonc
{ "altText": "Red cricket bat, front view" }   // null (or "") clears it
```
Metadata only — alt text for accessibility.

**`PUT /api/v1/stores/:id/products/:productId/media/:mediaId/file`** (multipart)
Replace the media item's file, keeping its position and alt text. The new
file must match the slot's type (image→image, video→video; `400` otherwise).

**`DELETE /api/v1/stores/:id/products/:productId/media/:mediaId`**
Removes the media item (and its stored object). Deleting the cover promotes
the next image.

### `GET /api/v1/public/media-config` (no auth)

The upload rules the server enforces, for client-side hints + pre-upload
validation: `{ image | video | logo: { maxMB, contentTypes[] } }` — driven by
the `MEDIA_MAX_*_MB` / `MEDIA_*_TYPES` env vars — plus `images`, where
sized copies of stored images are served (see [Sized images](#get-apiv1publicimageswwidthbucketkey)):

```jsonc
"images": {
  "widths": [320, 640, 960, 1280],   // the only widths served
  "keyPattern": "^(?!derived\\/)…$",   // RegExp source: keys that have sized copies
  "sources": [                       // a stored image's URL is root + key
    { "bucket": "media", "root": "https://…/product_media/", "maxWidth": 1920 },
    { "bucket": "logo",  "root": "https://…/store_logo/",    "maxWidth": 1024 }
  ]                                  // maxWidth = the upload cap = the original's srcset width
}
```

Every upload is also checked
**by its bytes**: a file whose magic bytes are not one of the allowed types is
`400` whatever mimetype it declares (e.g. HTML/SVG renamed to `.png`), and a
mislabelled but valid file is read as the type it really is.

**Every uploaded image is normalized by the server** before it is stored —
product photos, store and marketplace banners, logos: rotated upright from
its EXIF orientation, longest edge capped (**1920 px** for the `image` rule,
**1024 px** for `logo`), metadata stripped, re-encoded as **WebP**. An image
that already meets the rules (WebP/AVIF, upright, within the cap) is stored
as sent. So the stored file (and its URL extension) is usually `.webp`
whatever was uploaded. An image the server cannot decode is `400`. Videos
are stored as uploaded.

---

## Customer Addresses — `/api/v1/addresses` 🔒 customer

The signed-in customer's **address book** (max **10**). Exactly one address
is **primary** — the default suggestion at checkout: the first saved
address is primary automatically, promoting another demotes it in the same
transaction, and deleting the primary promotes the oldest remaining.
Checkout lists these as selectable suggestions; guests simply fill the
form instead.

**`GET /api/v1/addresses`** — primary first, then oldest first. Each:
```jsonc
{ "id", "label",                 // optional list label ("Home", "Work"…)
  "name", "phone", "email",     // email nullable — not every store collects it
  "addressLine", "pincode", "state", "country",
  "isPrimary", "createdAt", "updatedAt" }
```

**`POST /api/v1/addresses`** → `201`
```jsonc
{
  "label": "Home",                          // optional (≤ 40)
  "name": "Ravi Kumar",                     // required (1–100)
  "phone": "+91 98765 43210",               // required — India: any spacing/dashes,
                                            //   +91 / 0091 / leading 0 accepted, must
                                            //   leave 10 digits (not starting 0/1);
                                            //   stored as "+919876543210". Other
                                            //   countries: loose shape, stored as typed
  "email": "ravi@example.com",              // optional
  "addressLine": "12/4 MG Road, Kochi",     // required (1–300)
  "pincode": "682016",                      // required — India: 6-digit PIN, not
                                            //   starting with 0; other countries:
                                            //   3–10 alphanumeric (422 / 400 on PATCH)
  "state": "Kerala",                        // required
  "country": "India",                       // defaults to "India"
  "isPrimary": true                          // optional — first address is
                                             // primary automatically
}
```
`409` on the 11th address.

**`PATCH /api/v1/addresses/:addressId`** — partial update (≥ 1 field).
`isPrimary` accepts **only `true`** (promote; demoting happens by promoting
another). Returns the updated address.

**`DELETE /api/v1/addresses/:addressId`** → `{ "data": { "id" } }` — the
oldest remaining address becomes primary when the primary was deleted.

---

## Customer Cart — `/api/v1/cart` 🔒 customer

The signed-in customer's **durable cart** — one per account, spanning every
store they shop from (orders are still placed one store at a time). Guests
have no server cart: their basket lives in the browser and is merged in at
sign-in, so there is no anonymous variant of this surface.

**The browser owns the cart; the server keeps it.** localStorage stays the
hot path (instant taps, guests, offline) and the storefront mirrors it here,
so a basket survives a new device or a cleared browser. Consequences:

- **Money is never read from this table.** A line is a reference + quantity +
  intent; prices, stock and totals are resolved from the live catalog on
  every read, and checkout re-prices independently.
- **A line always points at a real variant.** `variantId: null` (a product
  without options) resolves to that product's implicit default variant on the
  way in and is returned as `null` again, so the storefront's line identity
  is unchanged. A (product, variant) pair that does not match is rejected.
- **Unresolvable lines are skipped, not rejected.** A tab left open while a
  seller deletes a product would otherwise fail every write from then on. The
  response is the authoritative cart, so the client sees what persisted.
- Limits: **100** lines per cart, quantity **1–999**, `metadata` under
  **2000** serialized characters. Mutations are rate-limited to **120/min**.

Every endpoint answers with the **whole cart**, in the shape:
```jsonc
{
  "lines": [{
    "id",
    "storeSlug", "storeName",
    "productId", "productSlug", "name",
    "variantId",        // null for a product without options
    "variantName",      // null likewise
    "imageUrl",         // the variant's own photo, else the cover, or null
    "price",            // decimal string — LIVE catalog price
    "stockQuantity",    // 0 for anything unbuyable, whatever the reason
    "quantity",
    "status",           // "ACTIVE" | "SAVED"
    "priceAtAdd",       // decimal string — for "cheaper now" hints only
    "unavailableReason",// null | STORE_UNAVAILABLE | PRODUCT_UNAVAILABLE
                        //      | VARIANT_UNAVAILABLE | OUT_OF_STOCK
    "metadata",         // free-form object, or null
    "addedAt"
  }],
  "metadata",           // cart-level free-form object, or null
  "updatedAt"           // null when the customer has no cart yet
}
```

A line is unbuyable when its store is unpublished, its product fails the
public visibility rule (inactive, nothing sellable, or a disabled category
chain), its variant is disabled, or stock is zero. All four report
`stockQuantity: 0`; `unavailableReason` carries the distinction.

**`GET /api/v1/cart`** — the stored cart, re-priced. Empty for a customer
who has never had one.

**`PUT /api/v1/cart`** — replace the whole cart. This is the routine mirror
of the browser's cart: one authoritative write means a removal propagates as
naturally as an addition, with no tombstones and no per-line race.
```jsonc
{
  "lines": [{
    "productId": "ckx…",       // required
    "variantId": "ckv…",       // null / omitted → the product's default variant
    "quantity": 2,             // 1–999
    "status": "ACTIVE",        // optional, defaults to ACTIVE
    "metadata": { }            // optional, free-form
  }],
  "metadata": { }              // optional cart-level blob (coupon, note…)
}
```
Lines kept from the previous state retain their `priceAtAdd` and `addedAt`.
Duplicates that resolve to one variant collapse to the **largest** quantity
(never the sum), so pushing the same cart twice is a no-op. Every stored
quantity (here and in `merge`) is **capped at the variant's live stock** when
it has any; a sold-out variant keeps the requested quantity and reads as
`unavailableReason: "OUT_OF_STOCK"`.

**`POST /api/v1/cart/merge`** — same body; **unions** these lines into the
stored cart instead of replacing it. The sign-in reconciliation: quantities
are taken pairwise as the **larger** of the two (never the sum, so signing
out and back in cannot double a line), and lines only the account knows
about survive untouched. Overflow past 100 lines drops the excess *incoming*
lines rather than failing — a sign-in is never blocked by a full cart.

**`DELETE /api/v1/cart`** — empty the cart everywhere. Idempotent.

**`DELETE /api/v1/cart/stores/:slug`** — empty one store's lines, leaving
the other stores' baskets alone. `404` when the slug is not a store.

**Placing an order clears that store's lines automatically**, server-side and
best-effort, so the basket empties on every device the customer is signed in
on — not just the tab that checked out. It runs only after the placement has
fully succeeded (a gateway failure rolls the order back and leaves the cart
intact), and never fails an order.

---

## Customer Wishlist — `/api/v1/wishlist` 🔒 customer

Products the customer saved with the heart button ("Saved"). One row per
customer per **product** (not variant). There is no guest wishlist: a
guest's heart tap signs in first, then saves.

| Route | Does |
| ----- | ---- |
| `GET /api/v1/wishlist` | Saved products, newest save first — the marketplace product-card shape (as `/public/products`) plus `savedAt`. Only products a shopper can see (store-page visibility on a published store); a hidden one keeps its row and reappears when visible again |
| `GET /api/v1/wishlist/ids` | `string[]` of every saved product id (hidden ones too) — what the hearts read |
| `PUT /api/v1/wishlist/:productId` | Save. Idempotent. `404` if the product is not visible; `409` past 500 saved products. → `{ productId, saved: true }` |
| `DELETE /api/v1/wishlist/:productId` | Un-save. Idempotent. → `{ productId, saved: false }` |

Writes are rate-limited (120/min). Deleting the customer or the product
deletes the row.

---

## Public Stores — `/api/v1/public/stores` (no auth)

The storefront is **multi-page**, so this surface is split per page rather
than returning one catalog blob. That is deliberate: a store with thousands
of products must never ship its whole catalog to render a page. The shell is
fetched once and reused; products are queried a page at a time with all
filtering, sorting and pagination done in SQL.

Every endpoint serves **published** stores only — unknown *and* unpublished
slugs both return `404`, so unpublished stores are indistinguishable from
non-existent ones. One exception: the **owner draft preview**. No auth is
required, but a customer session (cookie or bearer) is still resolved
best-effort — never a `401` — and if the viewer **owns** the store, an
unpublished slug resolves too, so owners can check their storefront before
publishing (the shell's `isPublished: false` tells the client it's a draft).
For any other viewer the `404` behaviour is unchanged.
All endpoints apply the same **visibility rule**: a product appears
only when it is active, has at least one enabled variant, and its whole
category chain is active (a disabled root hides its subcategories' products
too). Decimals serialize as strings.

### `GET /api/v1/public/stores`
Marketplace store **index** — feeds the homepage "Top Stores" rail. A
published store is **listed** only when it has at least **2 visible products
with a photo**; a store below that bar is skipped here (its own page stays
public). Listed stores are ranked, best first, by:
1. **verified** — an admin checked its GSTIN by hand
   (`PATCH /admin/stores/:id/verification`);
2. **delivered orders** — `DELIVERED` orders whose customer is not the store's
   owner (owner test orders never count);
3. **has a logo** before no logo;
4. **visible products with a photo** — more first;
5. `publishedAt` (stamped on a store's **first** publish), newest first, then
   `createdAt`.

`meta.total` counts listed stores only. `isVerified` drives the card's
Verified badge (when and by whom stay admin-only). Each card carries a taste of the catalog:
`productCount` (publicly visible products), `previewImages` (cover-image URLs
of the newest visible products that have a photo, max 4) — both follow the same
visibility rule the store page enforces — and `categories`, the names of the
store's first two **top-level** shelves exactly as the store's own menu lists
them (active, with a visible product somewhere beneath, owner's order), which
is what lets a card say what kind of shop it is ("Poorvika" means nothing;
"Poorvika · Mobiles · Accessories" does). An empty shelf is never named. Empty
array for a store with no such shelves.

| Query      | Type | Default | Notes            |
| ---------- | ---- | ------- | ---------------- |
| `page`     | int  | 1       |                  |
| `pageSize` | int  | 20      | max 100          |

```jsonc
{ "success": true,
  "data": [ { "id", "name", "slug", "logoUrl", "isVerified": true, "publishedAt",
              "productCount": 12, "previewImages": ["https://…", …],
              "categories": ["Mobiles", "Accessories"] } ],
  "meta": { "total", "page", "pageSize", "totalPages" } }
```

### `GET /api/v1/public/stores/:slug`
The storefront **shell** — branding, theme and the category tree, with **no
products**. Small and cacheable; fetched once per store visit.

```jsonc
{ "id", "name", "slug", "logoUrl", "theme",
  "shareImageUrl",                // the logo on a 1200×630 link-preview card (relative
                                  // path, see "Image derivatives" below); null without a logo
  "isPublished",                  // false only on an owner draft preview
  "footer": { … },                // owner-managed footer content, resolved to the
                                  // full shape (see PATCH /stores/:id/footer) — except
                                  // info.gstNumber / info.registrationNumber, which come
                                  // from Business details (profile.tax) when set there;
                                  // the footer's own copies show only when it has none
  "payments": { "acceptOnlinePayment", "acceptCod" },
  "shipping": { "mode": "DELIVERY | PICKUP | BOTH",     // never the pincode lists
                "rate": { "type": "FREE | FLAT", "amount", "freeAbove" } },  // the store's default charge
  "checkout": { "name", "phone", "email", "address", "pincode", "state", "country" },
  "categories": [                 // enabled ROOT categories with something shoppable
    { "id", "name", "slug", "isFeatured",
      "imageUrl",                 // shelf picture, else its taxonomy category's; null = none
      "productCount",             // includes everything beneath it
      "subcategories": [ /* same shape, recursively — any depth */ ] }
  ] }
```
Categories with nothing shoppable are omitted, so the header dropdown never
offers a dead end.

### `GET /api/v1/public/stores/:slug/products`
Paginated product listing — powers the category page and search results.

| Query      | Type   | Default  | Notes                                            |
| ---------- | ------ | -------- | ------------------------------------------------ |
| `category` | string | –        | Category **slug**; covers everything beneath it (`404` if unknown or hidden) |
| `q`        | string | –        | Matches name + description; skips `hideFromSearch` products |
| `section`  | enum   | –        | `featured` · `newArrivals` · `bestSellers` — only products flagged for that homepage row (the "View all" scope) |
| `sort`     | enum   | `newest` | `newest` · `popular` · `bestselling` · `price-asc` · `price-desc` · `alphabetical` |
| `minPrice` / `maxPrice` | number | – | Compared against the "from" price |
| `inStock`  | bool   | –        | Only products with stock                          |
| `page`     | int    | `1`      |                                                   |
| `pageSize` | int    | `20`     | Max `100`                                         |

Returns the **list envelope**: `{ data: [ … ], meta: { total, page, pageSize,
totalPages } }`. Each product is the lean listing shape — variants are
represented by a **count**, never sent in full:
```jsonc
{ "id", "name", "slug", "description",
  "price",          // cheapest sellable variant — the "from" price
  "priceMax",
  "compareAtPrice", // that variant's MRP when above its price (the card's "Sale"); null = no sale
  "stockQuantity",  // total across sellable variants
  "variantCount",   // real options; 0 = simple product, no picker needed
  "category": { "name", "slug" },
  "image": { "url", "altText" } | null }  // COVER image only — a card never needs more
```
`popular` / `bestselling` order by the owner's Best Seller flag then recency —
there is no sales data yet; they become real orderings when orders ship.

### `GET /api/v1/public/banners`
Active **marketplace** banners in admin order — the swipeable 16:9 card row at the top of the
marketplace homepage. Anonymous. Empty until an admin uploads one, and the
homepage then simply opens on Shop by Category.
```jsonc
{ "success": true, "data": [
  { "id": "cmu0…", "title": "Festive sale",
    "imageUrl": "https://…/x.png",              // the one 16:9 image
    "href": "/store/acme",                      // null = render unlinked
    "external": false }                         // true only for a URL banner
] }
```
Inactive rows never leave the server, and a link whose target is unpublished,
suspended or deleted arrives as `href: null` so the banner renders as a plain
image rather than a dead link. Managed through `/admin/banners` (below); the
per-store equivalent is `/stores/:id/banners`.

### `GET /api/v1/public/home-sections`
The **marketplace** homepage's section order and on/off flags, as set in the
admin console (`/admin/home-sections`, below). Anonymous. Always the complete
list in display order — the platform default (below) until an admin saves.
```jsonc
{ "success": true, "data": [
  { "key": "banners", "enabled": true },
  { "key": "intro", "enabled": true },            // always true — holds the <h1>
  { "key": "popularCategories", "enabled": false }, // off by default
  { "key": "continueShopping", "enabled": true },
  { "key": "topStores", "enabled": false },       // hidden from `/`
  { "key": "shopByCategory", "enabled": true, "design": "circles" },
  { "key": "moreToExplore", "enabled": true, "categories": [] }, // category rows
  …                                               // every key, once
] }
```
`design` appears **only** on sections that can be drawn more than one way,
and always on those (missing or unknown → the default, the first listed):
`topStores` — `list` (default) · `cards` · `grid` · `story`;
`shopByCategory` — `tiles` (default) · `circles` · `chips`.
Keys, in default order: `banners` · `intro` (welcome bar: `<h1>`, trust
points) · `popularCategories` (category chips; **off by default**) ·
`continueShopping` · `topStores` · `shopByCategory` · `moreToExplore`
(**category rows** — the key predates the name) · `freshFinds` ·
`recentlyViewed` · `myStores` · `becomeSeller`. Header and
footer are not sections. A key added later lands in its default position,
switched on (`popularCategories`: off); a retired key is dropped.
`categories` appears **only** on `moreToExplore`, always (a list of global
category slugs the admin picked, in row order; `[]` = automatic — see
`GET /public/home-rows`). A list saved before category rows existed (no
`v: 2` in the stored row) is read with `moreToExplore` moved to directly
after `shopByCategory`, once; the next admin save keeps whatever order the
admin then sets.

### `GET /api/v1/public/home-rows`
The marketplace homepage's **category rows** — one product row per category.
Anonymous; cached 60 s on the server.
```jsonc
{ "success": true, "data": [
  { "name": "Women", "slug": "fashion-women",
    "parentName": "Fashion",          // null for a top-level category
    "productCount": 118,              // whole branch, as in GET /public/browse
    "products": [ … ] }               // up to 12, the /public/browse/:slug card shape
] }
```
- **Which categories:** the `categories` the admin picked on `moreToExplore`
  (`/admin/home-sections`), in that order — a picked slug with no
  discoverable product today is skipped. None picked (or none left) →
  **automatic**: walking down from each top-level category, the children with
  6+ products replace their parent; a category with no such child is the row
  itself. Categories named "Other…" are never a row. The 6 biggest win.
- **Inside a row:** the newest 60 of the branch, then **shops take turns** —
  each shop's newest first, then each shop's second newest, … up to 12. No
  hard per-shop cap: a category with one or two shops still fills its row.
- A row with no products is left out; no rows → `[]` (the section hides).

### `GET /api/v1/public/stores/:slug/home`
Homepage merchandising payload — each product section capped at 12, `catalog` at 24.
```jsonc
{ "sections": [ { "key": "banners", "enabled": true }, … ],  // ORDERED
  "banners": [                  // active only, in the owner's order
    { "id": "cmu0…", "title": "Festive sale",
      "imageUrl": "https://…",
      "href": "/store/my-shop/category/fashion",  // null = render unlinked
      "external": false } ],    // true only for a URL banner
  "featuredCategories": [ … ],  // owner-flagged roots, else all top-level
  "featured": [ … ], "newArrivals": [ … ], "bestSellers": [ … ],
  "categoryRows": [             // up to 3 — no flags needed
    { "id": "cmu1…", "name": "Fashion", "slug": "fashion",
      "products": [ … ] } ],
  "catalog": [ … ] }            // newest, whole shop — no flags needed
```
`sections` is the owner's ordered list (see `PATCH …/homepage`) and drives
**both** what the storefront renders and in what order — each entry carrying
its optional `settings` (heading, strapline, layout) exactly as stored. A
section switched **off** comes back with its data array empty and is never
queried.
`banners` is the shopper-facing half of the banner endpoints above: **inactive
rows never leave the server**, and a link whose target has been deleted or
switched off arrives as `href: null` so the banner renders as a plain image
rather than a dead link.
Products use the same listing shape. The three **curated** sections are
strictly flag-driven: a product appears in `featured` / `newArrivals` /
`bestSellers` if and only if the matching flag is set. There is deliberately
**no fallback** — an unflagged one returns `[]` and the storefront omits it.

> Earlier revisions substituted recent products into an empty section, which
> meant flagging a product as a New Arrival also surfaced it under Featured
> Products (that section was empty, so it fell back to everything). A flag now
> means exactly one thing.

`categoryRows` and `catalog` are the **flag-free** sections, and the answer to
the empty storefront that rule leaves behind: a seller who has ticked nothing
still gets a stocked homepage. `categoryRows` is one row of products per
category (up to 3, each the storefront's "View all" link into that category's
own page); `catalog` is the newest products across the whole shop (its "View
all" is the unscoped Shop page). Both are ordinary sections — orderable and
hideable through `PATCH …/homepage` — and both sit below the curated rows by
default, so flagging always outranks them. They are separate sections, never a
substitution inside a curated one.

Which categories `categoryRows` covers follows the same rule as
`featuredCategories`, so starring a category curates both at once: the starred
roots, else the first few. `featuredCategories` itself is navigation rather
than merchandising — the row is headed "Shop by Category", so it lists every
top-level category when the owner has starred none, and narrows to the starred
set otherwise. Within the first 12 (the tiles the storefront draws), a category
with no artwork gets its newest product's photo as `imageUrl`, so no tile falls
back to a bare letter while the category has a photographed product.

### `GET /api/v1/public/stores/:slug/categories/:categorySlug`
Category header + breadcrumb ancestry for the category page.
```jsonc
{ "id", "name", "slug",
  "ancestors": [ { "name", "slug" } ],                       // root first
  "subcategories": [ { "id", "name", "slug", "productCount" } ] }  // direct children; counts include everything beneath
```
A category with a disabled ancestor is itself unreachable (`404`).

### `GET /api/v1/public/stores/:slug/products/:productSlug`
Full product detail — the **only** endpoint that returns variants, because the
product page is where a customer picks one.
```jsonc
{ "id", "name", "slug", "description", "price", "priceMax", "stockQuantity",
  "shareImageUrl",                // cover photo as a link-preview JPEG (relative path,
                                  // see "Image derivatives" below); null without a photo
  "category": { "name", "slug", "ancestors": [ { "name", "slug" } ] },   // root first
  "optionTypes": [ { "name": "Size", "values": ["S", "M", "XL"] } ],     // picker dimensions, in order
  "specifications": [ { "label": "Fabric", "value": "100% cotton" } ],   // ordered; [] → description fallback
  "delivery": { "restricted": false },                          // true = limited to some pincodes (see delivery-check)
  "shipping": { "type": "FLAT", "amount": 80, "freeAbove": 1000,
                "source": "STORE | PRODUCT" },                  // the rate this product advertises (own override or store rate)
  "codAvailable": true,                                         // effective: store accepts COD AND the product allows it
  "compareAtPrice": null, "sku": null,                            // simple products: the single variant's MRP / SKU
  "variants": [ { "id", "name", "price", "compareAtPrice", "sku", "stockQuantity",
                  "mediaId",                                      // the gallery item that shows this variant; null = cover
                  "optionValues": { "Size": "M" } } ],            // enabled combinations only, matrix order
  "media": [ { "id", "type": "IMAGE|VIDEO", "url", "altText" } ], // gallery, cover first
  "groups": [ { "optionName": "Colour", "value": "Maroon",         // product families this one is in
                "members": [ { …listing shape…, "value": "Blue", "isCurrent": false } ] } ],
  "related": [ … ] }                                           // same category, max 8
```
`groups` carries the product's families (the "Other products" option mode)
for the storefront's swatch row: every member the shopper may see as a
listing card plus its `value` on the axis, `isCurrent` marking this page. A
family with nobody else visible is omitted. Members are ordinary products —
each is listed, searchable and reachable by its own URL like any other.
A product with no options arrives with `optionTypes: []` and `variants: []`
(the implicit `Default` is never exposed) and its price/stock come from the
product fields. A value may appear in `optionTypes` with no enabled variant
carrying it — the picker greys such values rather than hiding them.
`delivery.restricted` reflects the product's **effective** delivery rule
(its own override, else the store default) without revealing the pincodes.
`shipping` is likewise the effective rate — informational for the product
page; the order's actual charge is quoted over the whole cart by
`POST …/orders/quote`.

### `GET /api/v1/public/stores/:slug/delivery-check?pincode=629154&productIds=a,b`
Can these products be delivered to one pincode? Each product is judged by
its effective rule — its own `deliveryRule` if set, otherwise the store's
`shipping.deliveryRule` — the **same** evaluation order placement enforces,
so the answer here is never contradicted at checkout. `productIds` is a
comma-separated list (1–100 ids); products that are not publicly visible
are simply absent from `results`.
```jsonc
{ "pincode": "629154",
  "results": [ { "productId": "cmr…", "deliverable": false } ] }
```
Used by the product page (against the signed-in customer's primary address,
or a pincode they typed) and by the checkout (against the chosen address).

---

### `POST /api/v1/public/stores/:slug/orders/quote` (no auth)

The checkout's **price summary** — what placing this cart would cost, priced
exactly as placement prices it. Nothing is written. **The client never
computes money**: subtotal, shipping, tax, discount and total all come from
here, and the same functions run again at placement.
```jsonc
{ "fulfilment": "DELIVERY",        // DELIVERY | PICKUP (pickup ships free)
  "items": [ { "productId": "cmr…", "variantId": null, "quantity": 2 } ] }
```
Response:
```jsonc
{ "fulfilment": "DELIVERY",
  "subtotal": "1198.00", "shippingCharge": "80.00",     // decimal strings
  "shippingMethod": "Standard delivery",               // "Free delivery" · "Standard delivery" · "Store pickup"
  "shippingBasis": { "kind": "STORE_FLAT", "amount": 80, "freeAbove": 1000 },
                                     // PICKUP | STORE_FREE | STORE_FLAT | FREE_ABOVE
                                     // | PRODUCT_FREE | PRODUCT_RATE { amount, productName }
  "tax": "0.00", "discount": "0.00", // reserved — always 0 today (prices are GST-inclusive; no coupons)
  "total": "1278.00",                // = subtotal − discount + shippingCharge + tax
  "paymentMethods": { "online": false, "cod": false,
                      "codUnavailableFor": ["Fragile Vase"] },  // products whose codAvailable=false
  "restrictions": { "cod": null, "pickup": null },
                                     // shopper-facing reason a package rules COD / pickup
                                     // out for this cart (e.g. supplier items); a COD reason
                                     // also sets paymentMethods.cod false. null = allowed —
                                     // always null until a package is plugged in
  "lines": [ { "productId", "variantId", "quantity", "unitPrice", "lineTotal" } ] }
```
Placement refuses COD or pickup with that same reason (`400`).
Visible stores (an owner's draft preview included, via an optional session);
lines that are no longer sellable are **dropped** from the quote rather than
failing it — the cart's own revalidation reports those. Rate-limited
60/min per IP.

### Orders — `POST /api/v1/public/stores/:slug/orders` 🔒 customer → `201`

Place an order with one store. **Requires a signed-in customer** (`401`
without a valid customer token — the checkout page sends guests through
`/login?next=` first); the order is attached to the account that placed
it. **Published stores only** — an owner's draft preview can browse but
never sell.

**`Idempotency-Key` header** (optional, 8–100 chars of `A–Z a–z 0–9 _ -`,
`422` otherwise): one key per checkout attempt — the storefront sends a UUID
generated when the checkout page opens. A repeat with the same key from the
same customer (double-fired button, retry after a lost response, concurrent
duplicate) returns the order the first request created — `201`, same `id`,
stock decremented once — with `payment: null` (the order page's *Pay now*
owns re-opening a gateway session).

```jsonc
{
  "fulfilment": "DELIVERY",          // DELIVERY | PICKUP — must be allowed by
                                     // the store's shipping mode
  "paymentMethod": "COD",            // ONLINE | COD — must be seller-enabled AND
                                     // allowed by every product (codAvailable)
  "affiliateRef": "…",               // optional — attribution token the storefront
                                     // kept from an affiliate link (/a/:token);
                                     // stored as-is, resolved by package/affiliate
  "billingAddress": {                // optional — omit/null = same as delivery
    "name": "Ravi", "phone": null, "address": "12/4 MG Road, Kochi",
    "pincode": "682016", "state": "Kerala", "country": "India" },
  "customer": {                      // validated per the STORE's checkout-field
    "name": "Ravi", "phone": "+91 98765 43210", "email": null,
    "address": "12/4 MG Road, Kochi", // config: enabled fields are required
    "pincode": "682016", "state": "Kerala", "country": "India"
  },                                 // (address fields skipped for PICKUP)
  "customFields": {                  // optional — answers to the store's own
    "qpost1a2b3c": "Kalady"          // questions, keyed by question id
  },
  "items": [                         // references + quantities ONLY — prices
    { "productId": "cmr…", "variantId": null, "quantity": 2 }
  ]                                  // are re-read from the live catalog
}
```

Server-side: every line is re-priced from the catalog (client prices are
never trusted), visibility rules apply, and stock is decremented with a
guarded update inside the transaction — concurrent orders can't oversell
(`409` "just sold out" if they race). Product aggregates recompute in the
same transaction. **Totals** are the same functions the quote endpoint runs:
`total` (grand total) = `subtotal` − `discount` + `shippingCharge` + `tax`,
with shipping from `shippingRates.ts#quoteShipping` (store rate / free-above
/ product overrides; pickup = 0) and `tax`/`discount` reserved at 0. The
charge, its customer-facing `shippingMethod` label and its `shippingBasis`
are snapshotted on the order.

**COD per product:** `400 "Cash on delivery is not available for: "Fragile
Vase" — choose another payment method"` when any line's product has
`codAvailable: false` (the quote's `paymentMethods.cod` said so already).
`billingAddress` is stored only on DELIVERY orders (null = same as the
delivery details).

**Store questions:** `customFields` answers are checked against the store's
`checkout.customFields` — a required one left blank is `400 "Post Office is
required"`, a NUMBER must be a number, a CHOICE must be one of its options,
answers are ≤ 200 chars; DELIVERY questions are skipped for PICKUP and
unknown ids are ignored. They are stored as `Order.customFields` with the
label they were asked under, so renaming a question never rewrites old
orders.

**PIN codes:** `customer.pincode` and `billingAddress.pincode` must be a
6-digit PIN not starting with 0 when the country is India (or not given) —
`400 "Enter a valid 6-digit PIN code"` / `422` for billing; other countries
accept 3–10 alphanumerics. Spaces/dashes inside an Indian PIN are dropped
before the check and in what is stored ("682 001" → "682001") — here and in
the address book.

**Phones:** `customer.phone` (and an optional `billingAddress.phone`) for an
Indian address must reduce to a 10-digit number not starting with 0 or 1
after removing spaces, dashes, brackets and a `+91` / `0091` / `0` prefix —
`400 "Enter a 10-digit mobile number, e.g. 98765 43210"` otherwise (`422` for
billing) — and is stored as `+91XXXXXXXXXX`, so the seller can dial it and
order search matches any run of its digits. Same rule in the address book
(`422` on create, `400` on PATCH).

**Delivery areas** (`DELIVERY` orders): every line's effective pincode rule
(the product's own `deliveryRule`, else the store's `shipping.deliveryRule`)
is checked against `customer.pincode` before anything is written —
`400 "Not deliverable to pincode 629154: "Bat", "Gloves""` names the
offending products. A restricted product with **no pincode** in the payload
(the store does not collect one) is refused too
(`400 "Enter your pincode — …"`) rather than shipped unchecked. Pickup
orders skip the check.

**Payment:** `COD` orders start `paymentStatus: "PENDING"`. `ONLINE` goes
through **Cashfree** when the gateway keys are configured (see
[CASHFREE_PAYMENTS.md](./CASHFREE_PAYMENTS.md)): the order is created
with status **`AWAITING_PAYMENT`** (stock held; the seller does not see it),
a payment session is registered, and the response carries a `payment`
object for the web SDK. The payment moves it to `PENDING` (now the
seller sees it). Still unpaid **60 minutes** after placing, the payments
job cancels it (`cancelReason: "Payment not completed"`, stock restored,
checkout closed, no message sent). If Cashfree rejects the registration the
placement is rolled back (stock restored, order deleted, `502`). Without
keys, the pre-gateway behavior holds: dev **simulates** (instantly `PAID`,
`paymentRef: "DEV-SIMULATED"`), production answers
**`503 "Online payment is not available yet"`**.

Response: the full order —
```jsonc
{ "id", "orderNumber",              // random 8 digits, e.g. "48203917" (orders before Nov 2026: "UM-MDL3X9K2-7QHT")
  "status": "PENDING",             // "AWAITING_PAYMENT" for a gateway order until paid
  "storeName", "storeSlug",
  "fulfilment", "customerName", "customerPhone", "customerEmail",
  "addressLine", "pincode", "state", "country",   // null when not collected
  "billingAddress": { "name", "phone", "addressLine",
                      "pincode", "state", "country" } | null,   // null = same as delivery
  "customFields": [ { "id", "label", "section", "value" } ],    // store-question answers; [] when none
  "subtotal", "shippingCharge", "tax", "discount", "total",     // decimal strings
  "shippingMethod",                 // "Free delivery" · "Standard delivery" · "Store pickup" (null on legacy orders)
  "shippingBasis",                  // why the charge is what it is (see the quote endpoint)
  "paymentMethod", "paymentStatus", "paymentRef",
  "placedAt",
  "confirmedAt", "packedAt", "shippedAt",         // lifecycle stamps — null
  "deliveredAt", "cancelledAt", "cancelReason",   // until the seller gets there
  "items": [ { "id", "productName", "variantName", "sku",
               "productId",         // null once the product is deleted; the feed's g:id
               "productSlug",
               "imageUrl",          // snapshot: the variant's photo, else the cover (key-derived)
               "unitPrice", "quantity", "lineTotal",
               "shipmentId",        // the parcel it went out in — null until sent
               "fulfilledBy" } ],   // set when another party ships the line; null = the store
  "shipments": [],                  // parcels — shape under "Parcels" (Customer Stores)
  "payment": {                      // ONLY on a gateway ONLINE placement —
    "paymentSessionId": "session_…",// feed to the Cashfree web SDK checkout()
    "cfOrderId": "48203917",            // the order id registered with Cashfree
    "mode": "sandbox"               // sandbox | production (SDK load mode)
  }                                 // null on COD / simulated placements
}
```

### `GET /api/v1/public/stores/:slug/orders/:orderId` (optional auth)

Confirmation lookup for the order-success page, keyed by the order's cuid
scoped to its store slug — auth is optional so the confirmation link still
opens in a fresh session. Same shape as above (never includes `payment`) plus
`redacted`: **only the customer who placed the order** gets `redacted: false`
and the full contact + delivery snapshot. Anyone else (anonymous, another
account) gets `redacted: true` with `customerPhone`, `customerEmail`,
`addressLine`, `pincode`, `billingAddress` and a real `paymentRef` nulled (`customFields` → `[]`),
each parcel's `trackingNumber` / `trackingUrl` nulled (a courier's site can
show the delivery address), and `customerName` cut to the first name — a
cuid is time-ordered and leaks through shared links, so it must not unlock
a buyer's address on its own. The buyer's own view carries the tracking but
never the proof-of-delivery photo.
`404` if unknown. An ONLINE order still awaiting payment is
**reconciled against Cashfree** before answering (webhook fallback, at most
once per order every 5 s — the endpoint is public), so the success page
converges on `PAID` by polling this endpoint.

### `GET /api/v1/public/stores/:slug/orders/:orderId/receipt`

The order receipt PDF behind the order link — the same access rule as the order
above, so it is **masked** like the redacted view (phone `+91 98400 •••23`, PIN +
state instead of the street address). `409` until the order is `DELIVERED`, `404` if
unknown. Meta fetches this URL as the document of the `order_delivered_receipt`
WhatsApp template. Headers as the seller copy.

### `POST /api/v1/public/stores/:slug/orders/:orderId/pay` 🔒 customer

"Pay now / retry payment" for an unpaid `ONLINE` order the signed-in
customer placed. Reconciles with Cashfree first, reuses the active payment
session when it is still valid, and registers a fresh Cashfree order
(`orderNumber~R<n>`) once the previous one expired. Answers
`{ "paymentStatus": "PAID" }` when the money already landed, else
`{ "paymentStatus": "PENDING", "payment": { paymentSessionId, cfOrderId,
mode } }`. `409` on COD/cancelled/paid-and-refunded orders; `503` when the
gateway is not configured.

### `POST /api/v1/public/stores/:slug/orders/:orderId/cancel` 🔒 customer

The **buyer** cancels their own order — only while it is still
`AWAITING_PAYMENT` or `PENDING` (the seller has not confirmed it) and not `PAID`/`REFUNDED` (a paid order
needs a real refund, so it goes through the store). Body `{ reason? }`
(optional, ≤ 300 chars). Same effect as the seller's cancel: `CANCELLED`,
`cancelledAt`, `cancelledByCustomer: true`, stock restored, the Cashfree
payment window closed, the buyer emailed and the seller notified (not for
an `AWAITING_PAYMENT` order — the seller never saw it). Returns the
order (unredacted). `409` once confirmed, paid, or already cancelled; `404`
for an order that is not the caller's. 10/min.

### Seller bill link — `/api/v1/public/bills/:token`

The page a seller shares (`/b/{token}` on the storefront). `GET` (optional
auth) answers `{ number, state, store { name, slug }, customerName,
customerPhone (masked "+91 98400 •••23"), fulfilment, items[{ variantId,
productName, variantName, sku, imageUrl, unitPrice, quantity, lineTotal }],
subtotal, shippingCharge, discount, total, note, expiresAt, createdAt, paidAt,
order: { id, orderNumber } | null, payWay, offlineMode }` — `order` only for
the account that owns it. The first `GET` of an OPEN bill (or of an OFFLINE
receipt) stamps `openedAt`. `404` unknown token.

`GET /:token/pdf` (no auth) — the same bill / receipt as a PDF, masked like
the page (phone `•••`, delivery as PIN + state only); `409` cancelled / expired.

`POST /:token/pay` 🔒 customer — body `{ name, phone, address?, pincode?,
state? }` (address, 6-digit pincode and state required for a DELIVERY bill).
Places the bill's order (`source: BILL`, `AWAITING_PAYMENT`, the bill's
prices, stock taken) and opens the payment session — answers `{ orderId,
orderNumber, storeSlug, paid, payment: PaymentSession | null }`; the web
client launches Cashfree checkout with `payment`, which returns to
`/order/{storeSlug}/{orderId}`. Paying again (same account) reuses the open
attempt. Paid (webhook) → the order is `CONFIRMED` and the bill `PAID`.
**Whose order:** the bill's customer (its phone), not the payer — a verified
account with that phone owns it and the payer is kept as `paidByName` /
`paidByPhone`; with no such account it stays the payer's when the phones
match, else it has no owner until someone signs in (OTP) with that phone,
when every unowned BILL order for it moves to their account.
`409` paid / expired / cancelled bill, a paused shop, or another account
paying right now; `409` sold out; `503` no gateway in production.

### `POST /api/v1/payments/webhooks/cashfree` (no auth — HMAC-guarded)

Cashfree's server-to-server payment notification. Authenticity is verified
with `x-webhook-signature` = Base64(HMAC-SHA256(`x-webhook-timestamp` +
raw body, API secret)) — invalid signatures get `401`. Verified
`PAYMENT_SUCCESS_WEBHOOK` events flip the order to `PAID` (after an amount
check) and send the deferred placement emails; `PAYMENT_FAILED_WEBHOOK`
marks a still-pending order `FAILED` (retryable); everything else is
acknowledged and ignored. Idempotent — replays and duplicates are no-ops.
Not rate-limited. Details: [CASHFREE_PAYMENTS.md](./CASHFREE_PAYMENTS.md).

### `POST /api/v1/payments/webhooks/paymenthub` (no auth — HMAC-guarded)

Payment outcomes from **PaymentHub** (Zontechx's payment service — prod
`pay.zontechx.com`, dev `pay.dev.zontechx.com`). Receiver only: UnieMax does
not create hub payments yet (that comes later, feature-flagged), so today no
order has a `paymentIntentId` and the direct Cashfree route above stays the
live path.

**Signature.** `PaymentHub-Signature: t=<unix s>,v1=<hex>` with
`v1 = hex(HMAC-SHA256(PAYMENTHUB_WEBHOOK_SECRET, "<t>.<raw body>"))`, verified
over the exact raw bytes, constant-time; `|now − t| > 300 s` is rejected.
Several `v1=` entries are allowed (any match passes); unknown keys are ignored.

| Response | When |
| --- | --- |
| `503` | `PAYMENTHUB_WEBHOOK_SECRET` unset — fail closed, the hub retries |
| `401` | signature missing, malformed, stale or wrong — nothing processed |
| `400` | signed, but not a valid envelope / event payload |
| `413` | body over 64 KB |
| `200 { received: true }` | processed, a duplicate, ignored (wrong mode, unknown order, unhandled type, mismatch) |
| `500` | a database error — `processedAt` stays null, so the hub's retry reprocesses |

**Body.** `{ id: "evt_…", type, createdAt, mode: "LIVE"|"TEST", data }`.
Production accepts only `LIVE`; other environments accept both. Amounts are
integer paise; `intent.reference` is the order number and `intent.metadata`
carries `{ orderId, storeSlug }`.

| `type` | Effect (forward-only — never un-pays an order) |
| --- | --- |
| `payment.succeeded` | `PENDING`/`FAILED` → `PAID`, `paymentRef = gatewayPaymentId` (or the intent id), then the usual `order.paid` event + placement notifications (refund-required alert if the order was already cancelled). Requires `amountMinor` = order `total` in paise (string maths), `INR`, matching reference/store and an `ONLINE` order — otherwise logged as an error and left alone. `lateCapture: true` is logged for ops review. |
| `payment.failed` / `payment.expired` / `payment.cancelled` | `PENDING` → `FAILED` (retryable, like the Cashfree path). No-op if the order is past `PENDING` or the event is for an intent other than the order's current `paymentIntentId`. |
| `refund.succeeded` / `refund.failed` | Settles the `OrderRefund` row with that `hubRefundId` (or the one being sent for that intent). Succeeded: row `SUCCEEDED`, a still-`PAID` order becomes `REFUNDED` when the whole total went back, the customer gets a push + email. Failed: row `FAILED`, every admin is notified. A successful refund with no row of ours (made by hand in the hub dashboard) is recorded as a new row. |
| `verification.updated` | A hub admin settled a `NEEDS_REVIEW` bank check. Applied to the payout account — or the OPEN pending change — whose `verificationRef` is `data.verification.id` (and `payeeRef` = `store_<storeId>`), with the same mapping as a [save](#payout-bank-accounts--apiv1storesidbank-accounts); `VALID` on a change applies it. Ignored when it is no longer the latest check (the seller sent new details, the change was superseded/withdrawn) or an admin decided manually meanwhile. The seller is notified. |
| `payout.initiated` / `payout.succeeded` / `payout.failed` / `payout.reversed` | A seller payout moved at the gateway. `data.payout` = `{ id, reference, status, amountMinor, gateway?, gatewayRef?, utr?, failureReason? }`; found by `hubPayoutId` = `id`, then our payout id = `reference`. Forward-only (`PENDING → PROCESSING → SUCCEEDED / FAILED`, `SUCCEEDED → REVERSED`); a SUCCEEDED stamps `paidAt`. `amountMinor` must equal the payout amount, else logged and left alone. Every delivery adds a `HUB_WEBHOOK` history event with the payload. See [Seller payouts](#seller-payouts--apiv1adminordersidpayouts--apiv1adminseller-payouts). |
| anything else | Logged and acknowledged. |

The order is found by `Order.paymentIntentId`, then `metadata.orderId`; no
match → logged at error level, `200`. Every delivery is recorded in
`payment_hub_events` (dedupe on the event id), and every order update is a
guarded `updateMany`, so replays and out-of-order delivery are harmless. Not
rate-limited.

### `GET /api/v1/orders` 🔒 customer

The signed-in customer's order history, newest first (max 100) — the
account **Orders** page. Full order shape (same as placement, including
per-item `imageUrl` thumbnails and `shipments[]` — courier + tracking, never
the proof-of-delivery photo). The auth package's `GET /auth/me/orders`
predates this and returns a leaner shape without media.

---

## Marketplace Discovery — `/api/v1/public` (no auth)

Platform-wide, read-only surface behind the marketplace homepage (`/`).
Every query enforces the same visibility rules as the storefront (published
store; product + category chain active; sellable), so search can never
surface something a store page would hide.

### `GET /api/v1/public/search`

Grouped global search across the whole platform. Results are **always
grouped** — stores / categories / products, never interleaved.

| Query   | Type   | Default | Notes                              |
| ------- | ------ | ------- | ---------------------------------- |
| `q`     | string | —       | **required**, 2–120 chars          |
| `limit` | int    | 5       | cap **per group**, max 10          |

```jsonc
{ "success": true, "data": {
  "stores":     [ { "id", "name", "slug", "logoUrl" } ],
  "categories": [ { "id", "name", "slug", "parentName",      // "Cricket" in "Power Sports"
                    "store": { "name", "slug" } } ],
  "products":   [ { "id", "name", "slug", "price", "stockQuantity",
                    "compareAtPrice", "categoryName", "store": { "name", "slug" },
                    "image": { "url", "altText" } | null } ] } }
```

Categories and products carry their **owning store**, because they only
exist inside one (`/store/{storeSlug}/category/{slug}`, `…/product/{slug}`
are their only addresses — there is no global category page). Category hits
require at least one visible product (a hit never lands on an empty page);
product hits respect the owner's `hideFromSearch` flag. Matching is
name-`contains` (categories/products) — the upgrade path at large scale is a
pg_trgm/FTS index behind the same contract.

### `GET /api/v1/public/search/products`

Every product matching `q`, a page at a time — the storefront `/search`
page. Matches the product **name or the name of the shelf it sits on**
(the grouped search above stays name-only). Same visibility rules as
`/public/products`; items share the search product-hit shape; standard list
envelope (`data` + `meta`).

| Query      | Type   | Default  | Notes                                   |
| ---------- | ------ | -------- | --------------------------------------- |
| `q`        | string | —        | **required**, 2–120 chars               |
| `page`     | int    | 1        |                                         |
| `pageSize` | int    | 20       | max 100                                 |
| `sort`     | enum   | `newest` | `newest` · `priceAsc` · `priceDesc` (on `priceMin`) |

### `GET /api/v1/public/products`

Platform-wide product rail — the **newest** discoverable products across all
published stores (feeds the homepage "Fresh Finds" row). Recency-only by
design (no popularity/analytics sort exists yet). Enforces the same rules as
global search: `PUBLIC_PRODUCT_VISIBILITY`, published store, and the owner's
`hideFromSearch` opt-out. Items share the search product-hit shape.

| Query      | Type | Default | Notes   |
| ---------- | ---- | ------- | ------- |
| `page`     | int  | 1       |         |
| `pageSize` | int  | 20      | max 100 |
| `mix`      | enum | —       | `shops`: page 1 only — read the newest 60, then shops take turns (as in `/public/home-rows`), so one shop cannot fill the row. The homepage Fresh Finds row sends it; `/new` does not and stays strictly newest. |

```jsonc
{ "success": true,
  "data": [ { "id", "name", "slug", "price", "stockQuantity",
              "compareAtPrice", "categoryName", "store": { "name", "slug" },
              "image": { "url", "altText" } | null } ],
  "meta": { "total", "page", "pageSize", "totalPages" } }
```

### `GET /api/v1/public/categories`

Homepage "Shop by Category" chips. Categories are per-store (no global
taxonomy), so this aggregates: the most common category **names** across
published stores, grouped case-insensitively (most frequent spelling wins),
ordered by spread, max 12. Only categories with at least one publicly
visible product count — a chip never leads to an empty search. Served from
a 60 s in-process cache.

```jsonc
{ "success": true, "data": [ { "name": "Cricket", "count": 7 }, … ] }
```

### `GET /api/v1/public/stats`

Marketplace trust counters — published stores, publicly visible products,
orders placed (all statuses except `CANCELLED`; orders survive store
deletion, so the count never shrinks) and registered users (customer accounts
that are not blocked). Served from a 60 s in-process cache, so homepage
traffic costs one count-scan per minute. The homepage's Become a Seller panel
shows stores, products and users (orders are served but not shown).

```jsonc
{ "success": true, "data": { "stores": 18, "products": 642, "orders": 97, "users": 1240 } }
```

### `GET /api/v1/public/browse`

Every **global taxonomy** node with at least one discoverable product at or
beneath it, biggest first. Two callers: the marketplace homepage's category
links and the category sitemap — both of which must never point at an empty
page. Direct counts are rolled UP the tree in memory (a product tagged on a
leaf counts towards every ancestor, because every ancestor's page shows it),
so this is one grouped query regardless of taxonomy size. 5 min cache.

```jsonc
{ "success": true,
  "data": [ { "name": "Sports & Fitness", "slug": "sports-fitness",
              "parentSlug": null,          // null = top-level node
              "productCount": 10,
              "imageUrl": "https://…" | null }, … ] }
```

`imageUrl` is the category's **own picture** (uploaded in the admin console,
`PUT /admin/categories/:id/image`), or `null` — never a product photo. It is
the homepage's "Shop by category" tile; `null` draws the category's icon.
This list is cached for 5 minutes, so a new picture can take that long to show.

### `GET /api/v1/public/browse/:slug`

One **global category landing page** (`/c/{slug}`) — the only surface on the
platform addressed by a *kind of product* rather than by a shop, and so the
only one that can rank for a category term rather than a store name.

Built on `StoreProduct.globalCategoryId`: the optional tag placing a product
on the platform taxonomy independently of the shelf its seller filed it
under. A shelf is the seller's merchandising ("KTM > Duke 200"); the tag is
what the thing *is*. Only the second aggregates across stores.

Matches the node **and every descendant**, resolved from the in-memory
taxonomy cache (`getCategoryBranch`) — otherwise `/c/fashion` would be empty
while `/c/fashion-men-jackets` held everything. Same `discoverable` rule as
global search (published store, active chain, sellable, not `hideFromSearch`).
An unknown or disabled slug is `404`, never an empty page.

| Query      | Type   | Default  | Notes                                  |
| ---------- | ------ | -------- | -------------------------------------- |
| `page`     | int    | 1        |                                        |
| `pageSize` | int    | 20       | max 100                                |
| `sort`     | enum   | `newest` | `newest` · `priceAsc` · `priceDesc`    |

Sorting is limited to what the denormalised columns answer without a join.
There is deliberately no relevance/popularity option — neither exists as
data, and an option that silently falls back to newest is worse than none.

The response carries `category`, `children` and `storeCount` **beside** the
usual `data`/`meta`, so one request renders the whole page:

```jsonc
{ "success": true,
  "data": [ /* …marketplace product-hit shape… */ ],
  "meta": { "total", "page", "pageSize", "totalPages" },
  "category": { "id", "name", "slug",
                "path": [ { "name", "slug" } ] },   // root first, SELF LAST
  "children": [ { "name", "slug", "productCount" } ],  // non-empty only
  "storeCount": 5 }  // distinct stores across the WHOLE branch (all pages)
```

`storeCount` is the "from N independent shops" in the page's description —
counted over every page, not just the products on this one.

`children` omits any child whose branch is empty, so a crawler following
these links never lands on a dead end.

---

## Sitemaps — `/api/v1/public` (no auth)

> Why sitemaps and the indexing policy they follow: [`SEO.md`](./SEO.md).

XML sitemaps for the public storefronts. Like the page shells below, they do
not answer the `ok()` / `list()` JSON envelope — the sitemap protocol is
XML. Errors still answer JSON through the central handler.

They live under the API prefix rather than at the site root so the nginx
`/api` proxy every vhost already has serves them with **no new `location`
block**. `frontend/public/robots.txt` declares the index, and a sitemap
declared in `robots.txt` is read for the whole host whatever path it sits at.

Every query reuses `PUBLIC_STORE_VISIBILITY` / `PUBLIC_PRODUCT_VISIBILITY`,
so a sitemap can never advertise a URL a store page would 404 or hide.
Products flagged `hideFromSearch` are additionally excluded — handing one to
Google in a sitemap is the literal opposite of what the flag asks for.

Each file is built from an in-process cache with a **1 hour** TTL and served
with `cache-control: public, max-age=3600`. `<loc>` values are built from
`PUBLIC_WEB_URL` when set, otherwise from the request's own scheme + host
(the SPA and the API share one origin behind nginx, so that is always right).

### `GET /api/v1/public/sitemap.xml`
The sitemap **index**: `sitemap-stores.xml` plus one file per published
store. One file per store on purpose — Search Console reports indexing
coverage per sitemap, so this shape answers "how much of this seller's
catalog is indexed" without any extra reporting.

### `GET /api/v1/public/sitemap-stores.xml`
The marketplace homepage (`/`), the seller landing page (`/sell`), the
"View all" pages (`/categories`, `/shops`, `/new`), the Policies page
(`/policies`) and each policy with a version in force (`/policies/{code}`,
`lastmod` = that version's start), and every
published store's front page (`/store/{slug}`), `lastmod` from the store's
`updatedAt`.

### `GET /api/v1/public/sitemap-categories.xml`
The global category landing pages (`/c/{slug}`) — only nodes that
`GET /public/browse` reports as non-empty, so an empty branch of the taxonomy
is never submitted as a thin page. No `lastmod`: the content changes whenever
any product in the branch changes in any store, and a wrong date is worse
than none.

### `GET /api/v1/public/sitemap-store-{slug}.xml`
One store's own pages: `/store/{slug}`, `/store/{slug}/shop`, each category
that has something to show (itself **or beneath it** — a parent shelf whose
stock lives in its children is a real page), and each publicly visible
product with its `updatedAt` as `lastmod`. Unknown *and* unpublished slugs
both `404`, matching every other public endpoint.

Images use Google's image-sitemap extension
(`xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"`): the store
home lists the logo, each product its photos in gallery order — one
`<image:image><image:loc>` per image, the full-size original's absolute URL
(≤ 1,000 per URL). Location only; Google reads alt text from the page.

Capped at 50,000 URLs per file (the protocol limit).

## Product feed — `/api/v1/public` (no auth)

> What each field means and why it must match the product page:
> [`SEO.md`](./SEO.md) → Product feed.

### `GET /api/v1/public/feeds/products.xml`
Every publicly visible product on the marketplace in Google's RSS 2.0
product-data format (`xmlns:g="http://base.google.com/ns/1.0"`), read by
**Google Merchant Center** and the **Meta catalogue**. Same visibility as the
sitemaps (published, unsuspended store; active product with an active shelf
chain and a price), minus "Hide from Search" products and products with no
photo. One `<item>` per product:

| Field | Value |
| ----- | ----- |
| `g:id` | The product id |
| `g:title` / `g:description` | Name (≤ 150 chars) / the product page's meta description (≤ 5,000) |
| `g:link` | Absolute product page URL |
| `g:image_link` / `g:additional_image_link` | Cover photo / up to 10 more, full-size originals |
| `g:price` / `g:sale_price` | The price of the variant the page opens on (first in-stock in option order, else the first); with an MRP above it, `g:price` = MRP and `g:sale_price` = the selling price. `"1299.00 INR"` |
| `g:availability` | `in_stock` / `out_of_stock` — that variant's stock |
| `g:shipping` | `country` `IN`, `price` = the rate the page advertises (product override, else the store rate; `0.00` when free or at/above `freeAbove`) |
| `g:brand` | The store name (no brand field yet) |
| `g:condition` / `g:identifier_exists` | `new` / `no` |
| `g:product_type` | `{global category} > {store shelf}` (either alone when only one exists) |

**Response** — `application/xml; charset=utf-8`, `cache-control: public,
max-age=3600`; built at most once an hour per origin. Up to 100,000 items.

---

## Image derivatives — `/api/v1/public/images` (no auth)

> Why they exist and where they are used: [`SEO.md`](./SEO.md).

### `GET /api/v1/public/images/share/:bucket/{key}.jpg`
The **link-preview image** (`og:image`) of a product photo: `:bucket` is
`media` (or `logo` — logo previews are store cards now, but links shared
earlier still carry this URL), `{key}` the original's object key, `.jpg`
appended. Clients never build this URL — it arrives as `shareImageUrl` on the
product detail.

Answers `image/jpeg`: upright, longest edge ≤ 1200 px, transparency on
white, under ~300 KB (WhatsApp drops larger preview images).
`cache-control: public, max-age=31536000, immutable` — the key is immutable,
so the image is too. Rendered from the original on the **first** request and
stored at `derived/share/<key>.jpg` in the same bucket; later requests read
the stored copy. Every `media` upload warms it in the background.

| Status | When |
| --- | --- |
| `200` | The image |
| `404` | No original at that key |
| `422` | Unknown bucket, a path not ending in `.jpg`, or not a plain image key (`derived/…`, `..`, non-image extension) |

### `GET /api/v1/public/images/card/logo/{key}.jpg`
The **store card** — the link-preview image (`og:image`) of store pages: the
logo, its blank margin trimmed, centred on a **1200×630** canvas filled with
the logo's own background colour when its edges are one flat colour, white
otherwise. Wide, so WhatsApp shows the large preview rather than the
thumbnail it gives a square logo. `{key}` is the logo's object key, `.jpg`
appended; it arrives as `shareImageUrl` on the public store shell.

Answers `image/jpeg` (typically 10–30 KB), same caching as share images.
Rendered on the **first** request and stored at `derived/card/<key>.jpg` in
the `logo` bucket; every logo upload warms it in the background.

| Status | When |
| --- | --- |
| `200` | The image |
| `404` | No logo at that key |
| `422` | A bucket other than `logo`, a path not ending in `.jpg`, or not a plain image key |

### `GET /api/v1/public/images/w/:width/:bucket/{key}`
A stored image **`:width` px wide** (never enlarged), for `srcset`.
`:width` is one of `images.widths` from `/public/media-config` (320, 640,
960, 1280); `:bucket` + `{key}` are the original's, read off its URL with
`images.sources` (`url = root + key`). The storefront's `MediaImg` builds
these; nothing else needs to.

Answers `image/webp`, upright, `cache-control: public, max-age=31536000,
immutable`. Rendered from the original on the **first** request and stored
at `derived/w{width}/<key minus extension>.webp` in the same bucket; later
requests read the stored copy. Every image upload renders all widths (and its
bucket's preview — share image or store card) in the background.

| Status | When |
| --- | --- |
| `200` | The image |
| `404` | No original at that key |
| `422` | A width not in the list, unknown bucket, or not a plain image key (`derived/…`, `..`, non-image extension) |

---

## Page shells — site root, HTML (no auth)

> Design, per-page head rules and failure modes: [`SEO.md`](./SEO.md). This
> section is the HTTP contract only.

The storefront's built `index.html`, served on the storefront pages' **own
URLs** with that page's `<head>` already written in, so link previews
(WhatsApp, Instagram, Facebook, X, Slack) and crawlers that never run
JavaScript see the page rather than the platform defaults. Mounted at the
root, **not** under `/api/v1`: nginx forwards the browser's navigation to
these paths unchanged (`DEPLOYMENT.md` → Page shells). Not an API a client
calls — the SPA boots from the response exactly as from the static file.

| Route | Pages |
| ----- | ----- |
| `GET /` | The marketplace home (`WebSite` JSON-LD) |
| `GET /sell` | The seller landing page |
| `GET /store/*` | `/store/{slug}` · `/category/{slug}` · `/product/{slug}` · `/shop[?q=][?section=]` · `/support[/{ticketId}]` |
| `GET /c/*` | `/c/{slug}[?page=][&sort=]` |
| `GET /about` · `/contact` · `/refund-policy` · `/shipping-policy` · `/privacy` · `/terms` | The marketplace footer pages. `/privacy` and `/terms` are `noindex, follow` while they are holding pages |
| `GET /categories` · `/shops[?page=]` · `/new[?page=]` | The marketplace "View all" pages (`LISTING_PAGES`). `?page=` > 1 is `noindex, follow` |
| `GET /policies` · `/policies/*` | The public Policies pages (PolicyHub): `/policies` and `/policies/{code}[?version=]`. Unknown or unpublished code → 404; `?version=` is `noindex, follow`. Heads in [`policyhub/README.md`](./policyhub/README.md) §9 and [`SEO.md`](./SEO.md) §5 |

Every URL in the head (`canonical`, `og:url`, `og:image`) is absolute, built
from `PUBLIC_WEB_URL` (else the request's host).

**Response** — `text/html; charset=utf-8`, `cache-control: no-cache` (the
policy nginx gives `index.html`), no helmet headers. The region between
`<!-- seo:start -->` and `<!-- seo:end -->` is replaced with the page's
`<title>`, `description`, `robots`, `canonical`, Open Graph + Twitter tags and
JSON-LD — the same values the page's `useSeo` call writes after mount.
Marketplace pages (everything above except `/store/*`) also get
`<meta name="author" content="Zontechx">`, and the `<!-- shell:operator -->`
marker inside `#root` is replaced with a plain-HTML "UnieMax is a product of
Zontechx" block (address, phone, © line) for crawlers without JavaScript. The
title, description and `og:image` also carry the platform default in
`data-default`; JSON-LD blocks carry `data-seo`.

| Status | When |
| ------ | ---- |
| `200` | The page exists (anonymously visible). Scoped listings — `/shop?q=`, `/shop?section=`, `/c/…?page=2`, `/c/…?sort=` — and support threads are `200` with `noindex, follow`. |
| `404` | Unknown or unpublished store, unknown product / category / `/c/` node, an unknown sub-path, or an undecodable path. Same shell (`noindex, follow`), so the SPA still renders its own not-found screen. |
| `200`, head unchanged | The page data took over 1.5 s or its lookup failed — the shell exactly as built. |
| `503` (text) | No frontend build at `WEB_SHELL_PATH`. nginx replaces it with its static `index.html`. |

Query parameters are read like the SPA reads them and never rejected: `q` is
trimmed, an unknown `section`/`sort` is ignored, an unusable `page` is 1.
Every other parameter (`utm_*`, `fbclid` …) is ignored and never reaches the
canonical. Resolved `200` heads are cached in process for 60 s; `404`s are
not cached.

---

## Categories (Public)

### `GET /api/v1/categories`
List **active** categories.

| Query      | Type    | Default | Notes                                  |
| ---------- | ------- | ------- | -------------------------------------- |
| `q`        | string  | —       | Search by name (case-insensitive)      |
| `parentId` | string  | —       | Filter to children of a category       |
| `rootOnly` | boolean | —       | `true` → top-level categories only     |
| `page`     | number  | 1       |                                        |
| `pageSize` | number  | 20      | max 100                                |

Each item includes `_count: { products, children }`.

### `GET /api/v1/categories/:slug`
Category detail by slug, including `parent` and **active** `children`.
`404` if not found.

### `GET /api/v1/categories/tree`
The whole taxonomy, nested. Depth is unbounded — the shape follows `parentId`,
so "category" and "subcategory" are the same kind of row at different depths.

| Query        | Type    | Default | Notes                                            |
| ------------ | ------- | ------- | ------------------------------------------------ |
| `activeOnly` | boolean | `true`  | Public forces `true`; a disabled node hides its whole branch |

Every node carries its ancestry so a client never has to walk the tree to
label one:
```jsonc
{ "id", "name", "slug", "imageUrl", "displayOrder", "isActive", "parentId",
  "path": [ { "id", "name", "slug" } ],   // root-first, self LAST
  "pathLabel": "Automotive > Motorcycle Parts",
  "depth": 1,                              // 0 for a root
  "childCount": 3,
  "children": [ /* same shape, recursive */ ] }
```

### `GET /api/v1/categories/children`
One level only — the drill-down half of a category selector, so a large
taxonomy never has to ship whole.

| Query         | Type    | Default | Notes                                      |
| ------------- | ------- | ------- | ------------------------------------------ |
| `parentSlug`  | string  | —       | Omit for the **roots**                     |
| `activeOnly`  | boolean | `true`  |                                            |

→ `{ "data": { "parent": Node \| null, "items": [ Node ] } }` — `children` is
empty on these nodes; use `childCount` to decide whether to offer a drill-in.
An unknown or hidden `parentSlug` returns an empty `items`, never the roots.

### `GET /api/v1/categories/search`
Free-text across the taxonomy; each hit carries its full `path`, so "brake"
renders as `Automotive > Motorcycle Parts > Brake Parts`. A node also matches
on its ancestors' names, so `automotive brake` narrows rather than widens.
Ranked name-prefix → name-substring → path-only, shallower first.
Only when nothing matches, **everyday words** are tried
(`modules/category/everydayWords.ts`): "saree", "sari", "साड़ी", "சேலை",
"സാരി", "kurti" → `Fashion > Women`, "kurta"/"dhoti"/"mundu" → `Fashion >
Men`, "atta"/"dal" → `Grocery & Food > Staples`, … (a term that starts a key,
3+ characters, counts) — so a seller's own word finds the right shelf without
changing the taxonomy.

| Query        | Type    | Default | Notes                    |
| ------------ | ------- | ------- | ------------------------ |
| `q`          | string  | —       | required, 1–120 chars    |
| `limit`      | number  | 20      | max 50                   |
| `activeOnly` | boolean | `true`  |                          |

The taxonomy is cached in-process (60 s TTL, dropped on any admin write), so
these three endpoints cost no query in the common case.

---

## Categories (Admin) — `/api/v1/admin/categories` 🔒 admin

All routes require an admin token. Same list query as public, but returns **all**
categories (`isActive` filterable). `GET /tree`, `GET /children` and
`GET /search` exist here too with identical shapes, except that `activeOnly`
defaults to `true` but may be set `false` to include disabled branches — which
is how the console shows a node an admin wants to re-enable.

### `POST /api/v1/admin/categories` → `201`
```jsonc
{
  "name": "Hard Tennis Bats",   // required
  "description": "…",            // optional
  "imageUrl": "https://…",       // optional pasted link (legacy); an uploaded picture wins
  "displayOrder": 0,             // optional
  "isActive": true,              // optional (default true)
  "parentId": "cmr…"             // optional (null/omit for root)
}
```
`slug` is auto-generated and made unique. `parentId` may be any node; the
taxonomy nests to at most `MAX_CATEGORY_DEPTH` (5) levels, root included
(`400` beyond that — also when a move would push a subtree past it). Store
shelves mirror the taxonomy, so this is the storefront's depth too.

`optionTemplates` (`[{ name, values[] }]`, ≤ 3) and `specTemplates`
(`string[]`, ≤ 30) are the product form's **suggestions** for things filed
here — option presets a seller adds with one tap (Size with the usual sizes)
and specification labels pre-filled as empty rows. They inherit down the
tree: every node in `tree` / `children` / `search` answers carries the
effective `optionTemplates` / `specTemplates` plus `templatesFrom` (the
ancestor they come from, or `null` when the node's own). `null` on a node =
inherit again. Seeded once from `scripts/data/categoryPresets.ts`.

### `GET /api/v1/admin/categories/:id`
By id. `404` if not found.

### `PATCH /api/v1/admin/categories/:id`
Partial update (any create field). A category cannot be its own parent (`400`).

### `DELETE /api/v1/admin/categories/:id`
`409` if any store still uses the category (a shelf or a product) or it has sub-categories — disable it instead. → `{ "data": { "id" } }`
Also deletes its uploaded picture.

### `PUT /api/v1/admin/categories/:id/image`
Multipart, one image file. Uploads or replaces the category's picture (the
homepage "Shop by category" tile), clears any pasted `imageUrl`, and deletes
the previous file. → `{ "data": Category }` with `imageUrl` pointing at the
upload. Every category read returns the picture as `imageUrl` (upload first,
else the pasted link); the storage key itself is never returned. `404` if the
category does not exist.

### `DELETE /api/v1/admin/categories/:id/image`
Removes the picture — uploaded file and pasted link alike. → `{ "data": Category }`

---

## Support Tickets — `/api/v1/support` 🔒 customer · `/api/v1/admin/support` 🔒 admin

A tracked conversation raised from inside the app. **Three flows, one
resource**, separated by two columns:

| Raised from | `recipient` | `storeId` | Answered by |
| ----------- | ----------- | --------- | ----------- |
| The account menu's Help & Support | `PLATFORM` | `null` | UnieMax |
| A store's UnieMax Support section | `PLATFORM` | the store | UnieMax |
| A storefront's Help & Support (`/store/{slug}/support`) | `STORE` | the store | **the shop's owner** |

`storeId` alone cannot express the third: a seller writing *about* a store
and a shopper writing *to* it name the same store. Hence `recipient`. The
`scope` filter on the PLATFORM surfaces (`STORE`/`ACCOUNT`) is **derived**
from `storeId` rather than stored, so it can never disagree with the row.

**STORE threads never enter the admin console** — a conversation between a
buyer and a seller is theirs, and `/api/v1/admin/support` 404s on one. A
shopper who needs the platform instead uses the `STORE_REPORT` category on an
account ticket.

Every surface reads and writes the **same thread**, so the rules live in one
service:

- A ticket belonging to someone else is a **404**, never a 403.
- **CLOSED is terminal** — neither side can post to a closed ticket (`409`).
- A customer reply on a **RESOLVED** ticket **reopens** it (→ `OPEN`).
- An admin reply on an **OPEN** ticket moves it to **IN_PROGRESS**.
- `priority` is admin-only input; the reporter never sets or sees it.
- Each account may hold **10** OPEN/IN_PROGRESS tickets at a time (`409`).

Every message and status change notifies the other side (feed + Web Push),
and every admin write appends an audit-trail row.

### `GET /api/v1/public/support-contact` (no auth)

How to reach support without opening a ticket — printed on the seller's
Support page.
→ `{ "data": { "email": "support@uniemax.com", "phone": "+91 7708774542", "hours": "…" } }`

### The ticket shape

```jsonc
{ "id", "ticketNumber": "TKT-MT66KRBQ-FDYR",
  "recipient": "PLATFORM" | "STORE",     // who answers
  "subject", "category", "status", "priority",
  "storeId", "storeName", "storeSlug",   // null for account-level tickets
  "contactEmail", "contactPhone",        // snapshot of how to reach the reporter
  "lastMessageAt", "resolvedAt", "closedAt", "createdAt",
  "messageCount",
  "customer": { "id", "name", "email", "phone" },   // who raised it
  "messages": [                          // detail + every write response
    { "id", "authorType": "CUSTOMER" | "ADMIN", "authorId", "authorName",
      "authorRole": "REPORTER" | "STORE" | "PLATFORM",
      "body", "createdAt" }
  ] }
```

**Render messages from `authorRole`, not `authorType`.** On a STORE thread the
seller replies from a Customer account, so both sides are `CUSTOMER`;
`authorRole` is derived server-side (author vs. the ticket's reporter) so two
clients cannot disagree about who said what.

`category` ∈ `ORDERS | PAYMENTS | PAYOUTS | PRODUCTS | STORE_SETUP |
STORE_REPORT | ACCOUNT | TECHNICAL | OTHER` · `status` ∈ `OPEN | IN_PROGRESS |
RESOLVED | CLOSED` · `priority` ∈ `LOW | NORMAL | HIGH | URGENT`.

The API accepts **any** category from any entry point; which ones are
*offered* is a client decision — `PAYOUTS`/`STORE_SETUP` are seller-only,
`STORE_REPORT` is shopper-to-UnieMax only (reporting a seller *to* that same
seller is not a channel), and a message to a shop offers the four it can act
on.

### `GET /api/v1/support/tickets` 🔒 customer

Query: `page`, `pageSize`, `status`, `storeId` (**id or slug**, ownership
enforced), `scope` (`STORE`/`ACCOUNT`; ignored when `storeId` is given).
**PLATFORM tickets only** — threads with a shop are listed under that shop
(below). Own tickets, most recent activity first. `scope=ACCOUNT` is what
keeps a seller's store threads out of their personal Help & Support list.

### `POST /api/v1/support/tickets` 🔒 customer → `201`

Rate limited to **5 / 10 min**.
```jsonc
{
  "subject": "Payout not received for last week",  // 4–150
  "category": "PAYOUTS",                            // defaults to OTHER
  "message": "…",                                   // 10–4000
  "storeId": "my-store",                            // optional, id or slug
  "contactEmail": "seller@example.com",             // optional — falls back to
  "contactPhone": "+91 98765 43210"                 //   the account's own
}
```

### `GET /api/v1/support/tickets/:ticketId` 🔒 customer
The ticket with its full thread.

### `POST /api/v1/support/tickets/:ticketId/messages` 🔒 customer → `201`
Body `{ "message" }` (10–4000). Rate limited to **20 / 10 min**. Reopens a
RESOLVED ticket; `409` on a CLOSED one.

### `POST /api/v1/support/tickets/:ticketId/close` 🔒 customer
The reporter closing their own ticket. `409` if already closed.

The three endpoints above serve **both** recipients: a reporter's own thread
behaves identically whoever answers it, so only *starting* one is scoped.

### `GET /api/v1/support/stores/:storeRef/tickets` 🔒 customer

The shopper's own threads **with one shop**. `:storeRef` is its slug or id,
resolved by the same public-visibility rule as the storefront — you can only
message a shop you could have bought from, and an unpublished or suspended
one is a `404`. Query: `page`, `pageSize`, `status`.

### `POST /api/v1/support/stores/:storeRef/tickets` 🔒 customer → `201`

Raise one. Body is the create shape **without `storeId`** — the shop is the
path, not a field, since a body that could name a different one would be a way
to post into a store you never opened. Rate limited to **5 / 10 min**.
`400` when the caller owns the store (messaging yourself), `409` past **5**
open threads with that one shop.

### `GET /api/v1/stores/:id/support/tickets` 🔒 customer (store owner)

The **shop's inbox** — what its customers raised. Ownership is enforced per
call; another owner's store is a `404`. Query: `page`, `pageSize`, `q`
(ticket number / subject / customer), `status`, `open` (`"true"`). Sorted
oldest-activity-first under `open`, newest first otherwise; `meta` carries
`openCount` for the store.

### `GET /api/v1/stores/:id/support/tickets/:ticketId` 🔒 customer (store owner)
One thread. A **platform** ticket about this store is a `404` here — that one
is with UnieMax, not with the shop.

### `POST /api/v1/stores/:id/support/tickets/:ticketId/messages` 🔒 customer (store owner) → `201`
Body `{ "message" }`. Notifies the customer; moves OPEN → IN_PROGRESS.

### `PATCH /api/v1/stores/:id/support/tickets/:ticketId` 🔒 customer (store owner)
Body `{ "status" }` — **status only**. `priority` is the platform's triage
vocabulary and is not offered to sellers. A change stamps
`resolvedAt`/`closedAt` and notifies the customer.

### `GET /api/v1/admin/support/tickets` 🔒 admin

Query: `page`, `pageSize`, `q` (ticket number / subject / store / reporter
name or email), `status`, `open` (`"true"` — OPEN + IN_PROGRESS), `category`,
`priority`, `storeId`, `scope` (`STORE` = from sellers, `ACCOUNT` = from
shoppers; ignored when `storeId` is given). **PLATFORM tickets only** — a
shopper's thread with a shop is invisible here, including by direct id.
Sorted **oldest activity first** under `open`, newest first otherwise. `meta`
carries `openCount` — the platform-wide backlog, independent of the current
filter.

### `GET /api/v1/admin/support/tickets/:ticketId` 🔒 admin
The ticket with its full thread.

### `POST /api/v1/admin/support/tickets/:ticketId/messages` 🔒 admin → `201`
Body `{ "message" }`. Notifies the reporter; moves OPEN → IN_PROGRESS.
Audit: `support.reply`.

### `PATCH /api/v1/admin/support/tickets/:ticketId` 🔒 admin

Body `{ "status"?, "priority"? }` — at least one. A status change stamps
`resolvedAt`/`closedAt` (and clears them when it moves away) and notifies the
reporter; a priority change is silent. Audit: `support.status` /
`support.priority`.

---

## Notifications — `/api/v1/notifications` 🔒 customer · `/api/v1/admin/notifications` 🔒 admin

The **same handlers** serve both surfaces; the guard that ran decides whose
feed is read, so a customer token can never reach an admin's notifications.
Every path below exists under both prefixes. Full architecture:
[`PUSH_NOTIFICATIONS.md`](./PUSH_NOTIFICATIONS.md).

### `GET /api/v1/public/push-config` (no auth)

The VAPID public key browsers subscribe with. Public by definition — it
identifies the sender and authorises nothing.
→ `{ "data": { "publicKey": "B…" | null, "enabled": true } }`

### `GET …/notifications`

Query: `page`, `pageSize`, `unreadOnly` (`"true"`/`"false"`).
→ `{ "data": [ { id, kind, title, body, url, data, readAt, createdAt } ], "meta": { … }, "unread": 3 }`

`kind` ∈ `ORDER_PLACED | ORDER_STATUS | PAYMENT | STORE | ACCOUNT | ANNOUNCEMENT | SUPPORT`.
`url` is an in-app path the client navigates to on click.

### `GET …/notifications/unread-count`
→ `{ "data": { "unread": 3, "pushEnabled": true } }` — the bell's badge poll.

### `POST …/notifications/:id/read` · `POST …/notifications/read-all`
→ `{ "data": { "id", "read": true } }` · `{ "data": { "markedRead": 4 } }`
Already-read is not an error; a notification belonging to someone else is a 404.

### `POST …/notifications/subscribe`

Body is the browser's `PushSubscription.toJSON()` verbatim:
```json
{ "endpoint": "https://fcm.googleapis.com/fcm/send/…",
  "keys": { "p256dh": "…", "auth": "…" } }
```
Keyed on `endpoint`, so re-subscribing is idempotent. An endpoint returning
under a different principal is **reassigned** (shared computer).
→ `{ "data": { "id", "subscribed": true, "createdAt" } }`

### `POST …/notifications/unsubscribe`
Body `{ "endpoint" }`. Scoped to the caller — one account cannot silence
another's device. → `{ "data": { "subscribed": false } }`

### `GET …/notifications/devices`
→ `{ "data": [ { id, userAgent, disabledAt, createdAt, lastUsedAt } ] }`
`disabledAt` = the push service permanently rejected it (404/410).

### `POST /api/v1/admin/notifications/broadcast` 🔒 admin

Rate limited to **5/minute**. Body:
```json
{ "audience": "SELLERS", "title": "…", "body": "…", "url": "/stores" }
```
`audience` ∈ `ADMINS` (active admins) · `SELLERS` (customers owning ≥1 store)
· `CUSTOMERS` (every non-blocked customer). Feed rows are written
transactionally; pushes go out in batches afterwards.
→ `{ "data": { "recipients": 128 } }`

---

## WhatsApp Cloud API

`/api/v1/whatsapp` (no auth — Meta's webhook) · `/api/v1/r` (no auth — tracked links) ·
`/api/v1/admin/whatsapp` 🔒 admin. Every route answers **`503`** while
`WA_ENABLED=false` — except `GET /admin/whatsapp/status` and the link redirect. Setup and
curl for each route: [`backend/README.md`](../backend/README.md#whatsapp-cloud-api).

Numbers (`to`, `:waId`) accept any phone shape (`+91 98765-43210`) and are normalised
to Meta's digits-only `wa_id`. **Outside production** a send to a number not in
`WA_DEV_ALLOWED_RECIPIENTS` → `403`. A contact who sent STOP/UNSUBSCRIBE → `409`
until they send START.

**Graph API refusals** keep the envelope and add Meta's error `code`:
```jsonc
{ "success": false, "statusCode": 400, "error": "Bad Request",
  "code": 132001, "message": "template name does not exist in the translation" }
```
`429` = Meta throttling (codes 4, 80007, 130429, 131048, 131056) · `502` = our token
(190 — the message names `WA_ACCESS_TOKEN`) or Meta down/unreachable · `400` = any other Meta 4xx (bad template, params, number).

**Mappings.** Campaigns and automations fill a template per person with a `mapping`:
```jsonc
{ "body":    [{ "value": "{seller_name}", "fallback": "there" }, { "value": "{store_name}" }],
  "buttons": [{ "value": "{store_slug}/products", "track": false },
              { "value": "https://uniemax.com/store/{store_slug}", "track": true }],
  "header":  { "type": "image", "link": "https://…/banner.jpg" } }   // or null
```
One `body` entry per `{{n}}`, one `buttons` entry per dynamic URL button, `header` when
the template has a media header. `{field}` placeholders come from the audience
(`GET /fields`); a `fallback` covers an empty field, and with none that person is
skipped. `track: true` (campaigns only) makes `value` the destination and fills the
button with a click-counting code — the template's link must end in `/api/v1/r/{{1}}`.

### `GET /api/v1/whatsapp/webhook` (no auth)
Meta's handshake. `hub.mode=subscribe` and `hub.verify_token` = `WA_VERIFY_TOKEN` →
`200` with `hub.challenge` as `text/plain`; anything else → `403`.

### `POST /api/v1/whatsapp/webhook` (no auth — HMAC-guarded)
`X-Hub-Signature-256` must equal `sha256=` + hex HMAC-SHA256(`WA_APP_SECRET`, raw body)
→ else `401`. Verified events get `200 { "received": true }` at once and are processed
after the reply: the raw payload is stored; each new inbound message is saved (text,
button/interactive reply title, media id + caption) and updates its contact (profile
name, 24h window, `unreadCount` + 1, conversation reopened). A text of exactly
STOP/UNSUBSCRIBE opts the contact out and clears marketing consent; START opts back in
and records consent (`source: "start"`). `statuses[]` are stored once per (wamid,
status), advance the message's `lastStatus` (never backwards) and, when `failed`, bump
the campaign's `failed` counter. Idempotent — Meta's retries are no-ops. Not rate-limited.

### `GET /api/v1/r/:code` (no auth)
A tracked campaign button. Counts the click (`clicks`, first/last time) and `302`s to the
destination; an unknown code goes to the site's home page. `Cache-Control: no-store`.
Works even while WhatsApp is switched off.

### `GET /api/v1/admin/whatsapp/status` 🔒 admin
Answers even while disabled — the console's first call. No secrets:
```jsonc
{ "data": { "enabled": true, "production": false, "phoneNumberId": "…", "wabaId": "…",
    "graphVersion": "v21.0", "sendRatePerSec": 20,
    "allowlist": ["919876543210"],          // null in production
    "lastWebhookAt": "2026-10-13T…" } }      // null = Meta has never reached us
```

### `GET /api/v1/admin/whatsapp/overview` 🔒 admin
The last 30 days plus the number's health from Meta (cached 5 min):
```jsonc
{ "data": { "since": "…",
    "phone": { "number": "+91 …", "name": "UnieMax", "qualityRating": "GREEN",   // GREEN | YELLOW | RED | UNKNOWN
               "messagingLimit": "TIER_1K", "nameStatus": "APPROVED", "status": "CONNECTED" },
    "phoneError": null,                     // set (and phone null) when Meta can't be read
    "messages": { "sent", "delivered", "read", "failed", "received", "fromAutomations", "clicks" },
    "contacts": { "total", "optedIn", "optedOut" },
    "activeCampaigns": 1,                   // scheduled + sending + paused
    "daily": [{ "day": "2026-10-13T00:00:00.000Z", "direction": "OUT", "count": 42 }],  // India-time days
    "recentCampaigns": [{ "id", "name", "status", "total", "sent", "failed", "createdAt", "scheduledAt" }] } }
```

### Sending

#### `POST /api/v1/admin/whatsapp/send-template` 🔒 admin
```jsonc
{ "to": "+919876543210", "templateName": "order_update", "languageCode": "en",
  "bodyParams": ["Asha", "48203917"],          // {{1}}… in order (≤ 50)
  "buttonParams": ["sabse-kart/products"],    // one per dynamic URL button — the part after its fixed prefix
  "header": { "type": "image", "link": "https://…" } }   // required iff the template has a media header; else null
```
Checked against the WABA's template list (cached 60 s) **before** calling Meta — no
template with that name **and** language, a template that can't be sent, or a value /
button count / media header that doesn't match → `422` saying which (e.g. *Template
"order_delivered" has no "en_US" version — use "en"*). Skipped only when Meta
can't list templates; Meta then decides. Saved as an outbound message with
`lastStatus: "accepted"` and, as `body`, the template text with the values filled in.
→ `{ "data": <Meta's response + "recordId"> }` (`messages[0].id` is the wamid).

#### `POST /api/v1/admin/whatsapp/send-text` 🔒 admin
`{ "to": "919876543210", "text": "…" }` (≤ 4096 chars). Only within **24h** of the
contact's last inbound message — else `422 "24h window closed, use a template"`.

#### `POST /api/v1/admin/whatsapp/send-media` 🔒 admin
`{ "to", "type": "image" | "video" | "document", "link": "https://…", "caption"?, "filename"? }`.
Same 24h rule as send-text. Meta fetches `link`, so it must be public.

#### `POST /api/v1/admin/whatsapp/media` 🔒 admin (multipart)
One file (`file`): JPEG or PNG photo, or MP4 video (else `400`), stored in the media
bucket under `whatsapp/`. → `{ "url": "<public URL>", "type": "image" | "video" }` — for
send-media or a template's media header. 30/min.

#### `GET /api/v1/admin/whatsapp/templates?refresh=` 🔒 admin
The WABA's templates from Meta (all statuses), cached 60 s; `refresh=true` skips the
cache. Each: `name`, `language`, `status`, `category`, `header` (text header),
`headerMedia` (`image` | `video` | `document` | null — must be supplied on send), `body`,
`footer`, `buttons` (labels), `paramCount` (highest `{{n}}`), `urlButtons`
(`[{ index, text, url }]` — link buttons ending in `{{1}}`, one value each), `sendable`,
`reason`. Not sendable = not approved, named variables, a header text variable or a
location header. Sendable first.

### Inbox

#### `GET /api/v1/admin/whatsapp/contacts?q=&filter=&tag=&page=&pageSize=` 🔒 admin
The inbox, most recent conversation first. `q` matches name or number; `filter` =
`unread` · `open` · `done` · `window` (reply window open) · `optedIn` (marketing consent)
· `optedOut`; `tag` = has that tag. Each row: `waId`, `name`, `optedOut`,
`marketingOptInAt`, `marketingOptInSource`, `tags`, `unreadCount`, `inboxState`
(`OPEN`/`DONE`), `lastInboundAt`, `lastMessageAt`, `windowClosesAt` (null = closed) and
`lastMessage` (`direction`, `type`, `body`, `templateName`, `lastStatus`, `createdAt`) or null.

#### `GET /api/v1/admin/whatsapp/contacts/:waId` 🔒 admin
One contact (the row fields above) plus `messageCount`, `createdAt` and `profiles` — who
the number is on the platform, matched on its last 10 digits:
`{ "stores": [{ id, name, slug, isPublished, suspendedAt }], "customers": [{ id, name, email, orderCount }] }`.
Unknown → `404`.

#### `PATCH /api/v1/admin/whatsapp/contacts/:waId` 🔒 admin
`{ "inboxState"?: "OPEN" | "DONE", "tags"?: ["vip"], "marketingOptIn"?: true | false }` →
the contact as above. Tags are lower-case letters, digits, space, `-`, `_` (≤ 40 chars,
≤ 20). `marketingOptIn: true` records consent (`source: "admin"`) — refused `409` for a
contact who sent STOP; `false` clears it. Consent changes are audited.

#### `POST /api/v1/admin/whatsapp/contacts/:waId/read` 🔒 admin
Clears `unreadCount`. → `{ "read": true }`.

#### `POST /api/v1/admin/whatsapp/contacts/import` 🔒 admin
```jsonc
{ "rows": [{ "phone": "98765 43210", "name": "Asha", "tags": ["vip"], "optIn": true }],  // ≤ 5 000
  "tags": ["expo-2026"] }   // added to every row
```
Creates new contacts, merges tags into existing ones, fills a missing name, and records
consent (`source: "import"`) where `optIn` — an import never removes consent. Numbers
are normalised (a bare 10-digit Indian mobile gets 91). Nothing is sent.
→ `{ "created", "updated", "invalid": ["…"], "invalidCount" }`. 10/min; audited.

#### `GET /api/v1/admin/whatsapp/tags` 🔒 admin
`[{ "tag": "vip", "count": 12 }]`, most used first (≤ 200).

#### `GET /api/v1/admin/whatsapp/messages/:waId?page=&pageSize=` 🔒 admin
The conversation, newest first, paginated (`list` envelope). Each row: `id`, `wamid`,
`direction` (`IN`/`OUT`), `type`, `body`, `mediaId`, `templateName`, `lastStatus`,
`errorCode` / `errorTitle` / `errorDetails` (Meta's reason when `failed` — refused at
send or failed later by webhook; otherwise null), `campaignId`, `createdAt`. Unknown
contact → `404`.

#### Quick replies 🔒 admin
`GET /quick-replies` → `[{ id, title, body }]` by title · `POST /quick-replies`
`{ "title" (≤ 60), "body" (≤ 4096) }` → `201` · `PUT /quick-replies/:id` (same body) ·
`DELETE /quick-replies/:id` → `{ "deleted": true }`. Unknown id → `404`.

### Audiences

An **audience** is one of:
```jsonc
{ "kind": "sellers", "filters": {
    "setup": "incomplete",          // or "complete"
    "setupBelow": 50,               // setup % under this
    "published": true, "hasProducts": false,
    "orders": "none",               // or "any"
    "noOrdersInDays": 14, "joinedWithinDays": 30, "state": "Kerala",
    "storeIds": ["…"] } }           // all optional; suspended stores never included
{ "kind": "contacts", "filters": { "tags": ["vip"], "optedIn": true } }   // tags = any of
{ "kind": "segment", "segmentId": "…" }
{ "kind": "campaign", "campaignId": "…", "filter": "not_read" }   // retarget: failed | not_delivered | not_read | read | clicked | not_clicked | replied | not_replied
{ "kind": "list", "rows": [{ "phone": "919876543210", "fields": { "name": "Asha", "city": "Kochi" } }] }   // ≤ 10 000
```
Resolved when used, from live data. A seller is reached on the store's contact phone,
else the owner's login phone; one number appears once (the first store). Seller fields:
`seller_name`, `store_name`, `store_slug`, `store_url`, `dashboard_url`, `setup_percent`,
`pending_steps`, `product_count`, `order_count`, `city`, `state`, `phone`. Contacts:
`name`, `phone`. A list: its columns plus `phone`. A retarget re-resolves the original
audience (fresh field values) and keeps the people matching `filter`; "replied" = an
inbound message within 7 days of theirs.

#### `GET /api/v1/admin/whatsapp/fields` 🔒 admin
The field catalogue: `{ "sellers": [{ key, label, example }], "contacts": […], "orders": […] }`.

#### `POST /api/v1/admin/whatsapp/audiences/preview` 🔒 admin
`{ "audience": <audience> }` →
`{ "total", "invalid", "duplicates", "optedOut", "optedIn", "fieldKind": "sellers" | "contacts" | "list", "sample": [{ waId, name, storeId, fields }] }`
(sample ≤ 20).

#### Segments 🔒 admin
`GET /segments` → each `{ id, name, definition, createdAt, updatedAt, count }` (`count` =
current size, null if it can't be resolved) · `POST /segments`
`{ "name", "definition": <sellers or contacts audience> }` → `201` · `PUT /segments/:id` ·
`DELETE /segments/:id` → `{ "deleted": true }`.

#### `GET /api/v1/admin/whatsapp/stores/search?q=` 🔒 admin
Up to 20 live stores by name or slug — `[{ id, name, slug, isPublished }]` — for picking
`storeIds`.

### Campaigns

A **draft**:
```jsonc
{ "name": "Finish your store", "templateName": "seller_setup_pending", "languageCode": "en",
  "audience": <audience>, "mapping": <mapping>,
  "requireOptIn": false,          // only people with marketing consent
  "frequencyCapHours": 48,        // skip anyone sent any campaign message in the last N h (0 = off, ≤ 720)
  "scheduledAt": null }           // ISO time to start; null or past = now
```
Checks (`422`): the template exists in that language and can be sent; the mapping has one
entry per `{{n}}` and per dynamic URL button and a header iff the template has a media
header (of the same type); a tracked button's template link ends in `/api/v1/r/{{1}}`.
`503` while Meta's template list can't be read. Per person, the reason they are skipped:
*Not on the test allowlist* (non-production) · *Opted out (STOP)* · *No marketing
consent* · *Messaged in the last Nh* · *Missing value for {{2}}*.

#### `POST /api/v1/admin/whatsapp/campaigns/preview` 🔒 admin
A draft → what would happen, nothing sent:
`{ "total", "eligible", "skipped": { "<reason>": n }, "invalid", "duplicates", "category", "sample": [{ waId, name, body, buttons: [{ text, url }] }] }`
(sample ≤ 5 filled-in messages).

#### `POST /api/v1/admin/whatsapp/campaigns/test` 🔒 admin
A draft plus `"to"` → sends the template to that number with the **first eligible
person's** values (tracked links work). → `{ "usedValuesOf": "Rahul" }`. 10/min; audited.

#### `POST /api/v1/admin/whatsapp/campaigns` 🔒 admin → `202`
A draft → resolves the audience **once** into recipient rows (PENDING, or SKIPPED with the
reason), creates the tracked-link codes, and returns
`{ "campaignId", "eligible", "skipped" }`. `422` when no one is eligible. Status
`SCHEDULED` (when `scheduledAt` is > 30 s away) or `SENDING`. A background sender works
through PENDING rows at `WA_SEND_RATE_PER_SEC`, re-checking opt-out and the frequency
cap at send time; it survives restarts (a row caught mid-send becomes FAILED, never
resent) and backs off a minute on Meta throttling. 10/min; audited.

#### `POST /api/v1/admin/whatsapp/campaigns/:id/control` 🔒 admin
`{ "action": "pause" | "resume" | "cancel" }` → the campaign (as GET). Pause: SENDING or
SCHEDULED → PAUSED. Resume: PAUSED → SCHEDULED (time still ahead) or SENDING. Cancel:
remaining PENDING rows become SKIPPED ("Cancelled"), status CANCELLED. Otherwise `409`.

#### `GET /api/v1/admin/whatsapp/campaigns?page=&pageSize=` 🔒 admin
Newest first: `id`, `name`, `templateName`, `languageCode`, `category`, `status`
(`SCHEDULED` · `SENDING` · `PAUSED` · `COMPLETED` · `CANCELLED`), `scheduledAt`,
`startedAt`, `finishedAt`, `total`, `sent`, `skipped`, `failed`, `createdAt`.

#### `GET /api/v1/admin/whatsapp/campaigns/:id` 🔒 admin
```jsonc
{ "data": { …the row, "audience": { "kind": "sellers", … },   // a list reports { kind, rows: <count> }
    "mapping": <mapping>, "requireOptIn": true, "frequencyCapHours": 48,
    "statuses": { "accepted": 3, "sent": 40, "delivered": 300, "read": 137, "failed": 8 },
    "queue": { "pending": 0, "sent": 480, "skipped": 12, "failed": 1 },
    "engagement": { "clicks": 95, "clickers": 80, "replied": 14 },   // clicks/clickers null without a tracked button
    "skipReasons": [{ "reason": "No marketing consent", "count": 10 }],
    "failures": [{ "errorCode": 131042, "errorTitle": "Business eligibility payment issue", "count": 8 }] } }
```
Counters: `sent` = accepted by Meta; `failed` = refused at send **or** reported failed
later (so a message can count in both). `statuses` = each message's latest status.

#### `GET /api/v1/admin/whatsapp/campaigns/:id/recipients?status=&page=&pageSize=` 🔒 admin
`status` = `pending` · `skipped` · `failed` · `sent` · `delivered` · `read` · `clicked` ·
`replied`. Each: `id`, `waId`, `name`, `status` (queue), `note` (skip/fail reason),
`processedAt`, `lastStatus`, `errorCode`, `errorTitle`, `clicked`.

#### `GET /api/v1/admin/whatsapp/campaigns/:id/recipients.csv` 🔒 admin
Every recipient as CSV (`phone, name, queue, delivery, clicked, replied, note,
processed_at`), formula-safe, as an attachment.

### Automations

Registry (`whatsapp.automations.ts`), each with its own template + mapping:
`seller_setup_followup` (store not set up N days after creation — `config.days`, default
`[1, 3, 7]`, ≤ 5 days of 1–60; default template `seller_setup_pending`) ·
`store_published` · `first_order` (order fields `order_number`, `order_total`,
`customer_name` added) · `inactive_store` (published, no order for
`config.days`, default 14, 7–90). A scanner runs every 5 min between 09:00 and 21:00
India time; each event fires once; only events after `enabledAt` count; marketing
templates go only to sellers with consent.

#### `GET /api/v1/admin/whatsapp/automations` 🔒 admin
Each: `key`, `title`, `description`, `fieldKind` (`sellers` | `sellerOrders`),
`configFields`, `enabled`, `enabledAt`, `templateName`, `languageCode`, `mapping`,
`config`, `last7Days: { sent, skipped, failed }`, `lastRunAt`.

#### `PUT /api/v1/admin/whatsapp/automations/:key` 🔒 admin
`{ "enabled", "templateName", "languageCode", "mapping", "config" }`. Switching on needs
a template whose mapping fits (`422` otherwise) and sets `enabledAt` to now. Tracking is
not used (`track` is forced false). Unknown key → `404`. Audited.

#### `GET /api/v1/admin/whatsapp/automations/:key/runs?page=&pageSize=` 🔒 admin
What it did, newest first: `refKey` (the event), `waId`, `storeId`, `storeName`, `status`
(`SENT` · `SKIPPED` · `FAILED` · `PENDING`), `note`, `messageId`, `createdAt`.

### Seller reminders

#### `GET /api/v1/admin/whatsapp/stores/:id/reminders` 🔒 admin
Seller reminders for one store (`:id` = id or slug; unknown → `404`):
```jsonc
{
  "recipient": { "phone": "+919876543210", "waId": "919876543210", "source": "business" }, // or "owner"; null = no usable phone
  "optedOut": false,
  "reminders": [{
    "key": "setup",                    // setup | catalog | address | tax | payout | tip
    "step": null,                      // readiness step key for the step reminders
    "templateName": "seller_setup_pending",
    "language": "en",                  // the template's approved language
    "category": "UTILITY",             // null while Meta's list is unavailable
    "available": true,
    "reason": null,                    // why not: no phone, opted out, step complete, template problem, sent in the last 24h
    "preview": "Hi Rahul, the setup for …", // filled body; null while Meta's list is unavailable
    "lastSent": { "at": "…", "status": "delivered" } // latest send of this template to this number, or null
  }]
}
```

#### `POST /api/v1/admin/whatsapp/stores/:id/reminders` 🔒 admin
Body `{ "key": "setup" | "catalog" | "address" | "tax" | "payout" | "tip" }`. Sends that
template to the store's recipient, filled from the store's live readiness (no values
from the client), and answers with the refreshed state above. `409` = opted out or the
same reminder was sent to this number in the last 24h (failed sends don't count);
`422` = no phone, nothing outstanding / step already complete, or the template doesn't
match (name, language, value or button count). Opt-out, dev allowlist (`403`) and Meta
errors as for `send-template`. Rate limit 30/min. Audited as `whatsapp.seller_reminder`.

---

## Dropshipping — `/api/v1/dropship` (and `/api/v1/admin/dropship`)

Served by `package/dropship`, always registered (D-56).
Its endpoints, rules and status
are documented only in the knowledge base: [`docs/dropshipping/`](./dropshipping/README.md)
— API tables in [suppliers](./dropshipping/suppliers/context.md),
[supplier-products](./dropshipping/supplier-products/context.md)
and [admin](./dropshipping/admin/context.md).

---

## Policies (PolicyHub) — `/api/v1/policies` (no auth) · `/api/v1/admin/policies` 🔒 admin

Served by `package/policy`. Platform policies with versions (first: the seller
payout policy `PYO-001`). Public routes return only published versions that
have started, with no admin fields; `GET /api/v1/policies` lists every policy
with a version in force (for the public `/policies` page). Admin: any admin reads and edits the
draft; creating a policy and publishing need **SUPER_ADMIN** (`403` otherwise).
Endpoint tables, request bodies and errors live only in the knowledge base:
[`docs/policyhub/README.md`](./policyhub/README.md) §8.

---

## Affiliate Marketing — `/api/v1/affiliate`

Served by `package/affiliate` (see `docs/BACKEND_CONTEXT.md` and
`docs/AFFILIATE.md`). Every affiliate route — seller, partner, public and
admin — sits under this one prefix. Money fields are plain numbers here
(already rounded to 2 dp server-side), not decimal strings.

Shared shapes:

```jsonc
// Commission — one per order line
{ "id": "…", "storeId": "…", "storeName": "ABC Fashion", "orderId": "…",
  "orderNumber": "48203917", "productName": "Premium Jacket", "lineTotal": 2499,
  "commissionType": "PERCENTAGE",     // PERCENTAGE | FIXED (snapshot)
  "commissionRate": 10, "amount": 249.9,
  "status": "PENDING",                // PENDING | APPROVED | PAID | CANCELLED | REVERSED | REJECTED
  "maturesAt": null,                  // set on delivery = deliveredAt + holdDays
  "approvedAt": null, "paidAt": null, "note": null, "createdAt": "…",
  "affiliate": { "id": "…", "displayName": "Rahul" } }

// Totals (seller summary / partner profile)
{ "orders": 12, "sales": 48250, "pending": 850, "approved": 1820, "paid": 4250 }
```

### Seller — `/api/v1/affiliate/seller/stores/:storeId/**` 🔒 customer (store owner)

`:storeId` is the store id **or slug**; a store the caller does not own is a
`404`. Percentage rates are capped by `AFFILIATE_MAX_PERCENT` (default 50) —
above it → `400`.

- `GET …/summary` → Totals + `{ partners, clicks }`.
- `GET …/program` · `PATCH …/program` — `{ enabled?, commissionType?,
  commissionRate?, attributionDays? (1–180), holdDays? (0–90) }`. The row is
  created with defaults (off, 10 %, 30 days, 7 days) the first time it is
  read.
- `GET …/products?page&pageSize&q` (list envelope) — the store's active
  products with `{ enabled, commissionType, commissionRate, hasOverride }`
  resolved per product.
- `PATCH …/products/:productId` — `{ enabled?, commissionType?,
  commissionRate? }`; `null` rate clears the override. A rule equal to the
  programme default is deleted rather than stored.
- `GET …/invitations` · `POST …/invitations` → `201` — `{ name, email,
  commissionType?, commissionRate? }` (programme must be enabled → else
  `400`). Emails the invitee and returns the invitation with its `url`
  (`{PUBLIC_WEB_URL}/affiliate/invite/{token}`); expires after
  `AFFILIATE_INVITE_DAYS` (14). `DELETE …/invitations/:id` withdraws a pending
  one (`404` otherwise).
- `GET …/partners` — partnerships with `{ name, status (ACTIVE | PAUSED |
  REMOVED), accountStatus, commissionType, commissionRate, hasOverride,
  commissions, earned, joinedAt }`. `PATCH …/partners/:id` — `{ status?,
  commissionType?, commissionRate? }` (an affiliate-specific rate; `null`
  clears it).
- `GET …/commissions?page&pageSize&status` (list envelope).

### Affiliate partner — `/api/v1/affiliate/me/**` 🔒 customer + affiliate profile

`403` when the customer has no `Affiliate` row ("not an affiliate partner
yet") or is suspended.

- `GET /api/v1/affiliate/me` → `{ id, displayName, status, joinedAt, stores,
  clicks, …Totals }`.
- `GET …/me/stores` — partnerships with the effective rate and
  `programEnabled`.
- `GET …/me/stores/:storeId/products?page&pageSize&q` (list envelope) — only
  products open to affiliates, each with `commissionType`, `commissionRate`
  and `estimatedCommission` for one unit. `404` unless the partnership is
  active and the programme enabled.
- `GET …/me/links` · `POST …/me/links` → `201` — `{ storeId, productId?,
  channel? (YOUTUBE | INSTAGRAM | FACEBOOK | WEBSITE | WHATSAPP | TELEGRAM |
  OTHER), label? }`; omitting `productId` links to the store home. Returns the
  link with `url` = `{PUBLIC_WEB_URL}/a/{token}`. `PATCH …/me/links/:id` —
  `{ enabled?, label? }`.
- `GET …/me/commissions?page&pageSize&status` (list envelope).

### Public — `/api/v1/affiliate/public/**`

- `GET …/invitations/:token` (no auth) → `{ storeName, name, status (PENDING |
  ACCEPTED | EXPIRED | CANCELLED | CLOSED), commissionType, commissionRate,
  expiresAt }`. `CLOSED` = the programme is off.
- `POST …/invitations/:token/accept` 🔒 customer → `{ storeName, storeSlug }`.
  Creates the caller's `Affiliate` profile if needed and the store
  partnership; `409` when no longer pending/expired/closed, `400` for the
  store's own owner.
- `POST …/click/:token` (no auth, 60/min per IP) → `{ path, storeSlug, ref,
  expiresAt }`. Records the click and mints an attribution token; the
  storefront's `/a/:token` page calls this, stores `ref` in `localStorage`
  under the store slug, then navigates to `path`. `404` for a disabled link,
  paused partnership or closed programme.

### Platform admin — `/api/v1/admin/affiliate/**` 🔒 admin

Mounted inside the admin API subtree (not under `/api/v1/affiliate`) because the
admin session cookies are path-scoped to `/api/v1/admin` — outside it a browser
never sends them.


- `GET …/affiliates?page&pageSize` (list envelope) — `{ id, customerId,
  displayName, status, stores, links, createdAt }`. `PATCH …/affiliates/:id`
  — `{ status: ACTIVE | SUSPENDED }`.
- `GET …/affiliates/:id` — one affiliate's full record: `{ id, customerId,
  displayName, status, createdAt, updatedAt, account: { name, email, phone } |
  null, orders, sales, pending, approved, paid, clicks, stores[], links[],
  invitations[], fraudEvents[] }`. Each `stores[]` row is one partnership:
  `{ id, storeId, storeName, storeSlug, storeExists, storePublished, owner: {
  id, name, email, phone } | null, status, programEnabled, commissionType,
  commissionRate, hasOverride, links, clicks, commissions, sales, pending,
  approved, paid, joinedAt }` (live store name/slug, falling back to the saved
  snapshot when the store is gone). `links[]` is the partner link shape plus
  `lastClickAt`; `invitations[]` are the invites this affiliate accepted
  (`storeName, name, email, commissionType, commissionRate, createdAt,
  acceptedAt`); `fraudEvents[]` the latest 50 for this affiliate. `404` if
  unknown.
- `GET …/commissions?page&pageSize&status&affiliateId` (list envelope, every
  store; `affiliateId` narrows it to one affiliate).
  `PATCH …/commissions/:id` — `{ status: APPROVED | REJECTED, note? }`
  (approve early from `PENDING`; reject from `PENDING` or `APPROVED`; anything
  else `409`).
- `GET …/fraud-events` — latest 100 `{ kind, affiliateId, storeId, orderId,
  detail, createdAt }`.
- `POST …/jobs/approve` → `{ approved }` — runs the hourly approval pass now.

## Platform Admin Console — `/api/v1/admin` 🔒 admin

The UnieMax operator's API, behind `requireAdmin`. **Money is always a
decimal string** (`"14250.00"`), never a float. Every write appends a row to
the audit trail.

Fulfilment is deliberately **not** here: the seller owns their orders, so the
console reports on them rather than driving them.

### `GET /api/v1/admin/dashboard`

Query `days` (1–365, default 30). One request feeds the whole landing page.
```jsonc
{ "data": {
  "range":   { "days": 30, "since": "…" },
  "totals":  { "stores", "publishedStores", "draftStores", "customers",
               "sellers", "blockedCustomers", "products", "orders", "revenue" },
  "today":   { "orders", "revenue" },
  "orderStatus": { "pending","confirmed","packed","shipped","delivered","cancelled" },
  "payments":{ "paid","pending","failed","refunded","collected",
               "codRevenue","onlineRevenue" },
  "series":  [ { "date": "2026-08-01", "orders": 4, "revenue": "25483.00" } ],
  "topStores":   [ { id, name, slug, logoUrl, orders, revenue } ],
  "topProducts": [ { id, name, storeName, storeSlug, unitsSold, revenue } ],
  "recentOrders":[ … ], "lowStock": [ { id, name, stockTotal, storeName } ],
  "integrations": { "paymentGateway": true, "push": true }
} }
```
`series` carries **one point per day including empty days**, so a chart can't
misread the trend. `lowStock` (≤ 5 left, lowest first, max 8) lists **live
listings only** — the storefront's product visibility rules in a published,
unsuspended store — so a draft store's catalog never shows up there.
`payments.codRevenue` + `onlineRevenue` are billed revenue (paid + awaiting,
cancelled excluded); `collected` is the paid part.

### `GET /api/v1/admin/stores`

Query: `q` (name / slug / owner email), `status` (`PUBLISHED` · `DRAFT` ·
`SUSPENDED` — suspension outranks the publish flag, so the filters never
overlap), `setup` (`COMPLETE` · `INCOMPLETE`), `sort` (`NEWEST` · `OLDEST` ·
`NAME` · `ORDERS`), `page`, `pageSize`.
→ rows of `{ id, name, slug, logoUrl, isPublished, publishedAt, suspendedAt,
suspendedReason, createdAt, owner{…}, counts{products,categories,orders},
revenue, setup{…} }`

`setup` is `{ complete, metCount, totalCount, pending[] }` — the same
requirement registry the seller's own checklist and the publish gate use
(`storeReadiness.ts`), summarised. Each `pending` entry is
`{ key, title, href, metCount, totalCount }`, where `href` is the section
under `/mystores/{slug}` that finishes it, so the console can hand the seller
a direct link.

`setup` is **independent of `status`** — a published store can still be
missing its business address. Filtering by it evaluates the matching set and pages in
memory: readiness is computed from the profile plus three aggregate counts,
never stored, so it cannot be a `WHERE` clause. The cost scales with the
seller count, not the order or product count.

### `GET /api/v1/admin/stores/:id`

`:id` accepts an id or a slug. Adds `settings` (resolved payments / shipping /
checkout — the same effective values the storefront sees), `bankAccounts`
(**every field in full** — `accountNumber` unmasked plus `accountNumberLast4`,
`verificationMethod`, `verificationRef`, `verifiedBy` (admin name or email),
`updatedAt`; no role-based masking yet; each with the admin-only check
fields and its `pendingChange` — new details waiting for their check, also
with the full `accountNumber` — including `checkReasonCode`; `archivedAt` set =
the seller removed it but payouts name it — listed last, read-only, and the
verify endpoints answer `404`), `bankHistory`
(the last 30 payout-account events, newest first, **with** `actorId` and
`note` — reason codes, manual notes; details stay masked to the last 4), `orderStatus` counts, `theme`,
`footer`, the 10 latest orders, and `readiness` — the **full** evaluation
(every step with its individual requirements), not just the `setup` summary,
so the console can name what is missing ("Contact email", "Business address") in the
message an admin sends the seller. Also `verification` — `{ verifiedAt,
verifiedGstin, verifiedBy (admin name or email), businessName, sellerName,
gstin, gstExempt, pan, address }`, the profile fields an admin checks on the
GST portal. List rows carry `verifiedAt` too.

### `PATCH /api/v1/admin/stores/:id/verification`

Body `{ "verified": true | false, "note"?: "…" }` — **manual** store
verification. The admin checks the GSTIN on the GST portal (active, legal name
matches the business name) and marks the store verified; this stamps
`verifiedAt`, `verifiedBy` (the acting admin) and `verifiedGstin` (the GSTIN
checked). A store **without a GSTIN** → `400`. Already in that state → `409`.
`note` goes to the seller when verification is removed. The seller is
notified; audit action `store.verify` / `store.unverify`. Verification is
**cleared automatically** when the seller changes their GSTIN or business
name (`PATCH /stores/:id/profile`). Verified stores lead
`GET /public/stores`. → the full store.

### `PATCH /api/v1/admin/stores/:id/suspend`

Body `{ "suspended": true, "reason"?: "…" }`. Suspension removes the store from
the storefront, the marketplace and the owner's draft preview, and blocks new
orders — while leaving the owner's management access intact so they can fix
the cause. Lifting it restores whatever the owner had chosen. The owner is
notified. Already in that state → `409`. → the full store.

### `PATCH /api/v1/admin/stores/:id/bank-accounts/:accountId/verification`

Body `{ "status": "VERIFIED" | "FAILED" | "PENDING", "note"?: "…" }` — the
**MANUAL** half of payout verification (the other being a third-party
validator). `FAILED` **requires** a note: a failure the seller can't act on is
worse than no answer. Stamps `verifiedBy` with the acting admin and records a
`MANUAL_*` history event (with the note). A manual `VERIFIED` also performs a
queued main-account switch (`promoteWhenVerified`). Acts on the account's
current details only — a pending change is not affected. The seller is
notified; only a `FAILED` note reaches them (in the notification and as
`verificationNote`). A note on `VERIFIED` / `PENDING` stays internal (admin
view + admin history). → the full store.

### `POST /api/v1/admin/stores/:id/bank-accounts/:accountId/bank-check`

No body — runs the same PaymentHub check the seller's save runs (see
[Payout bank accounts](#payout-bank-accounts--apiv1storesidbank-accounts)),
on the account's **current** details (not a pending change). Same
`payeeRef`, idempotency key, retries, mapping and history event
(`actor: ADMIN`).

→ `{ store: <full store>, check: { status, reused } }`. A no-answer is an
error here, shown in the console's dialog: `429` the store used today's 5
checks · `422` the hub rejected a field, or the saved holder name has no
English letters (verify by hand) · `503` unavailable (the account is saved
as `UNAVAILABLE`, never `FAILED`) or the bank too slow (click again — same
key, not charged twice). Audit action `bankAccount.bankCheck`.

### Store management as an admin — `/api/v1/admin/manage/stores` 🔒 **super admin**

Platform support editing a seller's shop for them — the "can you fix my
product listing?" path.

**SUPER_ADMIN only**, unlike the rest of the console: a plain `ADMIN` keeps
read-only oversight, suspension, blocking and payout verification, but gets
`403` on every route here. Editing a shop in its owner's name is the widest
capability on the platform, so it is held to the smallest group. The same gate
covers `/api/v1/admin/manage/theme-templates`. **Not a separate API:** this is the entire
[Customer Stores](#customer-stores--apiv1stores--customer) surface re-mounted
under `requireAdmin`, served by the same handlers with the same validation and
the same response shapes. Anything documented there works here with
`/api/v1/stores` swapped for `/api/v1/admin/manage/stores`, including the
catalog, product media, banners, homepage, footer, theme, shipping, checkout,
payments, publish and the seller order endpoints.

`:id` still accepts the store's id **or** slug. The one behavioural difference
is scope: an admin resolves **any** store, where a seller resolves only their
own.

**Not served here** (→ `404`, the route does not exist on this mount):

| Missing | Why |
| --- | --- |
| `GET` / `POST /api/v1/stores` | "My stores" and "create me a store" have no admin meaning. Admins browse stores via `GET /api/v1/admin/stores`. |
| `…/:id/bank-accounts/**` | Where the store's money lands. No support task needs to change it, and it is the platform's highest-value target. Admins **verify** accounts via `POST /api/v1/admin/stores/:id/bank-accounts/:accountId/bank-check` (bank check) or `PATCH …/verification` (by hand) — approve, never edit. The service refuses an admin actor as a second lock. |
| `PATCH …/:id/profile` | The seller's business identity — legal/trading name, the accountable person, registered address, PAN/GSTIN. Their own declaration, and what the platform holds them to; not support's to restate on their behalf. Admins **read** it on `GET /api/v1/admin/stores/:id`. |
| `…/:id/support/**` | Both inboxes attribute messages to the seller, so an admin posting there would be writing in the seller's name. The platform side of those threads is `/api/v1/admin/support`. |

The line: an admin may change what a shop **sells** and how it **looks**, but
not who it legally **is**, where its **money** goes, or what it **says** to
people in the seller's name.

`GET …/:id` still returns `profile` (support needs to see it); only the write
is absent.

**Auditing.** Every non-`GET` request that succeeds (`2xx`) writes an
`AdminAuditLog` row: `action: "store.manage"`, `entityType: "store"`,
`entityId` the resolved store **id** (never the slug), and `meta` carrying
`{ method, route, statusCode, storeName }`. Visible in the console's Activity
Log; filter by `entityId` for one store's history.

### `GET /api/v1/admin/manage/theme-templates` 🔒 admin

The seller's active-only palette list (same payload as
`GET /api/v1/theme-templates`), served for the Appearance screen inside the
mount above. Distinct from `/api/v1/admin/theme-templates`, which is the CRUD
over the same table and returns inactive rows too.

### `GET /api/v1/admin/customers`

Query: `q` (name / email / phone), `filter` (`SELLERS` · `BUYERS` · `BLOCKED`),
`page`, `pageSize`. "Seller" is not a separate account type — it is a customer
owning ≥ 1 store.
→ rows of `{ id, name, email, phone, avatarUrl, emailVerifiedAt,
phoneVerifiedAt, blockedAt, blockedReason, createdAt,
counts{stores,orders,addresses}, isSeller }`

### `GET /api/v1/admin/customers/:id`
Adds `altPhone`, `stores[]`, `spend { orders, total }` and the 10 latest orders.
Never selects `passwordHash`.

### `PATCH /api/v1/admin/customers/:id/block`

Body `{ "blocked": true, "reason"?: "…" }`. Blocking does two things: the flag
stops any future sign-in (checked by **every** strategy in
`package/auth`) **and every existing session is revoked**, so a browser
holding a refresh token is cut off — only the current 15-minute access token
outlives it. Unblocking notifies the customer. Already in that state → `409`.
→ the customer plus `revokedSessions`.

### `GET /api/v1/admin/orders` · `GET /api/v1/admin/orders/:id`

List query: `q` (order number / customer / phone / store / payment reference),
`status`, `paymentStatus`, `paymentMethod` (`ONLINE` | `COD` | `OFFLINE` — a
seller's bill paid to the seller), `storeId`, `source`
(`CHECKOUT` | `BILL` — a seller's bill), `from`, `to`, `page`,
`pageSize`. Rows and detail carry `source` and `billId`; the detail also
`offlineMode`, `paidByName`, `paidByPhone`. The list also returns **`filteredRevenue`** — the revenue of the
current filter, so the header answers "what is this slice worth".
Detail adds the money breakdown, contact + delivery snapshot, lifecycle
timestamps, `cfOrderId`, the linked customer/store, items with `imageUrl`,
and `shipments[]` as the seller sees them (proof-of-delivery `podUrl`
included — shape under **Parcels**).

### `GET /api/v1/admin/bills` · `GET /api/v1/admin/bills/:id`

Seller bills, read-only (only the seller shares or cancels). List query:
`state` (`OPEN` | `PAID` | `EXPIRED` | `CANCELLED`), `storeId`, `q` (bill
number / customer name / phone), `page`, `pageSize`; the list envelope plus
`summary { open, openTotal, paid, paidTotal, closed }`. Rows and detail use
the seller's bill shape (Seller bills, above).

### `POST /api/v1/admin/orders/:id/refunds/:refundId/retry`

Start a `FAILED` refund again: a new refund row is made and sent to PaymentHub
now (the failed one stays as history). No body. Answers the order detail (as
`GET /admin/orders/:id`) — read `refunds[0]` for the new one's state.
`404` refund not on this order · `409` the refund is not `FAILED`, or the order
already has a refund that is `PENDING` or `SUCCEEDED`. Audit action
`order.refund.retry` (`meta`: failedRefundId, refundId, status, amount).

### `PATCH /api/v1/admin/orders/:id/shipments/:shipmentId/expected-delivery`

Body `{ "expectedDeliveryAt": "2026-11-10" | null, "visible": true }` — a
parcel's expected delivery day (typed from the courier's estimate) and whether
the customer sees it. Answers the order detail (as `GET /admin/orders/:id`).
`404` parcel not on this order · `409` parcel already delivered or returned ·
`422` `visible` without a date, or a date before the day the parcel was sent ·
`400` not `YYYY-MM-DD`. Audit action `order.expectedDelivery` (`meta`:
orderNumber, shipmentId, expectedDeliveryAt, visible).

### `GET /api/v1/admin/orders/:id/messages` · `POST /api/v1/admin/orders/:id/messages`

Send an order's email or WhatsApp message **again**, by hand. The order is not
changed; the text and recipient are the automatic send's own.

`GET` answers `{ whatsappEnabled, emailDelivered, messages[] }`.
`emailDelivered: false` = no `RESEND_API_KEY`, so mail is printed to the server
log. Each message is `{ key, label, audience: "seller" | "customer", reached,
email: { to }, whatsapp: { to, templateName } | null }`. `reached` = the order's
timestamp for that stage is set. `whatsapp: null` = no template. `to: null` =
no usable address/phone. Keys, in order: `SELLER_NEW_ORDER` (email + WhatsApp
`order_received_to_seller`), `CUSTOMER_PLACED` (email), `CONFIRMED`, `SHIPPED`
(left out for pickup orders), `DELIVERED` (email + WhatsApp), `CANCELLED` (email).

`GET /api/v1/admin/orders/:id/messages/preview?message=<key>&channel=…` shows
exactly what a send would deliver, without sending (same checks and errors as
`POST`): `{ message, channel, label }` plus either `email: { to, subject, text,
html, delivered }` or `whatsapp: { to, templateName, language, bodyParams[],
header, body, footer, buttons[] }`. `body` is the approved text with the values
filled in, or `null` when Meta's template list can't be reached (WhatsApp off).

`POST` body `{ "message": "<key>", "channel": "whatsapp" | "email" }` sends now
and waits for the result: `{ orderNumber, message, channel, to }` plus
`templateName` + `wamid` (WhatsApp) or `delivered` (email). Shipped email
carries the latest parcel's tracking when there is one. Errors: `409` stage
not reached · `400` no WhatsApp template for that message · `422` no
address/phone, or a template problem · `503` WhatsApp disabled · `403` not on
the dev allowlist · `409` recipient opted out · `502` email provider refused.
Meta's own refusals pass through with their message. Audit action
`order.message.send` (`meta`: orderNumber, message, channel, to).

### `GET /api/v1/admin/payments`

The same order rows through the money lens (there is no separate payments
table — a payment *is* an order's settlement). Query: `q`, `paymentStatus`,
`paymentMethod`, `from`, `to`. Also returns **`totals`** — count + amount per
payment status for the current filter.

### Seller payouts — `/api/v1/admin/orders/:id/payouts` · `/api/v1/admin/seller-payouts`

Money UnieMax sends a seller for an order the customer **paid online**. Two
ways, one record (`order_payouts`) with an append-only history
(`order_payout_events`): **MANUAL** — an admin sent it by hand from a savings
account (theirs or someone else's) and records it; **GATEWAY** — an admin asks
PaymentHub to send it. Payout status is separate from the order status and
never changes the order. Money is a decimal string, as everywhere.

Statuses: `PENDING` · `PROCESSING` · `SUCCEEDED` (paid out) · `FAILED` ·
`REVERSED` (arrived, came back) · `CANCELLED` (recorded by mistake, manual
only). `PENDING` + `PROCESSING` + `SUCCEEDED` count against the order total;
the others don't.

**Eligible order:** `paymentMethod: ONLINE`, `paymentStatus: PAID`, `status:
DELIVERED` (a picked-up order is DELIVERED too). COD never needs a payout.
**Advance:** when the store's `advancePayoutsAllowed` switch is on, a MANUAL
payout may also be made on an `ONLINE` + `PAID` order that is not delivered
and not cancelled — full or part of the earning, never with dues deducted,
never through the gateway. It is stored with `isAdvance: true` (decided under
the order lock) and cleared on delivery or cancellation — docs/seller-finance §9.
**Payout base = the seller's earning** (order total − platform fee, see
[Seller finance](#seller-finance--apiv1adminfinance)), not the order total.
**No duplicates:** each create locks the order row, refuses an amount above
what is left (`earning − SUCCEEDED − PENDING/PROCESSING − COD dues
deducted`), and takes an
`idempotencyKey` (8–100 chars, one per dialog) — the same key on the same
order returns the payout already made instead of a second one. At most one
GATEWAY payout is `PENDING`/`PROCESSING` per order.

#### `GET /api/v1/admin/orders/:id/payouts`

```jsonc
{
  "summary": {
    "orderTotal": "100.00", "platformFee": "10.00",
    "sellerEarning": "90.00",  // the payout base
    "paidOut": "0.00", "inProgress": "0.00",
    "duesDeducted": "0.00",    // COD dues settled by active payouts on this order
    "remaining": "90.00",
    "storeDues": "10.00",      // the store's OWED balance now
    "suggested": { "amount": "80.00", "duesDeducted": "10.00" },  // dues first, the rest sent
    "financials": { /* as GET /admin/orders/:id/financials */ },
    "blockers": [],            // why no payout can be made (COD, not delivered…) — empty when one can
    "canPay": true,            // no blockers and remaining > 0
    "advance": {
      "now": false,            // a payout made now is an ADVANCE (order not delivered)
      "allowed": false,        // the store's advancePayoutsAllowed switch
      "needsSwitch": false,    // only the switch is in the way (the card offers to turn it on)
      "paid": "0.00"           // advances PENDING / PROCESSING / SUCCEEDED on this order
    },
    "storeId": "…",            // null when the store was deleted
    "payee": { "id", "accountHolderName", "bankName", "ifsc", "last4", "verificationStatus" } | null,
    "gateway": { "available": false, "reason": "Gateway payouts are not switched on yet — …" }
  },
  "payouts": [ /* oldest first */ {
    "id", "method": "MANUAL" | "GATEWAY", "status", "amount",
    "duesDeducted",                                         // COD dues settled instead of sent
    "isAdvance", "advanceOutcome",                          // paid before delivery · SETTLED | DUES | null
    "policyVersionId", "policyVersion": { "version", "effectiveFrom" } | null,  // PYO-001 in force (docs/policyhub §10)
    "payeeName", "payeeBank", "payeeIfsc", "payeeLast4",   // store's primary account AT THE TIME
    "senderName", "senderBank", "senderLast4",              // MANUAL
    "paidAt", "paidAtTimeKnown", "utr", "notes",
    "gateway", "hubPayoutId", "gatewayRef", "hubRequest", "hubResponse", "failureReason",
    "createdById", "createdByEmail", "createdAt", "updatedAt",
    "events": [ { "fromStatus", "toStatus", "source": "ADMIN" | "HUB_RESPONSE" | "HUB_WEBHOOK",
                  "actorEmail", "note", "hubEventId", "payload", "createdAt" } ],
    "nextStatuses": ["REVERSED", "CANCELLED"],  // what an admin may set (MANUAL only)
    "canResend": false                          // GATEWAY, PENDING, never acknowledged by the hub
  } ]
}
```

#### `POST /api/v1/admin/orders/:id/payouts/manual`

```jsonc
{
  "amount": "80.00",             // money sent; may be "0" only when duesDeducted > 0
  "duesDeducted": "10.00",       // optional (default 0) — COD dues kept to settle OWED; ≤ storeDues; must be 0 on an advance
  "idempotencyKey": "…",         // amount + duesDeducted ≤ remaining
  "status": "SUCCEEDED",         // default · or PROCESSING / PENDING
  "senderName": "Anwin Paulji",  // whose account the money left from
  "senderBank": "HDFC Bank",     // optional
  "senderLast4": "1190",         // optional, exactly 4 digits — a full number is never stored
  "paidOn": "2026-11-05",        // India date; not in the future
  "paidTime": "14:30",           // optional, India time — without it the day alone is shown
  "utr": "HDFCR520261105…",      // optional; letters, digits, - and /
  "notes": "…"                   // optional
}
```
→ the payout. The store's primary bank account is snapshotted onto it (last 4
digits only; all null when the store has none). Every payout change also
posts its seller-ledger entries in the same transaction (docs/seller-finance
§5). **Seller message:** when a payout becomes `SUCCEEDED` — recorded as
sent here, marked sent via `…/status`, or reported by PaymentHub — the
seller gets an email (store business email, else owner email) and the
WhatsApp template `seller_payout_sent_v3` (14 values — order total, platform
fee, gateway fee % and amount, UnieMax's discount on it (the whole fee while
UnieMax pays it, else 0), COD dues, amount sent; fixed-text header, so no
header values); business phone, else owner phone; button `<slug>/earnings`.
The email shows the gateway fee and "UnieMax discount on gateway fee" rows
whenever the fee is above 0. Once per payout, fire-and-forget. No SMS yet.
For an advance the email says so ("Advance payout of ₹… sent", the amount
marked "advance, before delivery", and that a cancelled / refunded order is
taken back from the next payouts). WhatsApp: always `seller_advance_sent` (10
values — amount, order, store, order total, earning, still to come after
delivery, bank, UTR, date).

#### `GET …/payouts/:payoutId/message/preview?channel=email|whatsapp` · `POST …/payouts/:payoutId/message`

The seller's "payout sent" message **again, by hand** — `SUCCEEDED` payouts
only (else `409`). Same text and recipient as the automatic send. Preview →
`{ channel, email: { to, subject, text, html, delivered } }` or `{ channel,
whatsapp: { to, templateName, language, bodyParams[], header, body, footer,
buttons[], approved } }` (`body` null + `approved: false` = not in Meta's
approved list, or Meta unreachable). `POST` body `{ "channel" }` sends now and
waits: `{ channel, to, delivered }` / `{ channel, to, templateName, wamid }`.
`422` no email / phone · `503` WhatsApp off · `502` email provider refused ·
Meta's refusals pass through. Audit `payout.message.send`. `409` order not eligible · `409` amount + dues above what is left · `409`
dues above what the seller owes · `409` not delivered and the store's advance
switch is off · `409` dues on an advance · `422` date in the future. Audit
`payout.manual.record`.

#### `PATCH /api/v1/admin/orders/:id/payouts/:payoutId/status`

Body `{ "status", "reason"?, "utr"? }` — MANUAL payouts only. Moves:
`PENDING → PROCESSING | SUCCEEDED | FAILED | CANCELLED`, `PROCESSING →
SUCCEEDED | FAILED | CANCELLED`, `SUCCEEDED → REVERSED | CANCELLED`; FAILED,
REVERSED and CANCELLED are final. `reason` is required for FAILED / REVERSED /
CANCELLED (stored as `failureReason`). `utr` fills in a missing reference.
`409` gateway payout, move not allowed, or someone changed it meanwhile ·
`422` reason missing. Audit `payout.status` (`meta`: from, to, reason).

#### `POST /api/v1/admin/orders/:id/payouts/gateway`

Body `{ "amount", "idempotencyKey" }`. Needs `PAYMENTHUB_PAYOUTS_ENABLED=true`
(else `409`) and a **verified** primary bank account. Never an advance — an
undelivered order → `409` (record it by hand). Creates the payout
(`PENDING`), then calls the hub's `POST /v1/payouts` with idempotency key =
the payout id and body `{ reference: <payout id>, payeeRef: "store_<storeId>",
amountMinor, currency: "INR", metadata: { orderId, orderNumber, storeSlug } }`
(stored as `hubRequest`). Hub answers → its id, gateway, status and response
are stored. Hub refuses (4xx) → `FAILED`, no money moved. No answer
(timeout / 5xx) → stays `PENDING` with `canResend`. Audit
`payout.gateway.trigger`.

> PaymentHub has **no payout API yet** (its Phase 3). This request and the
> `payout.*` webhooks below are the contract UnieMax expects; align both when
> the hub ships it.

#### `POST /api/v1/admin/orders/:id/payouts/:payoutId/resend`

Sends a `PENDING` gateway payout the hub never acknowledged again, with the
same idempotency key — the hub can't pay twice. `409` otherwise. Audit
`payout.gateway.resend`.

#### `GET /api/v1/admin/seller-payouts` · `GET /api/v1/admin/seller-payouts/awaiting`

`/seller-payouts` — every payout, newest first. Query `q` (UTR / sender / hub
payout id / order number / store), `status`, `method`, `kind` (`ADVANCE` =
paid before delivery · `STANDARD`), `page`, `pageSize`.
Rows: `{ id, method, status, amount, payeeName, payeeBank, payeeLast4,
senderName, paidAt, paidAtTimeKnown, utr, gateway, hubPayoutId, failureReason,
createdByEmail, createdAt, isAdvance, advanceOutcome, order { id, orderNumber,
storeId, storeName, total, status } }`,
plus **`totals`** — count + amount per status for the filter.

`/seller-payouts/awaiting` — eligible orders with **no** payout pending,
processing or done, oldest delivery first. Query `q` (order number / store).
Rows: `{ id, orderNumber, storeId, storeName, total, placedAt, deliveredAt,
pastAttempts }` (`pastAttempts` = earlier failed / reversed / cancelled
payouts), plus **`totalAmount`**. A partly paid order is not listed here.

### Seller finance — `/api/v1/admin/finance/**`

Fee rules, per-order fee snapshots and the seller ledger. Rules, buckets and
entry types: [`docs/seller-finance/README.md`](./seller-finance/README.md).
Fees are admin + seller only — never in a customer or public response.

#### `GET /api/v1/admin/finance/fee-rules` · `POST /api/v1/admin/finance/fee-rules`

`GET` → `{ current: { platform, platformCod, platformOffline, gateway, upcoming[] }, rules[] }`.
`platformCod` / `platformOffline` = the platform fee on COD / OFFLINE (a seller's
bill paid to the seller) orders — the same as `platform` until a rule for that
method exists.
Each of `platform` / `gateway` = `{ ruleId, percent: "10.00", bearer, effectiveFrom }`
in force now; `upcoming` = scheduled GLOBAL versions `{ kind, paymentMethod, percent, bearer,
effectiveFrom }`; `rules` = every version newest first (`id, kind, scope,
storeId, categoryId, paymentMethod, percent, bearer, effectiveFrom, retiredAt,
note, createdByEmail, createdAt`).

`POST` adds a version (GLOBAL scope) and answers like `GET`:

```jsonc
{
  "kind": "PLATFORM" | "GATEWAY",
  "percent": "10",             // 0–100, ≤ 2 decimals
  "effectiveFrom": null,       // ISO date-time; null/"" = now; never in the past (422)
  "bearer": "PLATFORM",        // GATEWAY only (SELLER | PLATFORM); PLATFORM fee is always SELLER
  "paymentMethod": "OFFLINE",  // PLATFORM only, optional: ONLINE | COD | OFFLINE — this method only;
                               // beats the any-method rule for it (e.g. "0" waives it on bills paid to the seller)
  "note": "…"                  // optional
}
```
Audit `finance.feeRule.create`.

#### `GET /api/v1/admin/orders/:id/financials`

An order's fee breakdown: `{ paymentMethod, orderTotal, itemsAmount,
shippingAmount, platformFee, platformFeePercent (null if lines differ),
gatewayFee, gatewayFeePercent, gatewayFeeBearer, sellerEarning, lines[{
orderItemId, base, percent, fee, ruleId }], frozen, postedAt }`. `frozen:
false` = computed now with the rules in force at placement; it is saved when
the order is delivered (same numbers).

#### `GET /api/v1/admin/finance/balances`

Query `q` (store name / slug), `filter` (`PAYABLE` = we owe them · `OWED` =
they owe us · `ADVANCE` = paid ahead of delivery), `page`, `pageSize`. Rows
`{ storeId, storeName, storeSlug, payable, inPayout, owed, advance, net,
updatedAt }` (only stores with ledger activity; `net` = payable − owed),
plus **`totals`** `{ payable, inPayout, owed, advance }` for the filter.

#### `GET /api/v1/admin/finance/stores/:storeId` · `GET …/ledger`

Summary → `{ store, advancePayoutsAllowed, balance { payable, inPayout, owed,
advance, net, updatedAt }, delivered { online, cod: { orders, sales,
platformFees, gatewayFees } }, rates }` (delivered = orders on the ledger).

`…/ledger` — entries newest first. Query `bucket`, `type`, `from`, `to`,
`page`, `pageSize`. Rows `{ id, storeId, bucket, type, amount (signed),
balanceBefore, balanceAfter, orderId, orderNumber, payoutId, idempotencyKey,
description, createdById, createdByEmail, meta, createdAt }`.

#### `POST /api/v1/admin/finance/stores/:storeId/adjustments`

Body `{ bucket: "PAYABLE" | "OWED", direction: "INCREASE" | "DECREASE",
amount, reason (5–300), idempotencyKey }` — a correction entry (`ADJUSTMENT`);
nothing existing changes. The seller sees the reason. → the store summary.
Audit `finance.adjustment`.

#### `PATCH /api/v1/admin/finance/stores/:storeId/advance-payouts`

Body `{ "allowed": true | false }` — may UnieMax pay this store's online
orders before delivery (docs/seller-finance §9)? Off for every store until
turned on. Turning it off stops new advances only. → `{ storeId,
advancePayoutsAllowed, changed }`. `404` unknown store. Audit
`finance.advancePayouts` (only when it changed).

#### Seller side — `GET /api/v1/stores/:id/platform-fee` · `GET /api/v1/stores/:id/earnings` 🔒 owner

Also on the admin manage mount. `platform-fee` → `{ percent, effectiveFrom,
upcoming: { kind, percent, bearer, effectiveFrom } | null, gateway: { percent,
bearer } }` — the product form's note (gateway shown as UnieMax's discount
when `bearer` is `PLATFORM`). `earnings` → `rates` also carries `gateway`. `earnings?page&pageSize(≤50)` → `{ balance, delivered, rates,
ledger { rows (no actor / key / meta), meta }, payouts[20] { id, status,
amount, duesDeducted, paidAt, paidAtTimeKnown, utr, method, isAdvance,
createdAt, policyVersion { version, effectiveFrom } | null, order { id, orderNumber } } }`
(`policyVersion` = the payout policy PYO-001 version it was paid under; null before PolicyHub). `balance` has `advance` too.

#### `GET /api/v1/stores/:id/transactions` · `GET …/transactions/:orderId` 🔒 owner

`…/:orderId` → one row (the shape below) for the order page's **Money**
card; `404` for an order of another store or an unpaid online order.

The seller's **Transactions** page — one row per order (same orders as the
seller order list: unpaid online orders are left out), newest first. Also on
the admin manage mount. Query: `page`, `pageSize` (≤ 50), `from` / `to`
(India days `YYYY-MM-DD`, on `placedAt`; `to` counts the whole day; `from >
to` → 400), `mode` (`ONLINE` = every non-COD method · `COD`), `q` (order
number or customer name; a leading `#` is ignored).

```jsonc
{
  "summary": {                              // for every order matching the filters
    "billed": { "orders": 15, "amount": "105026.00" },   // not counting cancelled
    "online": { "orders": 3, "amount": "40001.00" },
    "cod":    { "orders": 12, "amount": "65025.00" },
    "paidToYou": "39999.00",                // SUCCEEDED payouts on these orders
    "onItsWay": "0.00"                      // PENDING + PROCESSING payouts
  },
  "rows": [ {
    "id", "orderNumber", "placedAt", "deliveredAt", "customerName",
    "orderStatus", "fulfilment",           // DELIVERY · PICKUP (pickup wording: "Waiting for pickup")
    "shippedByOthers": false,              // a line has OrderItem.fulfilledBy (a supplier ships it)
    "refundedAmount": "0.00",              // SUCCEEDED refunds, part or full
    "paymentMethod",                       // COD · ONLINE (old rows: UPI / CARD / NETBANKING / RAZORPAY)
    "paymentStatus",
    "billAmount": "1200.00",                // Order.total
    "platformFee", "gatewayFee", "gatewayFeeBearer",
    "youGet": "1200.00",                    // seller earning (snapshot, else computed)
    "settlement": {
      "status": "SETTLED",                  // see docs/seller-finance §8
      "paidOut", "onItsWay", "duesDeducted",
      "remaining",                          // 0 on COD / cancelled / refunded orders
      "lastPayoutFailed": false,            // newest payout FAILED/REVERSED, money still due
      "advance": "0.00",                    // paid before delivery (part of paidOut / onItsWay); on a
                                            // cancelled / refunded order, what the seller pays back
      "paidAt", "paidAtTimeKnown", "utr"    // newest SUCCEEDED payout, else null
    }
  } ],
  "meta": { "total", "page", "pageSize", "totalPages" }
}
```

### `GET /api/v1/admin/catalog/products` · `GET …/:id`

The **sellers'** products, platform-wide.
Query: `q` (product / store name), `storeId`, `status` (`ACTIVE` · `DISABLED` ·
`LOW_STOCK` ≤ 5 · `OUT_OF_STOCK`), `page`, `pageSize`. Detail adds
`description`, `hideFromSearch`, `updatedAt`, `optionTypes[]` (`{ name,
values[] }`), `specifications[]` (`{ label, value }`), `deliveryRule`
(`{ type: ALL | INCLUDE | EXCLUDE, pincodes[] }`, or `null` = follows the
store default), `variants[]` (each with `optionValues`, `sku`, `compareAtPrice`,
`mediaId`) and the full
`media[]` — everything the seller configured, read-only.

### `PATCH /api/v1/admin/catalog/products/:id/visibility`

Body `{ "isActive": false, "reason"?: "…" }` — content moderation. Flips the
**same `isActive` flag the seller toggles**, so there is one visibility rule
in the system rather than two that can contradict each other. The seller is
notified with the reason. Already in that state → `409`.

### `GET /api/v1/admin/catalog/coverage`

How much of the live catalog the global category pages (`/c/{slug}`) reach —
what converting shelves improves. Counted over exactly the products a
category page could list (published store, live product, not hidden from
search):

```jsonc
{
  "discoverableProducts": 38,   // could be on a category page
  "onCategoryPages": 35,        // …are, today (tagged with an active category)
  "unclassifiedProducts": 3,    // no platform category — on an unconverted shelf
  "inDisabledCategories": 0,    // tagged with a category that is disabled
  "shelvesToConvert": 3,        // distinct shelves holding the unclassified ones
  "stores": [                   // where the unclassified ones are, most first (top 10)
    { "id", "name", "slug", "unclassifiedProducts": 2 }
  ]
}
```

### `GET /api/v1/admin/catalog/shelves`

Sellers' shelves across every store, for converting the typed ones into
platform categories. Query: `q` (shelf or store name), `storeId`,
`status` (`PENDING` | `CONVERTED`), `page`, `pageSize`. Ordered by store, then
roots before their own subcategories.
→ rows of `{ id, name, slug, isActive, shelfPath, isSubcategory, store,
productCount, subcategoryCount, categoryId, category, state, converted }`, where
`shelfPath` is "KTM › Duke 200" (the shelf as the seller sees it), `category`
resolves `categoryId` to `{ id, name, pathLabel }` or is `null`, and `state` is
`unmapped` (typed, never linked), `tagged` (linked by the earlier bulk
migration but still wearing its typed name / position) or `converted` (name
and position both match the node). `status` filters on that in memory, since
"name matches the node" cannot be expressed as a where-clause.

`status=PENDING` is the working queue. Every shelf created since the taxonomy
landed is a platform category by construction — the seller picks one rather
than typing a name — so what is left is free text typed earlier. No rule can
convert those without guessing, which is why an admin decides one at a time.

### `POST /api/v1/admin/catalog/shelves/:id/convert`

Body `{ "categoryId": "cmr…", "dryRun"?: false }`.
→ with `dryRun: true`, the **plan** only (no write, no audit line); otherwise
`{ shelf, plan }` after it has run.

Plan: `{ action: "rename" | "merge", blocked: string | null, from: { name,
shelfPath, productCount, subcategoryCount }, to: { name, pathLabel },
parent: { name, created } | null, mergeInto: { id, name } | null,
productsMoved, nameChanges }`. The console shows this before asking for
confirmation, so what the admin approves is exactly what runs.

**Converting REPLACES the typed shelf.** The goal is for seller-typed
categories to go away, not to sit beside a tag:

- **rename** — the row keeps its id, takes the node's name, and is moved to
  the node's position: it lands under the chain of shelves standing for the
  node's ancestors (each reused when the store has it, adopted from an untagged
  shelf of the same name in the same place, otherwise created —
  `parent.created`), and its own subcategories come along. A root that becomes a
  subcategory loses `isFeatured` (root-only flag). The slug is regenerated only
  when the name actually changes, so an unchanged name keeps shared links
  working. Products stay on the row and are reclassified.
- **merge** — when a shelf already stands for the node (linked, or untagged
  with the same name in the same position, which is adopted), the products and
  any subcategories of the legacy shelf move onto it and **the legacy row is
  deleted**.

`blocked` (returned in the plan; `409` if the real call is attempted) when:
the shelf is already converted to that node; the node sits beneath the one the
shelf already is (a shelf cannot become its own descendant); a merge would put
two same-named subcategories under one shelf; or a plain rename would collide
with a sibling's name. `categoryId` must name an existing node (`400`
otherwise) — **including a disabled one**, since an admin may legitimately
file a shelf under a category that is currently retired.

One transaction either way. **One-way**: a merge cannot be un-merged, so there
is no unmap. Audited as `storeCategory.convert` with `{ from, to, how,
productsMoved, parentCreated }`.

### `GET /api/v1/admin/audit`

The append-only admin trail, newest first. Query: `action`, `entityType`,
`entityId`, `page`, `pageSize`.
→ rows of `{ id, adminId, adminEmail, action, entityType, entityId, meta, ip,
userAgent, createdAt }`. `adminEmail` is a snapshot, so the trail survives the
admin account being deleted.

Actions: `store.suspend` · `store.restore` · `customer.block` ·
`customer.unblock` · `product.hide` · `product.show` ·
`bankAccount.verified|failed|pending` · `admin.create` · `admin.update` ·
`admin.passwordReset`.

### Marketplace homepage sections 🔒 admin — `/api/v1/admin/home-sections`

Order and on/off for the sections of the marketplace homepage (`/`). Same
shape as `GET /public/home-sections` (above). Stored as one
`platform_settings` row (`marketHomeSections`).

- `GET /api/v1/admin/home-sections` — the current list.
- `PUT /api/v1/admin/home-sections` — body `{ "sections": [{ "key", "enabled", "design"?, "categories"? }, …] }`,
  the **full** list: every key exactly once, in the wanted order (wrong length
  or a repeated key → `400`). A reorder, a toggle and a design change are the
  same write. `design` is optional; one a section does not offer → `400`
  (left out → the section keeps its default). `intro` is stored as on
  whatever is sent. `categories` (category rows only — on any other section
  → `400`): up to 12 global category slugs, no repeats (→ `400`); `[]` =
  automatic rows. Saved with `v: 2`. Answers with the stored list. Audited as
  `marketHome.sections.update` (meta: `order`, `hidden`, `designs`,
  `categoryRows`).

### Marketplace banners 🔒 admin — `/api/v1/admin/banners`

The platform's own homepage carousel, managed by admins. Distinct from the
per-store banners sellers manage (`/stores/:id/banners`): different table,
different owner, different page, and a narrower set of link kinds — the
marketplace homepage has no store context, so "a category" and "a product"
would be ambiguous across stores.

**One image per banner, always 16:9** — the homepage shows them as cards, several side by side in a swipeable row.
Max **10** banners. Every endpoint answers with the FULL list in
`displayOrder`:

```jsonc
{ "success": true, "data": [
  { "id": "cmu0…", "title": "Festive sale",
    "imageUrl": "https://…/x.png",
    "linkType": "STORE",              // NONE | STORE | URL
    "linkValue": "cmtu…",             // Store **id**, or the address for URL
    "displayOrder": 0, "isActive": true,
    "target": { "label": "Acme", "href": "/store/acme", "missing": false } }
] }
```

`STORE` stores the shop's **id**, not a path, so a rename cannot break the
link; `target.missing` is true once that store is unpublished, suspended or
deleted, and the public payload then drops the href. `URL` must be
`http(s)` — a `javascript:`/`data:` href would run in every shopper's browser.

- `GET /` — the full list, inactive rows included.
- `POST /` — **multipart**: `file` plus optional `title`, `linkType`,
  `linkValue`, `isActive` (`"true"`/`"false"`). Appended last. `201`; `409`
  past 10.
- `PATCH /:id` — `{ title?, linkType?, linkValue?, isActive? }`. The link is
  validated as it will be **after** the patch; switching to `NONE` clears
  `linkValue`.
- `PUT /:id/image` — **multipart**: `file`. The previous object is deleted
  only after the row points at the new one.
- `DELETE /:id` — removes the row and its storage object.
- `PATCH /order` — `{ bannerIds }`, the **complete** list in the wanted order.


### Store appearance templates — `/api/v1/admin/theme-templates` 🔒 admin

The curated palettes sellers pick from in their store's Appearance section.
**Colors only** — a template never carries a store's name, logo, catalog or
settings. Applying one copies its colors onto the store, so nothing here can
alter a live storefront: editing a template leaves every shop that used it
untouched, disabling one only removes it from the seller's picker, and
deleting one is equally non-destructive.

| Method | Path | Notes |
| ------ | ---- | ----- |
| `GET`   | `/theme-templates` | Every template (disabled included). Optional `?isActive=true` / `?isActive=false` |
| `POST`  | `/theme-templates` | `{ name, description?, theme, isActive?, displayOrder? }` → `201` |
| `GET`   | `/theme-templates/:id` | One template |
| `PATCH` | `/theme-templates/:id` | Any subset of the create body; `theme` replaces all five colors |
| `DELETE`| `/theme-templates/:id` | `{ id, deleted: true }` |

`theme` is the same five-key object as a store's: `backgroundColor` and
`primaryColor` are required `#rrggbb`; `secondaryColor`, `surfaceColor` and
`buttonTextColor` are `#rrggbb` **or `null`** (Auto). `name` ≤ 60 chars,
`description` ≤ 160, `displayOrder` 0–9999.

Audit actions: `themeTemplate.create` · `themeTemplate.update` ·
`themeTemplate.enable` · `themeTemplate.disable` · `themeTemplate.delete`.

The initial five were seeded from real, well-configured stores (colors only)
by `npm run seed-theme-templates`.

### Admin accounts — `/api/v1/admin/admins` 🔒 SUPER_ADMIN

| Method | Path | Notes |
| ------ | ---- | ----- |
| `GET`  | `/admins` | Active first, then by creation |
| `POST` | `/admins` | `{ email, password, name?, role }` — password ≥ 12 chars with upper/lower/digit |
| `PATCH`| `/admins/:id` | `{ name?, role?, isActive? }` — deactivating revokes that admin's sessions |
| `POST` | `/admins/:id/password` | `{ password }` — revokes every session of that admin |

A non-super admin gets `403`. Two invariants the server enforces: nobody may
change their own role or deactivate themselves, and the **last active
SUPER_ADMIN** cannot be demoted or deactivated (`409`).

---

## Meta Analytics — `/api/v1/analytics/meta` 🔒 customer

Bridge between the browser Meta Pixel and Meta's Conversions API, so a
seller sign-up is counted ONCE even when ad blockers block the browser
pixel. Pixel id, access token and (optional) test event code come from
`META_CAPI_*` env vars; without them the endpoint logs the attempt and
returns `sent: false, reason: "not_configured"` — the sign-up flow is
never broken.

### `POST /api/v1/analytics/meta/seller-signup` 🔒 customer

Fires Meta's standard `CompleteRegistration` server-side with the SAME
`eventId` the browser's `fbq` used, so Meta de-duplicates the pair. Only
the signed-in customer may claim their own signup; a repeat call is a
no-op (`Customer.metaSellerSignupSentAt` guards it forever).

Body (frontend sends; `method` from the auth path; `fbp`/`fbc` from the
browser cookies Meta drops):

```json
{
  "eventId": "4b2f…",
  "method": "email" | "phone_otp" | "google",
  "fbp": "fb.1.1690000000000.1234567890",
  "fbc": "fb.1.1690000000000.AbC...",
  "eventSourceUrl": "https://uniemax.com/sell"
}
```

200 response:

```json
{ "success": true, "data": { "sent": true } }
```

On a repeat call (same customer): `{ sent: false, reason: "already_sent" }`.
With Meta CAPI unconfigured: `{ sent: false, reason: "not_configured" }`.

The server hashes email and phone (SHA-256, trimmed/lowercased; Indian
phones E.164-normalised to `91…` without `+`), hashes the customer id as
`external_id`, and includes the request's IP + user agent — this is what
lifts Event Match Quality past the 6-ish the browser pixel gets alone.

Buyer signups never reach here. They fire the custom `BuyerSignup` event
on the browser only (see `frontend/src/shared/analytics/track.ts`).

---

## Planned Endpoints (not yet implemented)

- **Partial refunds** (today a refund is always the whole order total,
  started by a cancel)
- `GET /api/v1/shipping/quote` — auto shipping calculation (orders currently
  ship free)
- `GET /api/v1/banners`, `GET /api/v1/store` — home page content
- `POST /api/v1/auth/{web,mobile}/apple` — Apple Sign-In (same shape as Google)
- OAuth token verification for Google/Apple (email delivery
  via Resend and SMS OTP via Message Central are live with console fallbacks; Google
  sign-in stays 400 until a verifier is registered — see
  [`backend/docs/PACKAGE_AUTH.md`](../backend/docs/PACKAGE_AUTH.md))
