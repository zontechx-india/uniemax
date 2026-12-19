# White Label E-Commerce Platform
> Version 1.0

## Overview

A lightweight, white-label e-commerce platform designed for small and medium businesses. The platform should support different business types (sports, electronics, clothing, grocery, etc.) without requiring code changes. Each business can manage its own products, categories, inventory, and customer orders.

The first implementation will be for a **Cricket Bat Store**, but the architecture should support any product category in the future.

---

# Objectives

- White-label architecture
- Easy product management
- Simple ordering process
- Mobile-friendly website
- Low maintenance
- Easily scalable

---

# User Roles

## Customer
- Browse products
- Search products
- View product details
- Place orders
- Track orders
- View previous orders
- Create and manage own online stores (a single account can own multiple
  stores; one is "active" at a time — see Store Creation & Management),
  including answering the support requests their own customers raise
- Contact UnieMax from the account menu, or **a shop from its storefront**
  (Help & Support in its top bar and footer): call, email, or raise a tracked
  request and follow the answer in-app — including reporting a store or
  seller to UnieMax (see Help & Support)

## Admin (UnieMax platform staff)
- View the platform dashboard (revenue, orders, stores, customers, trends)
- Oversee orders and payments across every store
- Oversee the seller catalog; hide a listing that breaks the rules
- Suspend / restore a store; verify a seller's payout account
- Pay sellers for online orders (record a manual transfer now; PaymentHub
  payouts once the hub offers them) and track every payout; for stores you
  trust, pay before delivery (an advance)
- Set the platform fee % and the gateway fee % (and who pays it); see every
  seller's balance — what UnieMax owes them, what they owe — and its ledger
- Block / unblock a customer account
- Send platform announcements
- Answer support tickets from sellers and shoppers, and triage the queue
- Review the admin activity log
- Manage admin users (super admins)
- Manage shipping charges and banners *(planned)*

---

# Store Creation & Management (Customer Stores)

A single account can own multiple stores and switch between them.

- **Store menu** (account dropdown) — shows "Create Store" when the user has
  no stores (straight to the creation page) and "My Store" otherwise
  (select a store → its management page, or create another). The selection
  page shows a "Create Your First Store" empty state for first-timers.
- **Create Store** — a **two-step guided wizard**, numbered so the seller
  always knows how much is left:
  1. **Your store** — name + logo (pick an image → crop it square, the one
     place a square is required → staged locally and uploaded with the
     create request). A seller without a logo can skip the photo: the app
     makes a letter logo from the shop name (replaceable later).
  2. **Business & contact** — business name and seller name, plus the contact
     phone and email shown read-only as the seller's verified account
     identifiers. A seller who has no mobile number yet (the ordinary case —
     registration is by email) verifies one by OTP without leaving the step.

  The wizard used to have two more steps — **Address** and **Tax details** —
  and sellers were leaving before the end. Neither is needed to open a shop
  (a cash-on-delivery store never touches them), so they moved out of the
  wizard and into Business Details. The **address becomes mandatory the
  moment the seller adds a payout bank account** (street, PIN code, city,
  state — the one address the platform holds); the bank page asks for it
  right there if it is missing, so the seller is never sent elsewhere. Until
  then it is optional and the checklist marks it "to get paid". The **PAN
  and GSTIN stay optional** throughout.

  Two rules keep it fast. **The store is created at the end of step 1**, so
  onboarding is resumable: a seller who leaves on step 2 still owns a store,
  keeps what they typed, and is met by the setup checklist on their dashboard.
  And **nothing is asked twice** — the seller name, phone and email are
  pre-filled from the account, and the business name defaults to the store
  name. A "Finish later" control is available on step 2.

  Because the store exists from step 1, an abandoned run would otherwise
  leave a store behind — and a seller returning to **Create store** is far
  more likely to be coming back to it than wanting a duplicate of it. So if
  they own any unfinished draft (unpublished, with a wizard step still
  open), they are first offered to **continue** it, landing on the step it
  needs next; starting a new store stays one click away. A store missing only
  checklist items (address, tax, products, bank account) is not a draft.

  The contact phone and email are deliberately **not editable anywhere**, in
  the wizard or later in Business Details. They are the channels order alerts
  and platform notices go to and that shoppers see on the storefront, so they
  must be identifiers the seller has proven they control: a free-text field
  invites a number nobody answers, which is worse than no number at all. They
  are therefore always the seller's own verified account email and phone, and
  changing one means verifying the new one through the account linking flow
  (which already refuses an identifier belonging to another account). The
  server enforces this independently of the UI.

  The logo can be replaced at any time from Store Details (same pick → crop →
  upload pipeline, with progress, to a dedicated storage bucket).
- **Setup checklist** — on the store dashboard until every requirement is
  met: a progress bar, the remaining steps in the seller's order (open the
  shop, then get paid), and each step expandable to the individual fields
  still missing (with a "to publish" marker on the ones that block going
  live and "to get paid" on the payout prerequisites). It renders from the same
  server-side evaluation the endpoints enforce, so it can never tell a seller
  they are done while the server disagrees. It removes itself at 100%.
- **What is required, and when** — a seller can build their whole catalog
  without filling anything in; requirements attach to *capabilities*, not to
  screens:
  - **Publishing** needs the store name and logo, business name, seller name,
    contact phone and email, and at least one category and one product. An
    empty or anonymous storefront never reaches the marketplace.
  - **Online payments** need a primary payout bank account — the point at
    which UnieMax starts collecting and paying out money. Adding the account
    needs the business address, which the bank page asks for itself. A
    cash-on-delivery store never needs either.
  - **Store pickup** needs the business address, so customers know where to
    collect.
  - **PAN and GSTIN are never mandatory.** A PAN only lowers the tax held
    back from online sales (TDS at 1% instead of 5%); small sellers supplying
    within their own state may trade unregistered for GST. Requiring either
    sent sellers back and forth between Bank account and Business details
    for fields the form calls optional.

  Blocked actions say exactly what is missing, all of it at once, and the
  control that is disabled explains itself where it sits. Turning a
  capability off is never blocked, and stores that were live before these
  rules existed keep publishing freely.
- **Store management** — a two-panel page (left: section list —
  Dashboard, Orders, Categories, Products, Store Details, Business Details,
  Store Builder, Payments, Bank Accounts, Shipping, Checkout,
  plus Customer Support and UnieMax Support; right: the selected section),
  addressed by the store's slug (`/stores/{storeSlug}`).
- **Business Details** — the permanent home of what the wizard collects and
  what it deliberately leaves for later: three independently-saved cards for
  **Business & contact**, **Address** and **Tax & compliance** (PAN, GSTIN,
  registration number — all optional). The address is required before a bank
  account can be added. Correcting a phone number never means re-validating
  an address.
- **Seller dashboard** — the management page's landing view: **Today's
  Orders**, Total Orders and Revenue up top, then the order pipeline —
  **Pending / Processing / Shipped / Completed / Cancelled / Refunded** —
  and the latest orders (number, date, customer, item count, payment and
  status chips, total). Orders appear the moment customers place them;
  every pipeline tile and order row links into the **Orders** section
  where the seller works the order.
- **Order management (Orders section)** — the seller's working queue for
  a store's orders: a filterable list (status tabs + search by order
  number / customer name / phone, newest first, paginated) and a detail
  page per order (items, customer & delivery snapshot, payment summary,
  lifecycle timeline). The seller moves each order **forward** through
  **Confirm → Pack → Ship → Deliver** (a pickup order goes Packed →
  Picked up, skipping shipping), one confirmation dialog per step since
  the customer sees status changes immediately. Marking a
  cash-on-delivery order Delivered also records it as paid. **Sending** a
  delivery order asks for the courier and the tracking number (optional
  for the seller's own deliveries, but nudged for), plus any tracking link
  the courier gave — and the customer gets them straight away by email and
  notification, and on their order page. Delivered can carry an optional
  proof-of-delivery photo that only the seller and UnieMax support see. A
  parcel that **came back** undelivered can be sent again, or the order
  cancelled. When the customer gave an incomplete address, the seller can
  **edit the delivery address** (address, pincode, state, country and the
  shop's own delivery questions) until the order is delivered — also once
  it is sent. Name, phone, email and money never change; the old address
  stays in the order's history, and the customer is told the new one by
  email and notification. An order can be **cancelled** any time before it ships, or
  once its parcel came back (optional reason); items that never shipped
  return to stock automatically, items that came back only if the seller
  says so (they may be damaged), and a paid order is marked refunded
  (status only for gateway payments — the money is refunded from the
  Cashfree dashboard until the automatic refund call ships).
  For packing, the order page prints two things: the **bill** that goes
  inside the parcel for the customer (a receipt once paid, "Payment due" for
  cash on delivery), and a **shipping label** pasted outside for the courier
  — filled from the order, editable for that print, with a big COD amount or
  PREPAID, one label per box, on A4 paper (two per sheet) or a 4 × 6 inch
  label printer. The label shows no item names or prices.
- **Bills (Overview → Bills, or Orders → Create a bill)** — for a customer
  who orders by phone or in the shop, the seller makes a bill from the
  shop's own products (search, categories, "often billed", sizes / colours
  picked per option), with a delivery charge, a discount (₹ or %), a note
  and a link that stays open 1, 3 or 7 days. The seller sends the link from
  their **own WhatsApp** (or copies it); the customer sees the bill, signs in
  with OTP, adds the address and pays online; it then becomes a normal
  order, already **Confirmed**, with the bill's number. An open bill holds
  no stock; prices are fixed when it is made. The seller sees each bill as
  not shared / shared / opened / paid, can cancel it, or make a new one like
  it. Not a payment link for any amount — every bill is products from the
  shop. **Already paid to the seller** (cash, UPI to their own number, bank):
  the seller picks "Already paid me" and how, then "Deliver to them" (types
  the address) or "Took it now"; no link to pay — the order is made at once,
  paid (Confirmed, or Delivered when taken), stock goes down, and the bill is
  sent on WhatsApp as a receipt. UnieMax never holds that money, so nothing
  is paid out; the platform fee is added to the seller's dues like cash on
  delivery, and an admin can set its own rate (e.g. 0%). Items a supplier
  ships (dropship) can't go on such a bill. **Whose order:** always the bill's
  customer (by phone), even when someone else paid the link — the payer is
  shown as "Paid by"; a customer without an account gets the order when they
  sign in with that phone. Not yet: a PDF receipt and one-off items that are
  not in the shop.
- **Leads (Orders → Leads tab)** — people who nearly bought, read-only:
  **Not paid** (online checkouts whose payment never went through — the
  shopper gave the shop their name and phone at checkout, so the seller
  can call or WhatsApp them in the first 7 days), **In cart now** (signed-in
  shoppers with the shop's items in their cart, active in the last 24
  hours, shown with their name, phone and email so the seller can call,
  WhatsApp or email them) and **Left in cart** (the same, 1 to 30 days). A **date filter**
  on Not paid (Today · 7 / 30 / 90 days · 12 months · custom; default 7
  days) and Left in cart (7 / 30 days · custom, within 30 days). **Left in cart**
  leads stay **anonymous** — no name or phone. Every seller sees In cart
  now's contacts today; later this moves into a subscription plan (one
  server switch, `canSeeCartContacts`). Guest carts live only in the browser and never
  show. Not built yet: a UnieMax-sent "you left items in your cart"
  reminder the seller can trigger (Phase 2).
- **Store Builder** — the one place a seller designs their shop, replacing the
  four separate screens (Appearance, Homepage, Banners, Footer) that between
  them described a single thing. Controls on the left, the **seller's actual
  storefront** on the right, in a frame that can be switched between desktop,
  tablet and phone. The seller drags to reorder sections, switches any on or
  off, opens one to change how it looks, uploads banners and fills in the
  footer — without leaving the screen, and seeing the result as they go.
  Clicking a section **inside the preview** opens that section's settings,
  which is the shortest path between "I don't like that bit" and changing it.

  **Nothing has to be built.** A new store already has a complete, professional
  homepage — Banners, Shop by Category, Featured Products, New Arrivals, Best
  Sellers, Category Highlights, All Products, in that order, all switched on.
  (The Welcome Hero section was removed on 15 Oct 2026.) A seller can publish without ever opening the builder.

  Per section the seller can change **what it is called**, its **small line**,
  and **how it is laid out** where there is a genuine choice: categories as a
  compact row or a block of cards;
  Featured Products as a spotlight, a sliding row or a simple row; New Arrivals
  and Best Sellers as a sliding or simple row. Those are the shapes the
  storefront can actually draw — no setting here promises something it cannot
  deliver, and a row with too few products quietly falls back to the shape that
  suits it rather than leaving a hole. Everything else (spacing, type scale,
  card proportions, how each layout behaves on a phone) is the platform's
  decision, not the seller's.

  Order, visibility and these settings are one setting and **save themselves**
  as they are changed. A switch can only ever *hide* a section — turning one on
  does not force an empty row to appear, because merchandising rows still need
  products ticked for them. The header and the footer are fixed at the top and
  bottom, and openable but not movable. New sections slot in without a
  migration, and a store that has never been customised is stored, and renders,
  exactly as it always was.
- **Footer management** — the owner configures everything the storefront
  footer shows, one card per topic (each saves independently):
  - **Contact information** — one or more business locations (up to 10),
    each with an optional branch name, full address, optional contact
    person, mobile number, optional alternate number, email, optional
    business hours, and a **Set as Primary** flag (exactly one location is
    primary). Each location can be **pinned on Google Maps** (search a place
    or tap the map; the latitude/longitude are saved automatically) and the
    storefront shows a **View on Google Maps** link per location — built
    from the pin, or from the address when no pin was dropped. Without a
    Maps API key the picker degrades to manual coordinate fields.
  - **Social media** — Facebook, Instagram and YouTube up front; WhatsApp
    (number), X (Twitter), LinkedIn, Telegram and Pinterest behind a "More
    platforms" reveal. Only filled-in platforms show as footer icons.
  - **Store information** — About Us (short description), established year,
    GST number, business registration number (all optional).
  - **Customer support** — support email, phone, WhatsApp number and
    working hours, shown as their own footer block.
  - **Store policies** — Privacy / Terms / Shipping / Return & Refund /
    Cancellation as optional links (dedicated policy pages come later; the
    footer supports them from day one).
  - **Additional links** — up to 10 custom links (About Us, Contact, FAQ,
    Careers, Blog…), pointing at a URL or an in-app path.
  - **Copyright** — a custom line, defaulting to
    "© {year} {store name}. All Rights Reserved."
- **Bank accounts (payouts)** — the seller registers the bank account(s)
  UnieMax pays their sales earnings into (used when customers pay through
  the platform; the payments module itself is a later release). Up to 5
  accounts, each with account holder name (as on the passbook), account
  number (entered twice to confirm), IFSC, bank name, branch and an optional
  UPI ID and phone. Adding the first account needs the business address —
  asked for on the same page, as step 1, when it is missing. Exactly **one
  account is primary** — only it receives payouts; deleting the primary
  never silently retargets payouts (they hold until the seller explicitly
  picks another). **Saving checks the account with the bank** through
  PaymentHub: Verified (with the name the bank holds), Under review, Could
  not verify, Bank didn't answer, or Unavailable (never treated as invalid);
  a UnieMax admin can also check or decide by hand. **Every change after the
  first account needs a code** sent to the seller's phone (or email), and
  the seller is emailed after each change. New details for a verified
  account are checked first — payouts keep going to the verified details
  until the new ones are verified. A **change history** shows who changed
  what and when. Dropship suppliers use the same flow.
- **Payment settings** — Yes/No switches deciding how customers **pay**:
  **Accept Online Payment** (paid through UnieMax, settled to the seller's
  primary bank account — the gateway itself ships with the payments module)
  and **Accept Cash on Delivery** (the default-on Phase-1 method). Because
  a change applies to the live checkout immediately, every toggle asks for
  **confirmation** (a dialog spelling out the effect) before saving. The
  checkout shows customers which methods a store accepts. Turning
  everything off warns the seller that customers can't order. **Online
  payment cannot be switched on** until the store has a primary payout
  account; the switch is disabled and says so, with a button to Bank account
  (which leads back here once the account is saved). Switching it off is
  never blocked.
- **Shipping settings** — how customers **receive** orders: the seller
  chooses **Delivery**, **Store Pickup**, or **Both** (default Delivery).
  Selecting a different option asks for **confirmation** before saving,
  since it changes the live checkout. **Pickup and Both are unavailable
  until the store has an address to collect from** (its business address
  counts), with the missing piece named and linked to Business Details. The
  checkout previews the store's fulfilment mode to customers.
  **Delivery areas** (same section, hidden for pickup-only stores): the
  store's default pincode rule — **All pincodes**, **Only selected
  pincodes**, or **All except selected pincodes** — with the list entered
  as chips (paste a comma-separated list to add many at once; 6-digit
  Indian pincodes, up to 2000). This applies to every product; a product
  can **override** it with its own rule from the Products section ("Use
  store default" / "Custom for this product"), and the override replaces
  the default for that product. Customers see on a product's page whether
  it reaches their pincode, and the checkout refuses an address outside
  the area (see Storefront below).
  **Shipping charges** (same section, hidden for pickup-only stores): the
  store's default charge — **Free shipping**, or a **Flat rate per order**
  with an optional **free shipping above** a subtotal (e.g. ₹80, free above
  ₹1,000). This applies to every product; a product can **override** it
  from the Products section ("Use store rate" / "Free for this product" /
  "Custom rate"). An order pays the **highest** rate among its items, never
  the sum; pickup orders are free. The charge is always computed by the
  server — the checkout shows the server's quote and the order records the
  charge, the method ("Free delivery" / "Standard delivery" / "Store
  pickup") and the reason. Weight-based and courier-API pricing are
  deliberately out of scope for the MVP.
- **Checkout settings** — which customer details the store's checkout
  collects: Name, Phone, Email, Address, Pincode, State, Country — each a
  seller toggle, **all enabled by default**. A disabled field is hidden
  from the customer and skipped in validation. Contact fields (name/
  phone/email) are asked even for store-pickup orders; the address fields
  only for delivery. The page warns a delivering store that switches all
  address fields off.
- **Color theme** (Store Builder → Design) — it leads with **ready-made
  themes**, not color pickers: a horizontal strip of the platform's palettes,
  each drawn in its own colors, applied to the whole storefront in one click.
  A new seller who has no opinion about hex codes gets a professional look
  immediately; anyone who does can press **Customize** on the selected
  template and edit the same five colors as before — background + primary
  (picker or typed/pasted hex, e.g. `#6C3EF4`), plus three that default to
  **Auto**: secondary (links, prices & highlights — Auto follows primary),
  surface (cards & panels — Auto derives from the background) and **button
  text** (labels on Add to Cart / Place Order — Auto picks white or black from
  the button color's luminance, so text never disappears on a dark button).
  A customised palette is **the seller's own, named theme**, saved on their
  store; the theme it started from is never modified, and the store keeps its
  colors even if that theme is later changed or withdrawn. The seller's
  existing palette stays in the strip as its own card, so trying themes on
  never loses what they already had.

  It is called a **color theme**, not a template, because colour is genuinely
  all it changes — the layouts, the type and the card proportions are the
  platform's, the same in every shop. The *shape* of a storefront is chosen in
  the builder's Sections tab, one row at a time.

  Colour is previewed on the seller's **own shop**, live: the frame beside the
  pickers repaints as a theme is clicked or a single colour is dragged, so what
  is being judged is the real page with the real products — does the button
  label stay readable, do card edges survive against the background. It is also
  the one part of the builder that does **not** save itself: colour is the
  change that can make a shop unreadable, so it is committed on purpose, with
  Discard beside it.
- **Store catalog** — hierarchy: **Store → Categories (a tree mirroring the
  platform taxonomy, up to 5 levels) → Product → Variants**. The Categories
  section lets the owner add (chosen from the platform list by search or
  browse — never typed), list, and delete the store's categories; picking a
  deep category adds the ones above it (e.g. Fashion → Women → Sarees). Long
  catalogs stay readable: each branch collapses/expands. Products can only be
  added **after** at least one category exists: every product must belong to a
  category — root or subcategory — of the same store (enforced by the API,
  and the Products section shows an "Add a category first" gate until
  then). A product has a name, category, an optional description and an
  optional ordered list of **specifications** ("Material: Memory foam",
  "Thickness: 8 inch" — facts shown as a table, not choices), and optional
  **delivery areas** of its own (a pincode rule that overrides the store's
  default from Shipping settings; the row summarises it — "Delivery: Only
  12 pincodes"), an optional **shipping charge** of its own (free, or a
  custom flat rate — "Shipping: ₹200 per order"), and a **Cash on Delivery
  available** switch (default on; an order containing a switched-off product
  offers online payment only — "No COD" on the row) — all editable
  after creation (renames keep the product's public link; a product can move
  to any category of the same store); **the variant is what actually sells**,
  so price and stock always live on a variant. Every product carries **media**: **at least one photo** and up to
  **8** — added by
  multi-select or drag-and-drop, uploaded **as they were shot** (the browser
  only downscales and compresses them; nothing is cut off), reorderable (the
  **first photo is the cover** customers see on listing cards), each
  replaceable, deletable and carrying optional alt text — plus **one optional
  video** (replace/delete). Photos and the video are added in the Photos step,
  when the product is first set up or any time later; a product with no
  photo cannot be published to the storefront.
  **Cropping is a choice, not a step**: a seller can crop, rotate or zoom any
  photo before it uploads (square, portrait, landscape or its own ratio), and
  a photo they leave alone reaches the storefront untouched, shown whole
  inside the square product frame.
  Upload hints (allowed formats) come from
  server configuration and files are checked before uploading; big photos are
  resized automatically to fit the server's limits —
  **5 MB per photo, 50 MB for the video** as currently configured. Products are added **step by step** — name and category first (that
  alone saves a draft), then photos, price, words, delivery — with a progress
  bar, one plain hint with an example under every field, and a review screen
  that says exactly what is still needed (a photo and a price; nothing
  else). Drafts show in the list with a completeness bar and the next thing
  to do, so a shop fills up gradually. A product with no options is entered
  with a single price and stock (kept on one implicit variant behind the
  scenes). A product that comes
  in choices declares up to three **options** — any names, any values: Size
  (S, M, L), Colour (Red, Blue), Volume (500 ml, 1 L) — and each
  **combination** of their values the seller offers becomes a variant with its
  own price, optional MRP (shown struck through with the % off), stock,
  optional SKU (unique within the store; printed on order lines) and its own
  photo when one of the product's pictures shows that variant (the pink saree
  shows pink — choosing it on the product page brings its photo forward, and
  the cart and the order keep it). Combinations not sold are left out ("not
  offered"; one click brings one back); "Set all" helpers fill a whole matrix
  in one go. Values are plain text on purpose — "500 ml"
  and "42 inch" are just values, so any product type fits without the platform
  learning about units. Adding a value adds its combinations (blank price
  until filled); removing one drops them, after confirming which — past orders
  keep their details, and a customer with one in their cart sees it as no
  longer available. Listings show the cheapest combination as a "from" price.
  Removing every option turns the product back into a simple one (cheapest
  price and total stock carry over). Categories that still contain products or
  subcategories cannot be deleted. Every category, product, and variant
  can be **enabled/disabled** individually (the catalog-level
  publish/unpublish): disabled items stay manageable but are hidden from
  the public store page — a product shows publicly only when it and its
  whole category chain are enabled.
- **Publish / Unpublish** — stores start unpublished. Publishing makes the
  store's public page live for customers; unpublishing takes it offline
  (the public URL then behaves like a non-existent store). While
  unpublished, the same URL is a **private draft preview** for the
  signed-in owner — a banner marks it as a draft only they can see — so a
  store can be checked before going live.
- **Share Store** — every store has a permanent public URL
  (`/store/{storeSlug}`, slug auto-generated from the name and stable
  across renames). The management page shows the link and a Share button
  (copy / native share sheet) so it can be handed straight to customers,
  who can open it without an account.
- **Public storefront (multi-page)** — the shared URL opens a real
  multi-page shop, not a single filtering screen, so it scales from a few
  products to thousands. Visually it is a clean, **full-width** dark-commerce
  layout: flat surfaces derived from the owner's own background + primary
  colors, with **metal-chrome accents reserved for the important places** —
  primary CTAs and the card hover glow — so each store looks premium while
  still looking like itself, and the shine marks importance rather than
  texture.

  **Chrome (every page):** sticky header — store logo · Home · **Categories ▾**
  · product search · **share** · cart. The Categories menu is a hover dropdown
  on desktop
  and an expandable accordion in the mobile drawer, listing **categories and
  subcategories only, never products** (a product-level dropdown becomes
  unusable the moment a store grows). The **share** button (also present on
  every product page, beside the product name) opens the device's native
  share sheet where available and otherwise copies the permanent public link
  with a "Link copied" confirmation — shared links open the store or product
  directly, no account needed.

  **Homepage** (`/store/{slug}`) — introduces the store rather than dumping a
  grid: the owner's banners, **Shop by Category**, then the owner's
  merchandising rows — **Featured Products**, **New Arrivals**, **Best
  Sellers**. Every section is an edge-to-edge **band** on alternating
  backgrounds with its content held to a centred column, so the page reads as
  one continuous shop rather than a stack of floating boxes, and does not
  stretch into a wall of tiny cards on a very wide monitor.

  **Each section is shaped for what it is for**, so the page has a rhythm
  instead of repeating one grid: **Shop by Category** is a
  single sideways-scrolling row of category chips with counts, so one category
  and thirty both look right; **Featured Products** leads with one large card
  beside a block of smaller ones; **New Arrivals** and **Best Sellers** are
  horizontal rails you can swipe or arrow through, showing more than a row
  holds; **Category Highlights** pairs a collection panel with that shelf's
  newest stock. A section with too few products for its shape falls back to a
  plain row, so a shop with three products looks tidy rather than half-built.

  Each merchandising row shows **only** the products the owner ticked for it,
  and a row with nothing ticked is simply not shown. Plain rows are capped at
  one full row of cards (as many as the screen fits) with a "View all" link. The
  owner controls both the **order** of these homepage sections and whether
  each shows, by drag-and-drop in the store's Homepage
  section — see Store Management.

  **Category page** (`/store/{slug}/category/{category}`) — breadcrumb,
  category title, subcategory chips, sort & filter bar, and a responsive
  product grid that loads in batches (Load More + infinite scroll). A root
  category also shows its subcategories' products; a subcategory shows only
  its own.

  **Product page** (`/store/{slug}/product/{product}`) — a full detail page,
  and the *only* place variants are rendered. A **gallery** (zoom on hover,
  swipe on touch, thumbnail rail, inline video) beside a **purchase card**:
  name, price, stock, **one picker per option** (Size, then Colour… — a value
  greys out when no in-stock combination has it given the other choices, but
  stays clickable so the customer can always walk to one that exists; a
  colour whose variants have their own photo is shown **as that photo** with
  its name underneath, the way big marketplaces do it, and choosing it brings
  the photo forward in the gallery; with a
  single option each value also shows its price), a **quantity selector**,
  **Add to Cart** and **Buy Now** (straight to this store's checkout), a
  **delivery check** and share. The delivery check tells the customer
  whether THIS product reaches their pincode: a product with no pincode
  restriction says "Delivers to all pincodes"; a restricted one is checked
  automatically against the signed-in customer's **default (primary)
  address** — or a pincode they typed earlier, remembered across pages —
  and shows "Delivers to 629154" or **"Not deliverable to pincode
  629154"** with a Change link; a customer with no known pincode gets a
  pincode box to check with. Add to Cart stays available (they may have
  another address) — the checkout enforces it against the chosen one.
  Below the card: **Product Highlights**, **Description**, **Specifications**
  and **You May Also Like**. A **sticky purchase bar** follows the customer
  once the card scrolls away.

  What the page shows is what the seller actually entered — there are no
  invented selling points: specifications are the seller's own specification
  rows when they have any (plus one row per option — "Size: S, M, L"),
  otherwise short "Label: value" lines read out of the description; highlights
  are the description's bullet lines; and the delivery / returns /
  trust block is built from the store's shipping mode, pickup location, payment
  switches and policy links. **No rating or reviews are shown** — the review
  system doesn't exist yet, and the platform never fabricates stars.

  **Shop / Search** (`/store/{slug}/shop`, `?q=` for search) — browse the whole
  catalog in the same grid, or search it by name and description. This is the
  target of the header's **Shop** link and every "View all".

  Listing cards are **compact** — image, category, name, a "from" price with
  the MRP struck through, a **"N% off" flag over the cover** when that price is
  a genuine discount (it never appears without one), a **"Sold out" veil**
  across the image when stock is gone, a Low-stock badge only when it matters,
  and a **variant count** for products with options (never the full option
  list) — so a wide screen shows up to five per row instead of a few oversized
  tiles. A product with no photo yet gets a quiet "No image" placeholder rather
  than anything that looks broken. The **whole card is a link** to the
  product page — there
  is no Add to Cart on a card, so every card looks the same whether or not the
  product has options; buying happens on the product page. Hovering lifts the
  card with an evenly-spread glow. Sorting: Newest, Popular,
  Best Selling, Price ↑/↓, Alphabetical (Popular/Best Selling await order
  data). Filters: Availability + Price Range now, Brand/Rating/Discount
  future-ready. Empty results offer a Clear-filters action.

  **Merchandising** — the owner controls placement per product from the
  Products section (Featured Product · Best Seller · New Arrival · Hide from
  Search) and can star root categories, so the shop is curated without code
  changes (while no category is starred, Shop by Category shows all of them). Each tick maps to exactly one storefront row and affects nothing
  else. Because these changes are live to customers immediately, ticking one
  asks for **confirmation** before saving.

  Categories, subcategories and products each have a **stable URL slug** that
  survives renames, so shared links keep working.

  **Footer (every page)** — renders the owner's Footer settings: store
  logo + brand mark, About Us, business locations (address, contact person,
  phones, email, hours, **View on Google Maps** link each), social media
  icons, policy + custom links, a customer-support block, and the copyright
  line (custom or the store-name default) with GST/registration small
  print. Every block is conditional — a store that configured nothing gets
  a minimal one-line footer, never empty headings. Fully responsive
  (1 → 2 → 4 columns).

  *Not yet in the store nav: Offers/Deals, Newsletter, a Track Order link
  for guests (signed-in customers see their history at `/orders`; guests
  keep their confirmation link — phone+OTP tracking is future), and
  dedicated policy/About pages (policy links can point at external
  documents meanwhile). These are deliberately absent from the nav rather
  than shown as dead links.*
- **Saved (wishlist)** — a heart on every product card (marketplace and
  store) and on the product page saves the product to the shopper's account;
  "Saved" in the account menu (`/saved`) lists them across all stores. A
  guest's tap asks them to sign in, then saves.
- **Shopping cart (grouped by store)** — visitors shop without an account;
  the cart (at `/cart`) groups items **by store** (store **logo** when one
  is uploaded, name, item count, subtotal, a "Continue shopping" link back
  into the store, and a **Place Order** button). A store with
  many items previews a few lines and offers "View more" → a dedicated page
  listing all cart items from that store (`/cart/{storeSlug}`). Adding a
  product shows a brief "Added to cart — View cart" confirmation. Opening
  the cart **refreshes prices and stock** against the live catalog (stale
  quantities clamp down, and items no longer sold are flagged unavailable
  instead of silently vanishing). Quantities are capped by stock.
  **The cart follows the customer, not the device.** Shopping without an
  account keeps the basket in that browser, as before; signing in saves it
  to the account, so it is there on a phone, a laptop, after clearing the
  browser, or after signing back in. A basket filled before signing in is
  **merged** with whatever the account already held rather than replacing
  it, so nothing is lost either way, and signing out leaves the browser
  empty for the next person without discarding the account's cart. Placing
  an order empties that store's basket everywhere, not just on the device
  that ordered.
  **Theming:** the cart continues the look of the store the customer
  opened it from — every cart link inside a store carries that store's
  identity, and the combined `/cart` overview wears that store's theme
  even when the items inside belong to other stores. Opened from the
  marketplace homepage instead, the cart uses the marketplace's neutral
  palette (respecting the customer's light/dark choice). Pages that belong
  to a single store — `/cart/{storeSlug}`, the checkout and the order
  page — always use that store's theme directly.
- **Place Order (per store)** — orders are placed per store, so each cart
  group's Place Order button opens `/checkout/{storeSlug}`. **Placing an
  order requires a signed-in customer** (enforced by the API): browsing
  and the cart stay anonymous, but a guest opening the checkout gets a
  "Sign in to place your order" prompt that returns them to the same
  checkout after login — their cart is kept. For signed-in customers the
  page shows an order
  review carrying **only that store's items** (read-only, with an "Edit in
  cart" link), the subtotal, and the two interactive checkout steps:
  1. **Delivery Details** — for stores offering both fulfilments the
     customer first picks Delivery or Store Pickup (pickup shows the
     store's primary business location and skips address fields). The form
     asks **only the fields the seller enabled** in Checkout settings and
     validates exactly those. **Customers see their saved
     addresses as selectable rows** (primary preselected) and can add a
     new one inline (saved to the address book); if the store collects
     email and the chosen address has none, a small email field tops it
     up. Confirming collapses the step to
     an editable summary.
  2. **Choose Payment Method** — Online Payment / Cash on Delivery,
     limited to what the seller enabled in Payment settings **and** what
     this cart allows: if any item has Cash on Delivery switched off, the
     COD card is greyed out and names the item(s).
  Delivery orders can also give a **billing address** that differs from the
  delivery address (same by default).

  The **order summary is priced by the server**: subtotal, shipping (with
  the reason — "Free on orders above ₹1,000", "Rate for 'Heavy Item'"),
  tax and discount (0 today), and the total are fetched as a quote whenever
  the cart or the delivery/pickup choice changes, and re-computed at
  placement — the page never adds up money itself.

  Once a delivery address is chosen, every item is **checked against its
  pincode**: items the seller doesn't deliver there are flagged on the
  line ("Not deliverable to pincode 629154"), a note explains the fix
  (choose another address or remove them), and Place Order stays disabled
  until the order is clean. Pickup orders skip this.

  With both steps complete, **Place Order is live**: the server re-prices
  every line from the live catalog, validates the seller's payment/
  shipping/delivery-area/checkout configs, decrements stock transactionally (no
  overselling), and creates the order with a customer-friendly order
  number. The store's cart lines clear and the customer lands on a
  store-themed **Order Success** page (order number, paid/pay-on-delivery
  status, items, delivery or pickup summary) that guests can reopen by
  link. **Payment:** Cash on Delivery is live end-to-end; **online payment
  runs through the Cashfree gateway** (hosted checkout via the Cashfree web
  SDK — the success page tracks the payment, refreshes itself until it
  confirms, and offers **Pay now / Retry payment** while unpaid; see
  `docs/CASHFREE_PAYMENTS.md`). Without gateway keys, development builds
  simulate the payment ("DEV-SIMULATED") and production refuses online
  payment — a production build can never fake a payment.
- **Saved addresses** — every customer has an address book (`/addresses`,
  account menu → Saved Addresses): up to 10 delivery addresses (optional
  label, name, phone, optional email, address, pincode, state, country),
  one marked **primary** (the default checkout suggestion; the first
  address becomes primary automatically and deleting the primary promotes
  the oldest remaining). Checkout offers the list as one-tap suggestions.

Future releases add: automatic Cashfree refunds on cancellation (today a
paid order's refund is executed from the Cashfree dashboard),
shipping-charge rules, customer-side order tracking/cancellation,
dedicated store policy pages (policy links are already supported in
the footer), and additional configuration.

**SEO still to come** — feeds for Google Merchant Center and the Meta
catalog, reviews, seller-editable SEO fields, more landing
pages and seller sharing tools — is the roadmap in [SEO.md](./SEO.md). (Footer/business
info, bank accounts, payment + shipping + checkout settings, customer
addresses, order placement, and seller order management — confirm → pack
→ ship → deliver + pre-shipment cancellation — have all landed.)

Backed by the customer-scoped `/api/v1/stores` API (see API.md).

---

# Marketplace Homepage (`/`)

The platform's public entry point (full spec: `HomePage_mpv.md`) — a
**store-discovery** page, not a shopping page; shopping happens inside
`/store/{storeSlug}`. Public for guests and signed-in customers alike;
sign-in moved to its own `/login` page.

It is written for the marketplace as it **is**, not as it will be. Two rules
follow from that, and they decide most of what is on the page:

- **Nothing counts itself out loud.** A visitor's reason to trust the platform
  is what it guarantees — you buy straight from the seller, you can pay cash on
  delivery, online payment goes through the gateway — and each of those is as
  true on the third store as on the three-thousandth. A counter reading "3"
  argues against the page it sits on.
- **Nothing is laid out for a fullness it does not have.** Rows cap their
  columns at the number of things actually in them, so three stores read as a
  deliberate three-up rather than a four-up with a hole; anything whose length
  nobody controls scrolls sideways instead of wrapping into a ragged grid.

- **The opening** — the platform's own campaign banner, then one slim bar
  carrying what the site is, a three-point trust row (straight from the seller ·
  cash on delivery · secure online payment) and the popular categories to start
  from. The banner is the hero; the bar explains it in a line rather than
  competing with it.
- **Global search** — one box searching stores, products and categories
  platform-wide (results always grouped, never mixed; category/product hits
  open inside their owning store, since categories are per-store — there is
  no global category page).
- **Recent searches** — local to the browser, shown as chips, hidden when
  empty.
- **Top Stores** — published stores with at least 2 products with a photo;
  admin-**verified** stores (GSTIN checked by hand, "Verified seller" badge)
  first, then real deliveries, logo, catalog size and newest publish (rules in
  `docs/API.md`, `GET /public/stores`), shown
  as **portrait** storefront-preview cards: a **mosaic of the shop's own
  product covers**
  (up to four — a shop is a collection, and one cropped product photo says
  nothing about it), its logo, the store name, a **New** badge for a shop opened
  in the last month, **what the shop sells** (its first couple of shelves —
  "Mobiles · Accessories", because a name like "Poorvika" decodes to nothing on
  its own) and a **Visit store** button. It deliberately does not print how many
  products a shop has: that is the shop's number, not a reason to open it. A shop with no photos yet gets a brand-tinted panel rather than a
  grey placeholder. Empty state invites
  the visitor to be the first seller. There is deliberately **no star
  rating**: with no review system, every card said "No reviews yet", which
  reads as a verdict on the platform rather than as a space reserved for a
  future one.
- **Category rows** — the main product feed: one row per category, so a
  shopper sees a row of women's clothes, a row of books, and so on, instead
  of one mixed list. Automatic by default (the most specific categories with
  6+ products — "Women" and "Men", never one mixed "Fashion"; never "Other");
  the platform team can pick and order the rows instead (Homepage sections).
  Inside a row **shops take turns**, so a seller who uploads forty products
  at once does not push every other seller in that category off the
  homepage. **Fresh finds** (the newest products) is one row below them, also
  with shops taking turns.
- **Recently Viewed** — stores the visitor opened before (local snapshots,
  published stores only), hidden when empty.
- **My Stores** — shown only to owners: status chip + Manage shortcut +
  create-another card.
- **Become a Seller** — prominent CTA panel: the offer and its proof points
  on one side, **how it actually works** (create your store → add your
  products → publish and share) on the other. The button reads "Create another
  store" for existing owners, and guests pass through sign-in straight to store
  creation. The same pitch stands alone at **`/sell`** — the seller landing
  page that seller ads link to: a "Name your store" form on the first phone
  screen (the name carries through sign-up into store creation), then the case
  for it — selling in chats vs taking orders, what's included, theming, the
  three steps and an FAQ — with nothing shopper-facing around it, and no seller
  counts, sales figures or testimonials until real ones exist.
- **Platform stats** — published-store, product and order counters exist in
  the API but are **not shown on the homepage**. They will be worth showing
  when they are worth reading.
- **Footer** — About / Privacy / Terms / Support / Contact open "coming
  soon" pages rather than dead links.

Deferred by design until real activity data exists: trending/featured/top
stores, popular products, deals, recommendations, reviews, follows.

---

# Website Pages

## Home
- Banner Carousel
- Featured Products
- Categories
- New Arrivals
- Best Selling Products
- About Business
- Contact Information

---

## Category Listing
- Product Grid
- Search
- Filters
- Sorting

---

## Product Details

Display:

- Product Images
- Product Name
- Description
- Category
- Price
- Available Stock
- Product Specifications
- Related Products

Actions

- Buy Now
- Add to Cart

---

## Shopping Cart

- Product List
- Quantity Update
- Remove Product
- Shipping Charge
- Total Amount

---

## Checkout

Customer Information

- Full Name
- Mobile Number
- OTP Verification
- Alternative Mobile Number
- Address
- District
- State
- Pincode

Order Summary

- Products
- Quantity
- Shipping Charge
- Total Amount

---

## Order Success

- Order ID
- Confirmation Message
- Estimated Delivery
- Track Order Button

---

## Order History

Access using

- Mobile Number
- OTP Verification

Customer can view

- Previous Orders
- Order Details
- Order Status

---

# Product Management

Admin can

- Add Product
- Edit Product
- Delete Product
- Enable/Disable Product

Each Product contains

- Product Name
- SKU
- Category
- Brand
- Description
- Price
- Discount Price
- Stock Quantity
- Multiple Images
- Specifications
- Status

Product groups (families)

- An option's values can be typed (variants of the product) or be other
  products of the store — a family of separate products that are the same
  item on one axis (Colour: Maroon / Blue / Tan), each with its own photos,
  price, offer, stock and URL
- Every member is listed, searchable and buyable like any other product;
  on each member's page the family shows as a row of swatches that switch
  to the others
- "Create new product for this value" makes a draft copy of the shared
  details (name, category, description, specifications, delivery, COD)

---

# Category Management

Admin can

- Add Category
- Edit Category
- Delete Category
- Change Display Order

Example

Sports
- Cricket Bat
- Cricket Ball

Electronics
- Mobile
- Laptop

Clothing
- Shirts
- Shoes

Future categories can be added without development.

---

# Inventory Management

- Stock Quantity
- Low Stock Alert
- In Stock (not labelled on the storefront — only Low / Out of stock are)
- Out of Stock
- Sale — shown wherever a variant's MRP is above its selling price, and only there

---

# Image Management

- Upload Multiple Images
- Change Cover Image
- Delete Images

---

# Order Management

Admin can

- View Orders
- Search Orders
- Update Order Status
- Cancel Orders
- View Customer Details

Order Status

- Pending
- Confirmed
- Packed
- Shipped
- Delivered
- Cancelled

---

# Shipping Management

Shipping charge should be configurable.

Support

- Fixed Shipping
- District-wise Shipping
- State-wise Shipping
- Free Shipping (optional)

The shipping amount is calculated automatically during checkout.

---

# OTP Verification

OTP verification required for

- Placing Order
- Viewing Order History

Customer account creation is **not mandatory**.

---

# Authentication Requirements

As this is a global e-commerce platform, the authentication system should support
multiple sign-in providers behind a provider-agnostic module (real email/SMS/OAuth
services are plugged in later without changing the core auth logic).

## Login Options
- Users **register** with:
  - Email address + password (**primary** — email verified before the account is created)
  - Google Sign-In (*temporarily disabled in the current build — no token verifier
    is wired yet*)
  - Apple Sign-In (*future*)
- Users **log in** with any of the above, **plus**:
  - Mobile number (OTP) — available after linking the number from the Profile
    section (mobile numbers cannot create accounts)

## Account Linking
- A user links a **mobile number** from the Profile section (verified by SMS OTP);
  the number then works as an OTP sign-in method.
- If the number already belongs to another account, linking is rejected with a
  clear error.

## Linking Rules
- A mobile number can be linked to **only one user account**.
- An email address can be linked to **only one user account**.
- A mobile number cannot be linked to multiple email accounts.
- An email address cannot be linked to multiple mobile numbers.

## Verification
- Email linking must be verified using an email verification link or OTP.
- Mobile number linking must be verified using an SMS OTP.
- Linking is completed only after successful verification.

This approach provides a flexible authentication experience while ensuring that each email address and mobile number uniquely identifies a single user account.

---

# Search

- Product Search
- Category Search

---

# Platform Admin Console (`/admin`)

The UnieMax operator's console — a **separate application** from the
storefront (its own bundle, downloaded only by someone who opens `/admin`),
sharing the same look through one token layer. Fully responsive: a fixed
sidebar on a laptop, a drawer on a phone, and every table becomes a stacked
card list below `md`.

Sign-in is email + password only (accounts are provisioned, there is no
self-service signup or reset). Because it is the highest-privilege surface,
the session **refreshes silently every 10 minutes**, **signs out after 30
minutes idle**, and drops straight to the login screen if the session is
revoked from anywhere else.

- **Dashboard** — the platform's health in one screen: revenue, orders,
  stores and customers up top (each linking to the page that can act on it);
  a revenue/orders trend over 7 / 30 / 90 days; the payment split
  (online vs cash); the order pipeline; top stores and products; a low-stock
  watch list; and a banner when the payment gateway or push notifications
  aren't configured.
- **Orders** — every order across every store, filterable by status, payment
  status, method, store and date, searchable by order number, customer name,
  phone, store or gateway reference. The detail page shows items, money,
  contact/delivery snapshot, the payment reference and a lifecycle timeline.
  **Deliberately read-only** — the seller moves their own orders along, and
  the platform overriding that would make their dashboard lie.
- **Payments** — the same orders through the money lens: settlement status,
  method, gateway reference, and per-status totals for whatever is filtered.
- **Seller payouts** — the money UnieMax sends a seller for an order the
  customer paid online, once it is delivered. Cash-on-delivery orders need
  none (the seller holds the cash). Paid from the order page's **Seller
  payout** section, which shows the order total, what is paid out, what is
  in progress, what is left, and the store's primary bank account:
  - **Record manual payout** — for money an admin sent by hand from a savings
    account (their own or someone else's): amount, sender name, sender bank
    and last 4 digits (optional — a full account number is never stored),
    payment date, approximate time (optional), UTR (optional), notes
    (optional) and status. Who recorded it is saved.
  - **Pay via PaymentHub** — PaymentHub sends it through the gateway; the
    hub's answer and webhooks update the status, and the gateway, hub
    references, request and response are kept. Switched off until PaymentHub
    offers payouts.
  Every payout keeps its full status history (pending, processing, paid
  out, failed, reversed, cancelled), separate from the order status. Nothing
  can be paid out twice by accident: the payouts on an order never add up to
  more than its total, and a double click saves one payout. A mistake is
  never deleted — it is marked cancelled with a reason. The **Seller
  payouts** page lists orders still to pay (oldest delivery first) and every
  payout made, searchable by UTR, sender, order or store, for reconciliation.
  When a payout is marked **Paid out** (by hand or by PaymentHub), the seller
  gets an **email** and a **WhatsApp** message with the amount, order,
  platform fee, COD dues adjusted, bank (last 4 digits), UTR and date, and a
  button to their Earnings page. SMS is on hold.
- **Advance payouts** (rules: docs/seller-finance/README.md §9) — some
  sellers ask to be paid before delivery. UnieMax may agree, at its own risk,
  for stores an admin trusts: an **Allow advance payouts** switch per store
  (off by default; on the order's Seller payout card or the store's finance
  page, with the risk explained before it is turned on). Then an online, paid
  order that is not delivered yet can be paid by hand — the full amount the
  seller earns, or a part, in one or more advances. It is tracked as its own
  balance (**Paid in advance**). On delivery it comes out of what the seller
  earns, so only the rest is paid. If the order is cancelled or refunded, the
  seller owes it back and it is taken from their next payouts (like COD
  dues). The seller sees "Advance paid" on the order, a **Paid to you in
  advance** tile on Earnings, and an email that says it is an advance.
- **Seller finance** (full rules: docs/seller-finance/README.md) — UnieMax
  takes a **platform fee %** on the product price (never shipping), set under
  **Finance → Fee settings** and 0% to start. Customers never see it; sellers
  see it under the price when they add a product ("you receive ₹…"). A
  **gateway fee %** (0% to start) is paid by UnieMax for now. A change applies
  to orders placed from its start time; old orders keep their fee. When an
  order is delivered, the seller's ledger records it: an online order adds
  "total − fee" to what UnieMax owes the seller; a cash order adds the fee to
  what the seller owes UnieMax. Those COD dues are taken from the seller's
  next manual payout. **Seller balances** shows each store's balances and
  every entry, with corrections (reason required). Sellers see the same on
  their **Earnings** page, and each order's bill, payment mode and whether
  the money reached them on **Transactions**.
- **Policies** — rules UnieMax publishes, first the **seller payout policy**
  (PYO-001: delivered before the cutoff → paid the same day, transfers in an
  evening window, every day). Any admin drafts a change with a live preview;
  only a super admin publishes, now or from a date. A published version
  never changes; everyone reads the version in force and every earlier one
  on the public **Policies** page (`/policies`, one tab each for sellers,
  customers and suppliers — a seller's Earnings links open it in a new tab),
  and each payout says which version it was paid under (docs/policyhub/).
- **Products** — the seller catalog across all stores, with inventory views
  (low stock, out of stock) and the platform's one moderation lever:
  **hide a listing** (with a reason the seller is told). It flips the same
  visibility switch the seller uses, so there is never a contradiction.
- **Stores & sellers** — every store, published, draft or suspended, with its
  owner, catalog size, orders and revenue. Two powers: **suspend a store**
  (removes it from the marketplace and stops new orders, while the owner
  keeps access to fix the cause) and **verify a payout account** — "Verify
  with bank" has PaymentHub check it with the bank (5 checks a day per
  store), or the admin decides by hand, with a required note on failure.
- **Customers** — buyers and sellers together (they are the same account
  type), with **blocking**: no future sign-in by any method, and every signed-in
  device logged out at once.
- **Support** — one queue for everything written to the platform: sellers
  about their stores and shoppers about their orders and accounts, each row
  marked Seller or Shopper and filterable by either (two separate queues
  would just mean one of them going unread). It opens on **what still needs a
  reply**, oldest first, because a queue's job is to show what is owed rather
  than what is newest. A ticket page carries the whole conversation, the
  reply box (replying marks the ticket as being worked on, so the queue can't
  quietly lie) and triage — a status change is told to the reporter, priority
  stays internal.
- **Store themes** — the appearance templates sellers pick from: view them
  all, create and edit (name, one-line description, the five colors, order),
  and **enable or disable** — only enabled templates reach a seller's picker.
  Each row and the editor show the palette as a miniature storefront, so the
  CTA's text contrast is judged where it actually matters. Safe by design:
  a store keeps its **own copy** of the colors it applied, so editing,
  disabling or deleting a template never changes a live storefront. The
  starter five were built from real, well-configured stores — their colors
  only, no other store data.
- **Notifications** — the admin's own feed, push opt-in per device, and a
  **platform broadcast** to admins, sellers or all customers (confirmed with
  a preview, since it can't be recalled).
- **Activity log** — an append-only record of every change an admin has made:
  who, what, when, from which IP. Never edited or deleted.
- **Admin users** (super admins only) — create admins, change roles,
  deactivate, reset passwords. The platform refuses to let anyone change
  their own role, deactivate themselves, or remove the last super admin.

---

# Help & Support

**Help & Support** covers the three conversations the product has. Which one
you are in is decided by where you open it, and each is answered by the side
that can actually act:

| Where | Who writes | Who answers |
| ----- | ---------- | ----------- |
| Account menu → Help & Support | a shopper | **UnieMax** — orders, payments and refunds, a listing, the account, or **reporting a store or seller** |
| A storefront's Help & Support (top bar + footer of `/store/{shop}`) | a shopper | **the shop** — their order with it, a return, a product |
| Store management → UnieMax Support | a seller | **UnieMax** — that shop's payouts, catalog, settings |

A seller answers the second from **Store management → Customer Support**, the
shop's own inbox. The two sections are named for who is on the other end
because "Help & Support" would describe both equally.

They are one feature throughout, kept apart by who a thread is *with*: a
seller who also shops sees their store threads under the store, their
personal ones in the account menu, and their customers' in the inbox — never
mixed. UnieMax is **not a party** to a shopper's conversation with a shop and
never sees it; a shopper who needs the platform to step in uses "Report a
store or seller" instead.

Two routes out of a problem, in the order they are useful:

1. **Contact them directly** — email and phone (plus working hours), always
   on the page as tap-to-call / tap-to-email links. UnieMax's own details on
   the platform pages; the shop's own on its storefront. No sign-in needed —
   a phone number needs no account.
2. **Raise a ticket** — a tracked thread with a quotable reference number,
   answered inside the app. This one does need an account, since a
   conversation has to belong to somebody; a signed-out visitor on a
   storefront is offered sign-in rather than a form that would fail on
   submit. The reporter picks what the issue is about (the topics offered
   match who they are writing to), writes it up, and can leave a different
   reply-to email or phone than the account's.

How a ticket behaves, and why:

- The reporter sees the whole conversation and gets a notification whenever
  the platform replies or changes the ticket's state.
- Replying to a ticket the team marked **resolved reopens it** — "resolved" is
  the platform's opinion, and the person who raised it gets to disagree
  without starting over.
- **Closing is final** for both sides. If the problem comes back it is a new
  ticket, so one thread never turns into three unrelated issues.
- The reporter never chooses a priority: offered the choice, everything
  becomes urgent and the queue stops meaning anything. The platform team
  sets it — and sellers don't set it either, since a shop's inbox is small
  enough to read without one.
- A shop owner cannot message their own store: that thread would land in
  their own inbox.

---

# Notifications

**Live (email, via Resend):** order confirmation to the customer and a
"new order" alert to the seller on placement; customer updates on
Confirmed / Shipped / Delivered / Cancelled. The customer address falls
back to the account's login email when the store's checkout doesn't
collect one; emails carry deep links when the storefront origin is
configured.

**Live (in-app + push):** every account — customer, seller and admin — has a
**notification bell** with an unread badge, and can switch on **browser push
notifications per device** so alerts arrive with the tab closed. The feed is
kept server-side, so nothing is lost when a device is offline or has push
turned off. What fires: order placed (customer, seller and admins), order
Confirmed / Shipped / Delivered / Cancelled (customer), store suspended or
restored, product hidden or restored, payout account verified or failed
(seller), account unblocked (customer), and admin broadcasts. Push is
strictly opt-in and only ever requested from a button the person pressed.
Full detail: `docs/PUSH_NOTIFICATIONS.md`.

Future:

- Order SMS updates
- WhatsApp updates for customers (sellers already get WhatsApp reminders,
  campaigns and order alerts from the platform's WhatsApp module — see
  `docs/BACKEND_CONTEXT.md` → WhatsApp Cloud API)
- Per-kind notification preferences

---

# Payment

Phase 1 (live)

- Cash on Delivery
- Online payment via **Cashfree** (hosted checkout — UPI/cards/netbanking;
  see `docs/CASHFREE_PAYMENTS.md`)

Phase 2

- Automatic refunds via the Cashfree refund API
- Credit/Debit Cards
- Net Banking

---

# Affiliate Marketing (seller-run)

Each store can run its own affiliate programme: the seller switches it on,
sets a default commission (percentage of the line or a fixed amount per
item), an attribution window and a hold period, decides which products are
open to affiliates (with optional per-product rates), and invites partners by
email. A partner accepts on their customer account, gets short links per
product or for the store home, and earns a commission on every order line
that comes through a link — created when the order is placed, approved once
it is delivered and the hold period passes, cancelled with the order. Sellers
see partners, invitations and commissions inside store management; partners
have their own portal; platform admins can suspend partners and override
commissions. Payout of approved commissions waits for the platform ledger.
Full rules and design: [AFFILIATE.md](./AFFILIATE.md).

---

# Future Enhancements

- Coupons
- Wishlist
- Product Reviews
- Product Ratings
- Recently Viewed Products
- Multiple Admins
- Multiple Vendors — dropshipping: sellers bring their own suppliers, who ship
  straight to customers; plan and status in [dropshipping/](./dropshipping/README.md)
- Delivery Partner Integration
- Invoice Download (PDF)
- Analytics Dashboard
- GST Support

---

# Non-Functional Requirements

- Responsive Website
- Fast Loading
- SEO Friendly — **met for the storefront.** Every public page has its own
  title, description, social card and structured data; store, product and
  category pages arrive with them already in the HTML, so shared links preview
  as the product or shop and deleted pages answer "not found"; sitemaps list
  every published store and product; `/c/{slug}` pages let category searches
  land on the platform. Details, rules and the roadmap: [SEO.md](./SEO.md).
- Secure APIs
- Image Optimization
- Cloud Storage
- Backup & Recovery

---

# Suggested Technology Stack

## Frontend
- React
- Tailwind CSS

## Backend
- Node.js

## Database
- PostgreSQL

## File Storage
- AWS S3

## Authentication
- OTP (SMS)

## Hosting
- AWS / DigitalOcean / VPS

---

# Phase 1 Deliverables

- White-label website
- Product management
- Category management
- Inventory management
- Shopping cart
- Guest checkout with OTP
- Dynamic shipping charges
- Order management
- Order history
- Responsive design

---

# Initial Business Configuration

Business Type
- Cricket Equipment

Categories

- Hard Tennis Bats
- Soft Tennis Bats

Products

- Multiple bat models under each category

The system should allow adding completely new categories and products in the future without requiring application changes.