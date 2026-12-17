import { call, callList, http } from '../../../shared/auth/http'
import type { ListMeta } from '../../../shared/auth/http'
import { storefrontOrigin } from '../../../shared/appOrigin'
import { EMPTY_PROFILE, PERMISSIVE_READINESS } from './storeProfile'
import type {
  Readiness,
  StoreProfile,
  StoreProfilePatch,
} from './storeProfile'

export * from './storeProfile'

/**
 * Stores feature — typed client for the real backend API
 * (`/api/v1/stores`, cookie-authed; endpoints in docs/API.md).
 *
 * A customer account can own multiple stores. Creation is minimal by
 * design: name required, logo optional (S3 upload lands later — until
 * then no logo is sent).
 */

export interface StoreThemeColors {
  backgroundColor: string
  primaryColor: string
  /** Links, prices & flat highlights. `null` = Auto (follows primary). */
  secondaryColor: string | null
  /** Cards & panels. `null` = Auto (derived from the background). */
  surfaceColor: string | null
  /**
   * Text on primary (CTA) buttons. `null` = Auto — white or near-black,
   * picked from the button color's luminance so the label stays readable.
   */
  buttonTextColor: string | null
}

/** The five color keys, in the order the Appearance editor shows them. */
export const THEME_COLOR_KEYS = [
  'backgroundColor',
  'primaryColor',
  'secondaryColor',
  'surfaceColor',
  'buttonTextColor',
] as const satisfies readonly (keyof StoreThemeColors)[]

/**
 * The store's appearance: the five colors plus where the palette came from.
 *
 * `templateId` is **provenance, not a live link** — applying a template copies
 * its colors into this row, so the store keeps rendering exactly as it does
 * today even if the template is later edited, disabled or deleted (and a
 * seller's edits never travel back to the template). `themeName` is the name
 * the seller gave their customised palette; while it is null the store is
 * simply on the template named by `templateId`.
 */
export interface StoreTheme extends StoreThemeColors {
  templateId: string | null
  themeName: string | null
}

/** Just the colors — what gets compared against, and copied from, a template. */
export function themeColors(theme: StoreThemeColors): StoreThemeColors {
  return {
    backgroundColor: theme.backgroundColor,
    primaryColor: theme.primaryColor,
    secondaryColor: theme.secondaryColor,
    surfaceColor: theme.surfaceColor,
    buttonTextColor: theme.buttonTextColor,
  }
}

/** Do two palettes paint the same storefront? Drives "customised" detection. */
export function sameColors(a: StoreThemeColors, b: StoreThemeColors): boolean {
  return THEME_COLOR_KEYS.every(
    (key) => (a[key] ?? '').toLowerCase() === (b[key] ?? '').toLowerCase(),
  )
}

/**
 * Storefront homepage sections. The owner controls both **order** and
 * visibility, so this is an ORDERED LIST, not a flag map. A section renders
 * only when it is enabled AND has content — enabling one never forces an empty
 * row to appear. The header/top bar is not a section (fixed chrome).
 */
export const HOMEPAGE_SECTION_KEYS = [
  'banners',
  'categories',
  'featured',
  'newArrivals',
  'bestSellers',
  // Flag-free rows: they merchandise the catalog as it stands, so a shop that
  // has ticked nothing still has products on its homepage. Below the curated
  // rows, so ticking flags always outranks them.
  'categoryRows',
  'catalog',
] as const

export type HomepageSectionKey = (typeof HOMEPAGE_SECTION_KEYS)[number]

/**
 * The presentation variants each section can be rendered in — mirror of
 * `HOMEPAGE_SECTION_LAYOUTS` on the server, which validates writes against it.
 *
 * Every value maps to a composition `StoreHomePage` already draws, which is
 * what lets the Store Builder offer it as a two-or-three-button choice with
 * nothing to explain. An empty array means the section has exactly one shape
 * (its composition follows the data) and the builder shows no layout control.
 *
 * A layout is a *preference*, never a promise: the storefront still falls back
 * to the capped grid row when a section holds too few products for the shape
 * asked for, so picking Spotlight for a three-product row cannot leave a hole.
 */
export const HOMEPAGE_SECTION_LAYOUTS = {
  banners: [],
  categories: ['chips', 'tiles', 'pills', 'labels', 'tabs'],
  featured: ['spotlight', 'rail', 'grid'],
  newArrivals: ['rail', 'grid'],
  bestSellers: ['rail', 'grid'],
  categoryRows: [],
  catalog: ['grid', 'rail'],
} as const satisfies Record<HomepageSectionKey, readonly string[]>

/**
 * Per-section presentation, all of it optional. Absent means **"use the
 * platform default"**, so a store that has never been customised stores
 * nothing and renders exactly as it always has.
 */
export interface HomepageSectionSettings {
  /** Heading override. Absent = the platform's own name for the row. */
  title?: string | null
  /** The small line that sits with the heading. */
  subtitle?: string | null
  /** One of `HOMEPAGE_SECTION_LAYOUTS[key]`. */
  layout?: string | null
}

export interface HomepageSection {
  key: HomepageSectionKey
  enabled: boolean
  /** Omitted entirely when the seller has customised nothing. */
  settings?: HomepageSectionSettings
}

/** The layouts this section offers, or `[]` when it has only one shape. */
export function sectionLayouts(key: HomepageSectionKey): readonly string[] {
  return HOMEPAGE_SECTION_LAYOUTS[key]
}

export const DEFAULT_HOMEPAGE_SECTIONS: HomepageSection[] =
  HOMEPAGE_SECTION_KEYS.map((key) => ({ key, enabled: true }))

/** Trim a stored string field to a usable value, or drop it. */
function cleanSectionText(raw: unknown, max: number): string | undefined {
  if (typeof raw !== 'string') return undefined
  const text = raw.trim().slice(0, max)
  return text.length > 0 ? text : undefined
}

/**
 * Normalise one stored settings object — mirror of `resolveSectionSettings`
 * on the server. A layout the storefront no longer draws is DROPPED rather
 * than kept, so the section falls back to its default composition instead of
 * rendering nothing. Returns `undefined` when nothing survives.
 */
export function resolveSectionSettings(
  key: HomepageSectionKey,
  raw: unknown,
): HomepageSectionSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  const allowed = HOMEPAGE_SECTION_LAYOUTS[key] as readonly string[]

  const out: HomepageSectionSettings = {}
  const title = cleanSectionText(obj.title, 60)
  if (title) out.title = title
  const subtitle = cleanSectionText(obj.subtitle, 120)
  if (subtitle) out.subtitle = subtitle
  const layout = cleanSectionText(obj.layout, 20)
  if (layout && allowed.includes(layout)) out.layout = layout

  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Normalise the `homepage` JSON the server stores into an ordered section
 * list. Mirror of the backend `resolveHomepage`: tolerates null, the new
 * `{ sections }` shape (back-filling any newly-added key at its canonical
 * position), and the legacy boolean map. Keep the two in lockstep.
 */
export function resolveHomepage(raw: unknown): HomepageSection[] {
  const isKey = (k: unknown): k is HomepageSectionKey =>
    typeof k === 'string' &&
    (HOMEPAGE_SECTION_KEYS as readonly string[]).includes(k)

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>
    if (Array.isArray(obj.sections)) {
      const seen = new Set<HomepageSectionKey>()
      const out: HomepageSection[] = []
      for (const item of obj.sections) {
        const key = (item as { key?: unknown } | null)?.key
        if (isKey(key) && !seen.has(key)) {
          seen.add(key)
          const settings = resolveSectionSettings(
            key,
            (item as { settings?: unknown }).settings,
          )
          out.push({
            key,
            enabled: (item as { enabled?: unknown }).enabled !== false,
            ...(settings ? { settings } : {}),
          })
        }
      }
      // A section added since this store last saved lands where the platform
      // put it in HOMEPAGE_SECTION_KEYS, not at the bottom.
      for (const key of HOMEPAGE_SECTION_KEYS) {
        if (seen.has(key)) continue
        const canonical = HOMEPAGE_SECTION_KEYS.indexOf(key)
        const at = out.findIndex(
          (s) => HOMEPAGE_SECTION_KEYS.indexOf(s.key) > canonical,
        )
        const entry = { key, enabled: true }
        if (at === -1) out.push(entry)
        else out.splice(at, 0, entry)
      }
      return out
    }
    // Legacy boolean-map shape.
    return HOMEPAGE_SECTION_KEYS.map((key) => ({
      key,
      enabled: obj[key] !== false,
    }))
  }
  return DEFAULT_HOMEPAGE_SECTIONS.map((s) => ({ ...s }))
}

// ---------------------------------------------------------------------------
// Footer — owner-managed storefront footer content
// ---------------------------------------------------------------------------

/**
 * One business location shown in the storefront footer. Address, mobile
 * number and email are required; the rest is optional. `lat`/`lng` come from
 * the management page's map picker (always both or neither) and power the
 * storefront's "View on Google Maps" link.
 */
export interface FooterLocation {
  /** Stable row id, minted by the server (null on a not-yet-saved row). */
  id: string | null
  /** Branch / location name, e.g. "Head Office". */
  label: string | null
  address: string
  contactPerson: string | null
  phone: string
  altPhone: string | null
  email: string
  /** Free-text business hours, e.g. "Mon–Sat, 9 AM – 8 PM". */
  hours: string | null
  isPrimary: boolean
  lat: number | null
  lng: number | null
}

/**
 * Social profiles. Facebook / Instagram / YouTube are the launch platforms;
 * the rest are future-ready — the storefront renders whichever are set.
 * `whatsapp` is a NUMBER (rendered as a wa.me link), not a URL.
 */
export const FOOTER_SOCIAL_KEYS = [
  'facebook',
  'instagram',
  'youtube',
  'whatsapp',
  'x',
  'linkedin',
  'telegram',
  'pinterest',
] as const

export type FooterSocialKey = (typeof FOOTER_SOCIAL_KEYS)[number]

export type FooterSocial = Record<FooterSocialKey, string | null>

export interface FooterInfo {
  /** Short business description ("About Us"). */
  about: string | null
  establishedYear: number | null
  gstNumber: string | null
  registrationNumber: string | null
}

export interface FooterSupport {
  email: string | null
  phone: string | null
  whatsapp: string | null
  hours: string | null
}

/**
 * Store policy links. The dedicated policy PAGES arrive in a later release —
 * until then each entry is an optional external URL, so the footer structure
 * supports policies from day one.
 */
export const FOOTER_POLICY_KEYS = [
  'privacy',
  'terms',
  'shipping',
  'returns',
  'cancellation',
] as const

export type FooterPolicyKey = (typeof FOOTER_POLICY_KEYS)[number]

export type FooterPolicies = Record<FooterPolicyKey, string | null>

/** A custom footer link (About Us, FAQ, Careers, Blog…). */
export interface FooterLink {
  label: string
  /** Full URL (https://…) or an in-app path starting with /. */
  url: string
}

/**
 * The full footer configuration. The server stores it as the `Store.footer`
 * JSON column and always returns it RESOLVED to this complete shape (missing
 * sections defaulted), so no client-side normalizer is needed.
 */
export interface StoreFooter {
  locations: FooterLocation[]
  social: FooterSocial
  info: FooterInfo
  support: FooterSupport
  policies: FooterPolicies
  links: FooterLink[]
  /**
   * Full custom copyright line. `null` = default — the storefront renders
   * "© {year} {store name}. All Rights Reserved."
   */
  copyrightText: string | null
}

export const EMPTY_FOOTER: StoreFooter = {
  locations: [],
  social: {
    facebook: null,
    instagram: null,
    youtube: null,
    whatsapp: null,
    x: null,
    linkedin: null,
    telegram: null,
    pinterest: null,
  },
  info: {
    about: null,
    establishedYear: null,
    gstNumber: null,
    registrationNumber: null,
  },
  support: { email: null, phone: null, whatsapp: null, hours: null },
  policies: {
    privacy: null,
    terms: null,
    shipping: null,
    returns: null,
    cancellation: null,
  },
  links: [],
  copyrightText: null,
}

/**
 * PATCH payload — any subset of the footer SECTIONS. A present section
 * replaces that section wholesale (the management page saves one card at a
 * time); absent sections are untouched.
 */
export type StoreFooterPatch = Partial<StoreFooter>

/**
 * Payment methods the store accepts — how customers PAY. Online payment is
 * processed by UnieMax (payouts go to the seller's primary bank account);
 * the actual gateway arrives with the payments module — these switches gate
 * what the checkout will offer. How customers RECEIVE the order lives in
 * the separate shipping settings (`StoreShipping`).
 */
export interface StorePayments {
  acceptOnlinePayment: boolean
  acceptCod: boolean
}

/** Server defaults: COD on (the Phase-1 method), online off. */
export const DEFAULT_PAYMENTS: StorePayments = {
  acceptOnlinePayment: false,
  acceptCod: true,
}

/**
 * Fulfilment mode — the seller delivers orders, lets customers pick up
 * from a business location, or both. Default DELIVERY.
 */
export type ShippingMode = 'DELIVERY' | 'PICKUP' | 'BOTH'

/**
 * Pincode-based delivery-area rule — WHERE orders are delivered:
 *   ALL      → every pincode (`pincodes` always empty)
 *   INCLUDE  → only the listed pincodes
 *   EXCLUDE  → every pincode except the listed ones
 * The store's `shipping.deliveryRule` is the DEFAULT for every product; a
 * product's own `deliveryRule` (when not null) replaces it for that product.
 * Pincodes are 6-digit Indian PIN codes, stored normalised by the server.
 */
export type DeliveryRuleType = 'ALL' | 'INCLUDE' | 'EXCLUDE'

export interface DeliveryRule {
  type: DeliveryRuleType
  pincodes: string[]
}

export const DEFAULT_DELIVERY_RULE: DeliveryRule = { type: 'ALL', pincodes: [] }

/**
 * Shipping CHARGE — how much the seller charges per order (WHERE they
 * deliver is the delivery rule above). MVP pricing, mirrors the server's
 * `shippingRates.ts`:
 *   FREE                    → ₹0
 *   FLAT amount             → one charge per ORDER
 *   FLAT + freeAbove        → waived once the order subtotal reaches it
 * The store rate is the default for every product; a product's own
 * `shippingOverride` (FREE or FLAT, no threshold) replaces it. An order pays
 * the HIGHEST applicable per-order rate across its lines, never the sum.
 * The client never computes a charge — the checkout asks
 * `publicOrderApi.quote` and displays the answer.
 */
export type ShippingRateType = 'FREE' | 'FLAT'

export interface ShippingRate {
  type: ShippingRateType
  /** Per-order charge for FLAT; 0 for FREE. */
  amount: number
  /** FLAT only: subtotal at/above which shipping is free. Null = never. */
  freeAbove: number | null
}

export const DEFAULT_SHIPPING_RATE: ShippingRate = {
  type: 'FREE',
  amount: 0,
  freeAbove: null,
}

/** A product's own rate. `null` on the product = follows the store rate. */
export interface ProductShippingOverride {
  type: ShippingRateType
  amount: number
}

export interface StoreShipping {
  mode: ShippingMode
  /** The store-wide default rule; products without an override follow it. */
  deliveryRule: DeliveryRule
  /** The store-wide default charge; products without an override follow it. */
  rate: ShippingRate
}

export const DEFAULT_SHIPPING: StoreShipping = {
  mode: 'DELIVERY',
  deliveryRule: DEFAULT_DELIVERY_RULE,
  rate: DEFAULT_SHIPPING_RATE,
}

/**
 * What the PUBLIC shell says about shipping — the mode and the default
 * rate. The pincode lists never leave the server; the storefront asks about
 * one pincode at a time through `publicStoreApi.checkDelivery`.
 */
export interface PublicStoreShipping {
  mode: ShippingMode
  rate: ShippingRate
}

/**
 * Which customer fields this store's checkout collects — seller-toggled,
 * all default TRUE. A disabled field is hidden from the customer and
 * excluded from checkout validation. `name`/`phone`/`email` are CONTACT
 * fields (asked even for store pickup); the rest are DELIVERY fields
 * (skipped when the customer picks up).
 */
export const CHECKOUT_FIELD_KEYS = [
  'name',
  'phone',
  'email',
  'address',
  'pincode',
  'state',
  'country',
] as const

export type CheckoutFieldKey = (typeof CHECKOUT_FIELD_KEYS)[number]

/**
 * The seller's own checkout question — Post Office, Tehsil, District, a GST
 * number… CONTACT ones are asked on every order, DELIVERY ones only when the
 * order is delivered. Answers are sent under `id`; the label can be renamed.
 */
export type CustomFieldType = 'TEXT' | 'NUMBER' | 'CHOICE'
export type CustomFieldSection = 'CONTACT' | 'DELIVERY'

export interface CheckoutCustomField {
  id: string
  label: string
  description: string | null
  type: CustomFieldType
  section: CustomFieldSection
  required: boolean
  /** CHOICE only — what the customer picks from. */
  choices: string[]
}

/** Limits — mirror the backend's stores.schema.ts. */
export const MAX_CUSTOM_FIELDS = 10
export const MAX_CUSTOM_FIELD_CHOICES = 20
export const MAX_CUSTOM_ANSWER = 200

export type StoreCheckoutFields = Record<CheckoutFieldKey, boolean> & {
  customFields: CheckoutCustomField[]
}

export const DEFAULT_CHECKOUT_FIELDS: StoreCheckoutFields = {
  name: true,
  phone: true,
  email: true,
  address: true,
  pincode: true,
  state: true,
  country: true,
  customFields: [],
}

export interface Store {
  id: string
  name: string
  /** URL identity of the store (stable across renames) — used in share links. */
  slug: string
  logoUrl: string | null
  theme: StoreTheme
  /** Ordered homepage sections (order + per-section enabled). */
  homepage: HomepageSection[]
  /** Storefront footer content (always the complete resolved shape). */
  footer: StoreFooter
  /** Accepted payment methods (always the complete resolved shape). */
  payments: StorePayments
  /** Fulfilment mode (always the complete resolved shape). */
  shipping: StoreShipping
  /** Checkout field toggles (always the complete resolved shape). */
  checkout: StoreCheckoutFields
  /** Business identity, contact, addresses and tax IDs (resolved shape). */
  profile: StoreProfile
  /**
   * What the store still needs before it can publish, take online payments
   * or offer pickup. Computed server-side from one requirement registry, so
   * the checklist the seller sees is exactly what the server enforces.
   */
  readiness: Readiness
  /** Whether the store's public page is live for customers. */
  isPublished: boolean
  createdAt: string
  updatedAt: string
}

/**
 * The storefront "shell" — branding + the category tree, and deliberately
 * **no products**. Fetched once per store and reused by every storefront page,
 * so it stays small and cacheable however big the catalog is. Products are
 * queried per page through `publicStoreApi.listProducts`.
 */
export interface PublicStore {
  id: string
  name: string
  slug: string
  logoUrl: string | null
  /**
   * The logo on a wide 1200×630 link-preview card (small JPEG, served by the
   * API) — what store pages put in `og:image`. Null without a logo. See
   * docs/SEO.md.
   */
  shareImageUrl: string | null
  theme: StoreTheme
  /**
   * False only when the viewer is the store's owner looking at an
   * unpublished store (the draft preview) — for anyone else an unpublished
   * store is a plain 404. Drives the "draft preview" banner.
   */
  isPublished: boolean
  /** Owner-managed footer content (always the complete resolved shape). */
  footer: StoreFooter
  /** Accepted payment methods — what the checkout can offer. */
  payments: StorePayments
  /** Fulfilment mode — delivery, pickup or both (never the pincode lists). */
  shipping: PublicStoreShipping
  /** Which customer fields this store's checkout collects. */
  checkout: StoreCheckoutFields
  /** Root categories that have something shoppable, newest-first by creation. */
  categories: PublicCategory[]
}

export interface PublicCategory {
  id: string
  name: string
  /** URL identity — /store/{storeSlug}/category/{slug}. */
  slug: string
  /** Shelf artwork (seller picture, else taxonomy picture); null = none. */
  imageUrl: string | null
  /** Owner-picked for the homepage "Featured Categories" row. */
  isFeatured: boolean
  /** Visible products in this category *including* its subcategories. */
  productCount: number
  /** Any depth — the tree mirrors the seller's shelves. */
  subcategories: PublicCategory[]
}

/**
 * A product as a listing card needs it. Variants are represented only by a
 * COUNT — the listing never renders them (that belongs on the product page),
 * which is what keeps a page of a thousand-product catalog small.
 */
export interface PublicProduct {
  id: string
  name: string
  slug: string
  description: string | null
  /** Cheapest sellable variant ("From ₹X"). Decimal serialized as a string. */
  price: string | null
  priceMax: string | null
  /** That variant's MRP when above its price — the card's "Sale"; null = no sale. */
  compareAtPrice: string | null
  /** Total stock across sellable variants. */
  stockQuantity: number
  /** Real options only; 0 means a simple product with no picker. */
  variantCount: number
  category: { name: string; slug: string }
  /** Cover image (first by display order), or null while no image exists. */
  image: { url: string | null; altText: string | null } | null
}

/** One gallery item on the public product page. */
export interface PublicProductMediaItem {
  id: string
  type: 'IMAGE' | 'VIDEO'
  url: string | null
  altText: string | null
}

export interface PublicStoreVariant {
  id: string
  /** Derived label — the option values joined in type order ("M / Red"). */
  name: string
  /** Every variant carries its own price (the variant is the unit of sale). */
  price: string
  stockQuantity: number
  /** One value per option type — what the picker matches on. */
  optionValues: OptionValues
  /** Strike-through MRP; null = no discount shown. */
  compareAtPrice: string | null
  sku: string | null
  /** The gallery item that shows this variant; null = the cover. */
  mediaId: string | null
  /** Every photo this variant shows, in order ([0] = mediaId); empty = all photos. */
  mediaIds: string[]
}

/** Full product detail — the only payload that carries variants. */
export interface PublicProductDetail {
  id: string
  name: string
  slug: string
  description: string | null
  /** The cover photo as a link-preview image (small JPEG) — the `og:image`. Null without a photo. */
  shareImageUrl: string | null
  price: string | null
  priceMax: string | null
  /** Simple products: strike-through MRP and SKU; option products carry them per variant. */
  compareAtPrice: string | null
  sku: string | null
  stockQuantity: number
  category: {
    name: string
    slug: string
    /** Root first — the breadcrumb above it. */
    ancestors: { name: string; slug: string }[]
  }
  /**
   * The dimensions the picker renders, in order. Empty for a simple product.
   * A value may be listed with no sellable variant — the picker greys it.
   */
  optionTypes: ProductOptionType[]
  /** Ordered spec rows; empty means "fall back to the description". */
  specifications: ProductSpec[]
  /**
   * `restricted` — delivery is limited to some pincodes (the product's own
   * rule or the store default). The list itself is never sent: the page
   * checks the customer's pincode through `publicStoreApi.checkDelivery`.
   */
  delivery: { restricted: boolean }
  /**
   * The rate this product advertises — its own override (`source: PRODUCT`)
   * or the store rate. Informational; the order's charge is quoted over the
   * whole cart.
   */
  shipping: ShippingRate & { source: 'STORE' | 'PRODUCT' }
  /** Effective: the store accepts COD AND this product allows it. */
  codAvailable: boolean
  /** Sellable combinations in matrix order. Empty for a simple product. */
  variants: PublicStoreVariant[]
  /** Gallery, ordered: images by display order (first = cover), video last. */
  media: PublicProductMediaItem[]
  /**
   * The product families this one is in ("Colour": Maroon / Blue / Tan) —
   * each member a listing card plus its value, one of them the current
   * page. Rendered as a swatch row that navigates between the members.
   */
  groups: PublicProductGroup[]
  related: PublicProduct[]
}

/** One family on the product page: the axis, this page's value, every member. */
export interface PublicProductGroup {
  optionName: string
  value: string
  members: (PublicProduct & { value: string; isCurrent: boolean })[]
}

/** Category page header + breadcrumb ancestry. */
export interface PublicCategoryDetail {
  id: string
  name: string
  slug: string
  /** Root first — the breadcrumb above it. */
  ancestors: { name: string; slug: string }[]
  subcategories: { id: string; name: string; slug: string; productCount: number }[]
}

/**
 * Storefront banners — the owner's promo carousel at the top of the homepage.
 *
 * Two shapes, deliberately different: the OWNER list carries everything the
 * admin screen edits (including inactive rows and a resolved link label), the
 * PUBLIC list carries only what a shopper's browser needs.
 *
 * One image per banner, always 16:5 — the storefront scales it by width, so
 * there is no phone variant in either shape.
 */
export const BANNER_LINK_TYPES = ['NONE', 'CATEGORY', 'PRODUCT', 'URL'] as const

export type BannerLinkType = (typeof BANNER_LINK_TYPES)[number]

/** Where a CATEGORY/PRODUCT/URL banner currently points. */
export interface BannerLinkTarget {
  /** The destination's name — never the raw id the owner picked. */
  label: string
  /** Storefront path, or null once the target can no longer be linked. */
  href: string | null
  /** Deleted, or switched off, so the storefront would not serve it. */
  missing: boolean
}

/** One banner as the OWNER sees it. */
export interface StoreBanner {
  id: string
  /** Doubles as the image's alt text and the row's label in the admin list. */
  title: string | null
  imageUrl: string | null
  linkType: BannerLinkType
  /** Category/product id, or the address for a URL banner. */
  linkValue: string | null
  displayOrder: number
  isActive: boolean
  target: BannerLinkTarget | null
}

/** One banner as a SHOPPER sees it — active only, link already resolved. */
export interface PublicBanner {
  id: string
  title: string | null
  imageUrl: string | null
  /** Null renders the banner as a plain image rather than a dead link. */
  href: string | null
  /** True only for a URL banner — the one kind that leaves the site. */
  external: boolean
}

/** Metadata half of a banner write; the image travels separately. */
export interface StoreBannerInput {
  title?: string | null
  linkType?: BannerLinkType
  linkValue?: string | null
  isActive?: boolean
}

/** One homepage product row headed by a category, linking to its own page. */
export interface PublicCategoryRow {
  id: string
  name: string
  slug: string
  /** Newest products in this category *including* its subcategories. */
  products: PublicProduct[]
}

/** Homepage merchandising payload. */
export interface PublicStoreHome {
  /**
   * The owner's ordered section list — drives BOTH what renders and in what
   * order. Disabled sections arrive with their data array empty.
   */
  sections: HomepageSection[]
  /** Active banners in the owner's order — empty when the section is off. */
  banners: PublicBanner[]
  featuredCategories: PublicCategory[]
  featured: PublicProduct[]
  newArrivals: PublicProduct[]
  bestSellers: PublicProduct[]
  /** A row per category — up to three, each linking to that category page. */
  categoryRows: PublicCategoryRow[]
  /** Newest products across the whole shop, needing no flags. */
  catalog: PublicProduct[]
}

export type PublicSort =
  | 'newest'
  | 'popular'
  | 'bestselling'
  | 'price-asc'
  | 'price-desc'
  | 'alphabetical'

/**
 * Homepage merchandising sections a listing can be scoped to — each maps to
 * exactly one owner-controlled flag (same rule as the homepage rows). Target
 * of the homepage "View all" links.
 */
export type PublicSection = 'featured' | 'newArrivals' | 'bestSellers'

export const SECTION_TITLES: Record<PublicSection, string> = {
  featured: 'Featured Products',
  newArrivals: 'New Arrivals',
  bestSellers: 'Best Sellers',
}

/** Everything narrows server-side; nothing is filtered in the browser. */
export interface PublicProductQuery {
  /** Category SLUG — covers everything beneath it. */
  category?: string
  q?: string
  /** Scope to one homepage merchandising section. */
  section?: PublicSection
  sort?: PublicSort
  minPrice?: number
  maxPrice?: number
  inStock?: boolean
  page?: number
  pageSize?: number
}

/** "4999" → "₹4,999" · "499.5" → "₹499.50" (en-IN grouping). */
export function formatPrice(price: string | number): string {
  const value = Number(price)
  if (Number.isNaN(value)) return `₹${price}`
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`
}

export const DEFAULT_THEME: StoreTheme = {
  backgroundColor: '#f9fafb',
  // The platform's Primary Purple — a store that never opens Appearance
  // still looks like it belongs to UnieMax. Mirrors DEFAULT_STORE_THEME in
  // the backend's `stores.schema.ts`.
  primaryColor: '#6c3ef4',
  secondaryColor: null,
  surfaceColor: null,
  buttonTextColor: null,
  templateId: null,
  themeName: null,
}

/**
 * Which mount this client talks to.
 *
 * The seller's own dashboard and the admin console drive the SAME store pages
 * against the SAME backend plugin, mounted twice (see `stores.routes.ts`):
 *
 *   '/api/v1/stores'               the seller managing their own shop
 *   '/api/v1/admin/manage/stores'  an admin managing a seller's shop
 *
 * So the base is the only thing that differs, and each app sets it once at
 * boot — the storefront leaves the default, the admin console calls
 * `configureStoresApi`. Nothing below this line knows which app it is in.
 *
 * A plain module-level value is enough because the two apps are separate
 * bundles with separate entry points (`index.html` / `admin.html`); they never
 * share a runtime, so there is no case where both bases must be live at once.
 *
 * The CSRF cookie is picked from the request URL (`http.ts`), so pointing the
 * base at `/api/v1/admin/...` automatically switches this client to the admin
 * surface's cookie namespace — nothing else to configure.
 */
let storesBase = '/api/v1/stores'

export function configureStoresApi(mountBase: string): void {
  storesBase = mountBase
}

const base = () => storesBase
const PUBLIC_STORES = '/api/v1/public/stores'

/** Wire shape: theme/homepage are free JSON columns server-side. */
type RawStore = Omit<
  Store,
  | 'theme'
  | 'homepage'
  | 'footer'
  | 'payments'
  | 'shipping'
  | 'checkout'
  | 'profile'
  | 'readiness'
> & {
  theme: Partial<StoreTheme> | null
  homepage: unknown
  footer?: StoreFooter | null
  payments?: StorePayments | null
  shipping?: StoreShipping | null
  checkout?: StoreCheckoutFields | null
  profile?: StoreProfile | null
  readiness?: Readiness | null
}
type RawPublicStore = Omit<
  PublicStore,
  'theme' | 'footer' | 'payments' | 'shipping' | 'checkout'
> & {
  theme: Partial<StoreTheme> | null
  footer?: StoreFooter | null
  payments?: StorePayments | null
  shipping?: PublicStoreShipping | null
  checkout?: StoreCheckoutFields | null
}

/** Guarantees complete theme/homepage values regardless of what the row holds. */
function normalize(raw: RawStore): Store {
  return {
    ...raw,
    theme: { ...DEFAULT_THEME, ...(raw.theme ?? {}) },
    homepage: resolveHomepage(raw.homepage),
    // The server resolves footer/payments to their full shapes; the fallback
    // only guards against an older backend still in flight during a deploy.
    footer: raw.footer ?? EMPTY_FOOTER,
    payments: raw.payments ?? DEFAULT_PAYMENTS,
    shipping: raw.shipping ?? DEFAULT_SHIPPING,
    checkout: raw.checkout ?? DEFAULT_CHECKOUT_FIELDS,
    profile: raw.profile ?? EMPTY_PROFILE,
    // A backend that predates readiness allows everything, so a rolling
    // deploy degrades to the old behaviour instead of locking the seller out.
    readiness: raw.readiness ?? PERMISSIVE_READINESS,
  }
}

function normalizePublic(raw: RawPublicStore): PublicStore {
  return {
    ...raw,
    theme: { ...DEFAULT_THEME, ...(raw.theme ?? {}) },
    footer: raw.footer ?? EMPTY_FOOTER,
    payments: raw.payments ?? DEFAULT_PAYMENTS,
    shipping: raw.shipping ?? {
      mode: DEFAULT_SHIPPING.mode,
      rate: DEFAULT_SHIPPING_RATE,
    },
    checkout: raw.checkout ?? DEFAULT_CHECKOUT_FIELDS,
  }
}

/**
 * The customer-facing URL a store is shared at (public storefront page).
 * Storefront origin, not the current one: these screens also run inside the
 * admin console, whose host is `admin.…`.
 */
export function publicStoreUrl(slug: string): string {
  return `${storefrontOrigin()}/store/${slug}`
}

export const storesApi = {
  async list(): Promise<Store[]> {
    return (await call<RawStore[]>(http.get(base()))).map(normalize)
  },

  /**
   * Create a store. The logo is mandatory, so this is a MULTIPART request
   * carrying the name and the cropped logo together — the server never
   * writes a store without one.
   */
  async create(
    input: { name: string },
    logo: Blob,
    logoFilename: string,
    onProgress?: (fraction: number) => void,
  ): Promise<Store> {
    const form = new FormData()
    form.append('name', input.name)
    form.append('file', logo, logoFilename)
    return normalize(
      await call<RawStore>(
        http.post(base(), form, {
          onUploadProgress: (e) => {
            if (onProgress && e.total) onProgress(e.loaded / e.total)
          },
        }),
      ),
    )
  },

  async get(storeId: string): Promise<Store> {
    return normalize(await call<RawStore>(http.get(`${base()}/${storeId}`)))
  },

  async update(storeId: string, patch: { name?: string }): Promise<Store> {
    return normalize(await call<RawStore>(http.patch(`${base()}/${storeId}`, patch)))
  },

  /**
   * Update the business profile. Partial by key — send only the sections the
   * current screen owns, so the onboarding wizard can save one step at a
   * time and a seller who abandons midway keeps everything they typed.
   */
  async updateProfile(
    storeId: string,
    patch: StoreProfilePatch,
  ): Promise<Store> {
    return normalize(
      await call<RawStore>(http.patch(`${base()}/${storeId}/profile`, patch)),
    )
  },

  /**
   * Replace the store logo (multipart to the dedicated logo bucket). There
   * is no remove counterpart — a store must always have a logo.
   */
  async uploadLogo(
    storeId: string,
    file: Blob,
    filename: string,
    onProgress?: (fraction: number) => void,
  ): Promise<Store> {
    const form = new FormData()
    form.append('file', file, filename)
    return normalize(
      await call<RawStore>(
        http.put(`${base()}/${storeId}/logo`, form, {
          onUploadProgress: (e) => {
            if (onProgress && e.total) onProgress(e.loaded / e.total)
          },
        }),
      ),
    )
  },

  async updateTheme(
    storeId: string,
    patch: Partial<StoreTheme>,
  ): Promise<Store> {
    return normalize(
      await call<RawStore>(http.patch(`${base()}/${storeId}/theme`, patch)),
    )
  },

  /**
   * Set the storefront homepage section order + visibility. Sends the FULL
   * ordered list (reorder and toggle are the same write); the server requires
   * a complete permutation of the known sections.
   */
  async updateHomepage(
    storeId: string,
    sections: HomepageSection[],
  ): Promise<Store> {
    return normalize(
      await call<RawStore>(
        http.patch(`${base()}/${storeId}/homepage`, { sections }),
      ),
    )
  },

  // --- Storefront banners ------------------------------------------------
  // Every banner mutation answers with the store's FULL list, so the admin
  // screen re-renders from one authoritative array rather than merging a row
  // into local state and hoping order and link labels still agree.

  async listBanners(storeId: string): Promise<StoreBanner[]> {
    return call<StoreBanner[]>(http.get(`${base()}/${storeId}/banners`))
  },

  /**
   * Create from the image plus its metadata, in one multipart request — a
   * banner cannot exist without an image, so the two are never written
   * separately.
   */
  async createBanner(
    storeId: string,
    file: Blob,
    filename: string,
    input: StoreBannerInput = {},
    onProgress?: (fraction: number) => void,
  ): Promise<StoreBanner[]> {
    const form = new FormData()
    form.append('file', file, filename)
    if (input.title != null) form.append('title', input.title)
    if (input.linkType) form.append('linkType', input.linkType)
    if (input.linkValue != null) form.append('linkValue', input.linkValue)
    if (input.isActive !== undefined) {
      form.append('isActive', String(input.isActive))
    }
    return call<StoreBanner[]>(
      http.post(`${base()}/${storeId}/banners`, form, {
        onUploadProgress: (e) => {
          if (onProgress && e.total) onProgress(e.loaded / e.total)
        },
      }),
    )
  },

  async updateBanner(
    storeId: string,
    bannerId: string,
    patch: StoreBannerInput,
  ): Promise<StoreBanner[]> {
    return call<StoreBanner[]>(
      http.patch(`${base()}/${storeId}/banners/${bannerId}`, patch),
    )
  },

  /** Swap a banner's image, keeping its title, link and position. */
  async replaceBannerImage(
    storeId: string,
    bannerId: string,
    file: Blob,
    filename: string,
    onProgress?: (fraction: number) => void,
  ): Promise<StoreBanner[]> {
    const form = new FormData()
    form.append('file', file, filename)
    return call<StoreBanner[]>(
      http.put(`${base()}/${storeId}/banners/${bannerId}/image`, form, {
        onUploadProgress: (e) => {
          if (onProgress && e.total) onProgress(e.loaded / e.total)
        },
      }),
    )
  },

  async deleteBanner(storeId: string, bannerId: string): Promise<StoreBanner[]> {
    return call<StoreBanner[]>(
      http.delete(`${base()}/${storeId}/banners/${bannerId}`),
    )
  },

  /** The COMPLETE id list in the wanted order — a partial order is ambiguous. */
  async reorderBanners(
    storeId: string,
    bannerIds: string[],
  ): Promise<StoreBanner[]> {
    return call<StoreBanner[]>(
      http.patch(`${base()}/${storeId}/banners/order`, { bannerIds }),
    )
  },

  /**
   * Update the storefront footer. Sends any subset of the footer sections —
   * each present section replaces that section wholesale (the Footer page
   * saves one card at a time); absent sections are untouched.
   */
  async updateFooter(storeId: string, patch: StoreFooterPatch): Promise<Store> {
    return normalize(
      await call<RawStore>(http.patch(`${base()}/${storeId}/footer`, patch)),
    )
  },

  /** Update the payment acceptance switches (partial — absent keys kept). */
  async updatePayments(
    storeId: string,
    patch: Partial<StorePayments>,
  ): Promise<Store> {
    return normalize(
      await call<RawStore>(http.patch(`${base()}/${storeId}/payments`, patch)),
    )
  },

  /** Update which checkout fields the store collects (partial merge). */
  async updateCheckout(
    storeId: string,
    patch: Partial<StoreCheckoutFields>,
  ): Promise<Store> {
    return normalize(
      await call<RawStore>(http.patch(`${base()}/${storeId}/checkout`, patch)),
    )
  },

  /** Set the fulfilment mode (Delivery / Pickup / Both). */
  async updateShipping(storeId: string, mode: ShippingMode): Promise<Store> {
    return normalize(
      await call<RawStore>(http.patch(`${base()}/${storeId}/shipping`, { mode })),
    )
  },

  /**
   * Set the store's DEFAULT delivery-area rule (same PATCH as the mode —
   * the endpoint merges whichever keys are sent).
   */
  async updateDeliveryRule(
    storeId: string,
    deliveryRule: DeliveryRule,
  ): Promise<Store> {
    return normalize(
      await call<RawStore>(
        http.patch(`${base()}/${storeId}/shipping`, { deliveryRule }),
      ),
    )
  },

  /** Set the store's DEFAULT shipping rate (same merging PATCH). */
  async updateShippingRate(storeId: string, rate: ShippingRate): Promise<Store> {
    return normalize(
      await call<RawStore>(
        http.patch(`${base()}/${storeId}/shipping`, { rate }),
      ),
    )
  },

  /** Seller dashboard — order counters + latest orders for one store. */
  async getDashboard(storeRef: string): Promise<StoreDashboard> {
    return call<StoreDashboard>(http.get(`${base()}/${storeRef}/dashboard`))
  },

  /** Toggle the store's public page live/offline. */
  async setPublished(storeId: string, isPublished: boolean): Promise<Store> {
    return normalize(
      await call<RawStore>(
        http.patch(`${base()}/${storeId}/publish`, { isPublished }),
      ),
    )
  },
}

// ---------------------------------------------------------------------------
// Seller dashboard
// ---------------------------------------------------------------------------

/**
 * Order counters + latest orders for one store. `pending` are new orders;
 * `processing` (CONFIRMED + PACKED) / `shipped` / `completed` follow the
 * seller status lifecycle (progressed from the Orders section) and
 * `refunded` counts refunded payments.
 */
export interface StoreDashboard {
  stats: {
    today: number
    pending: number
    processing: number
    shipped: number
    completed: number
    cancelled: number
    refunded: number
    totalOrders: number
    /** Sum of non-cancelled order totals — decimal string. */
    revenue: string
  }
  recentOrders: SellerOrderSummary[]
}

// ---------------------------------------------------------------------------
// Payout bank accounts
// ---------------------------------------------------------------------------

/**
 * Verification lifecycle of a payout account. Saving runs a PaymentHub bank
 * check; VALID → VERIFIED, INVALID → FAILED, anything else stays PENDING. A
 * UnieMax admin can also decide by hand.
 */
export type BankVerificationStatus = 'PENDING' | 'VERIFIED' | 'FAILED'
export type BankVerificationMethod = 'THIRD_PARTY' | 'MANUAL'
/** The last bank check. UNAVAILABLE = the check could not run (never "invalid"). */
export type BankCheckStatus = 'VALID' | 'NEEDS_REVIEW' | 'INVALID' | 'RETRY_LATER' | 'UNAVAILABLE'

/** New details for a VERIFIED account, waiting for their check. */
export interface BankPendingChange {
  id: string
  accountHolderName: string
  accountNumberLast4: string
  ifsc: string
  bankName: string
  branch: string
  upiId: string | null
  phone: string | null
  checkStatus: BankCheckStatus | null
  checkRegisteredName: string | null
  checkedAt: string | null
  createdAt: string
}

/**
 * A seller payout account. Exactly one per store is `isPrimary` — that
 * account alone receives payouts from UnieMax when customers pay through
 * the platform. The full account number is never sent back — only the last 4.
 */
export interface StoreBankAccount {
  id: string
  accountHolderName: string
  accountNumberLast4: string
  ifsc: string
  bankName: string
  branch: string
  upiId: string | null
  phone: string | null
  isPrimary: boolean
  /** Becomes the main account once its own check is VALID. */
  promoteWhenVerified: boolean
  verificationStatus: BankVerificationStatus
  verificationMethod: BankVerificationMethod | null
  /** Why a check failed — written for the seller. */
  verificationNote: string | null
  verifiedAt: string | null
  checkStatus: BankCheckStatus | null
  /** The name the bank holds — only after a VALID check. */
  checkRegisteredName: string | null
  checkedAt: string | null
  pendingChange: BankPendingChange | null
  createdAt: string
  updatedAt: string
}

export interface BankAccountDetails {
  accountHolderName: string
  accountNumber: string
  ifsc: string
  bankName: string
  branch: string
  upiId: string | null
  phone: string | null
}

export interface BankAccountInput extends BankAccountDetails {
  /** Make this the payout account (the first account is primary automatically). */
  isPrimary?: boolean
  /** The code from `requestCode` — every change but the first account. */
  otp?: string
}

/** Why a check gave no answer (nothing is ever marked invalid for these). */
export interface BankCheckOutcome {
  status: BankCheckStatus | null
  error: {
    reason: 'LIMIT' | 'INPUT' | 'TIMEOUT' | 'UNAVAILABLE' | 'NAME'
    message: string
  } | null
  reused: boolean
}

export interface BankSaveResult {
  account: StoreBankAccount
  check: BankCheckOutcome | null
}

export interface BankCodeSent {
  channel: 'SMS' | 'EMAIL'
  /** Masked — "+91•••••3210" / "ra•••@gmail.com". */
  destination: string
  expiresInMinutes: number
  /** Dev only (SMS bypass). */
  devCode?: string
}

export interface BankHistoryEvent {
  id: string
  accountId: string
  action:
    | 'ACCOUNT_ADDED'
    | 'DETAILS_CHANGED'
    | 'CHANGE_REQUESTED'
    | 'CHANGE_APPLIED'
    | 'CHANGE_DISCARDED'
    | 'PRIMARY_CHANGED'
    | 'PRIMARY_QUEUED'
    | 'ACCOUNT_DELETED'
    | 'CHECK_RESULT'
    | 'MANUAL_VERIFIED'
    | 'MANUAL_FAILED'
    | 'MANUAL_RESET'
  actor: 'SELLER' | 'ADMIN' | 'SYSTEM'
  details: { holder: string; last4: string; ifsc: string; bankName: string; branch: string } | null
  checkStatus: BankCheckStatus | null
  createdAt: string
}

// ---- Seller finance (docs/seller-finance/) ------------------------------

/** The platform fee % on this store's product prices. Never shown to customers. */
export interface StorePlatformFee {
  percent: string
  effectiveFrom: string | null
  upcoming: { percent: string; effectiveFrom: string } | null
  /** Online payments only. PLATFORM = UnieMax pays it — the seller's discount. */
  gateway: { percent: string; bearer: 'SELLER' | 'PLATFORM' }
}

export interface SellerLedgerRow {
  id: string
  bucket: 'PAYABLE' | 'IN_PAYOUT' | 'OWED'
  type:
    | 'ORDER_SALE'
    | 'PLATFORM_FEE'
    | 'GATEWAY_FEE'
    | 'COD_PLATFORM_FEE'
    | 'DUES_SETTLED'
    | 'DUES_RESTORED'
    | 'PAYOUT_RESERVED'
    | 'PAYOUT_PAID'
    | 'PAYOUT_RELEASED'
    | 'PAYOUT_RETURNED'
    | 'ADJUSTMENT'
  amount: string
  balanceAfter: string
  orderId: string | null
  orderNumber: string | null
  description: string
  createdAt: string
}

export interface SellerEarnings {
  /** `advance` = paid to the seller before delivery, not cleared yet. */
  balance: { payable: string; inPayout: string; owed: string; advance: string; net: string }
  delivered: Record<'online' | 'cod', { orders: number; sales: string; platformFees: string; gatewayFees: string }>
  rates: { platform: { percent: string }; gateway: { percent: string; bearer: 'SELLER' | 'PLATFORM' } }
  ledger: { rows: SellerLedgerRow[]; meta: ListMeta }
  payouts: {
    id: string
    status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'REVERSED' | 'CANCELLED'
    amount: string
    duesDeducted: string
    paidAt: string | null
    paidAtTimeKnown: boolean
    utr: string | null
    /** Paid before the order was delivered. */
    isAdvance: boolean
    createdAt: string
    /** The payout policy (PYO-001) version it was paid under; null before PolicyHub. */
    policyVersion: { version: number; effectiveFrom: string } | null
    order: { id: string; orderNumber: string }
  }[]
}

/** Where one order's money stands (docs/seller-finance §Transactions). */
export type SettlementStatus =
  | 'AWAITING_DELIVERY'
  /** Some was paid before delivery. */
  | 'ADVANCE_PAID'
  | 'READY_TO_PAY'
  | 'ON_ITS_WAY'
  | 'PARTLY_SETTLED'
  | 'SETTLED'
  | 'CASH_TO_COLLECT'
  | 'CASH_COLLECTED'
  | 'REFUND_PENDING'
  | 'REFUNDED'
  | 'CANCELLED'

export interface SellerTransactionsQuery {
  page?: number
  pageSize?: number
  /** India day, "2026-11-19". */
  from?: string
  to?: string
  mode?: 'ONLINE' | 'COD'
  q?: string
}

export interface SellerTransaction {
  id: string
  orderNumber: string
  placedAt: string
  deliveredAt: string | null
  customerName: string | null
  orderStatus: string
  fulfilment: 'DELIVERY' | 'PICKUP'
  /** A supplier ships lines of this order — on COD their courier collects the cash. */
  shippedByOthers: boolean
  /** Money sent back to the customer (part or full). */
  refundedAmount: string
  /** COD · ONLINE (old rows may hold UPI / CARD / NETBANKING / RAZORPAY). */
  paymentMethod: string
  paymentStatus: string
  billAmount: string
  platformFee: string
  gatewayFee: string
  gatewayFeeBearer: 'SELLER' | 'PLATFORM'
  youGet: string
  settlement: {
    status: SettlementStatus
    paidOut: string
    onItsWay: string
    duesDeducted: string
    remaining: string
    lastPayoutFailed: boolean
    /** Paid before delivery (part of paidOut / onItsWay). On a cancelled /
     *  refunded order, what the seller pays back. */
    advance: string
    paidAt: string | null
    paidAtTimeKnown: boolean
    utr: string | null
  }
}

export interface SellerTransactions {
  summary: {
    billed: { orders: number; amount: string }
    online: { orders: number; amount: string }
    cod: { orders: number; amount: string }
    paidToYou: string
    onItsWay: string
  }
  rows: SellerTransaction[]
  meta: ListMeta
}

// --- Leads (Orders → Leads) -------------------------------------------------

/** PAYMENT_PENDING = checkout not paid · ACTIVE = in cart ≤ 24 h · ABANDONED = 1–30 days. */
export type LeadKind = 'PAYMENT_PENDING' | 'ACTIVE' | 'ABANDONED'

export interface LeadItem {
  name: string
  variantName: string | null
  quantity: number
  imageUrl: string | null
  /** Cart leads only — false when it can't be bought now. */
  available?: boolean
}

/** An online checkout that was never paid — the shopper gave the shop these details. */
export interface PaymentLead {
  kind: 'PAYMENT_PENDING'
  id: string
  orderNumber: string
  at: string
  state: 'PAYING' | 'FAILED' | 'EXPIRED'
  /** End of the payment window (the shopper can still pay until then); null once closed. */
  closesAt: string | null
  customerName: string | null
  customerPhone: string | null
  /** Call / WhatsApp offered — only in the first 7 days after the checkout. */
  canContact: boolean
  amount: string
  quantity: number
  items: LeadItem[]
}

/** A signed-in shopper's cart. Never the customer id. */
export interface CartLead {
  kind: 'ACTIVE' | 'ABANDONED'
  /** The cart's id (opaque). */
  id: string
  /** Who it is — "In cart now" only; null on "Left in cart". */
  customer: { name: string | null; phone: string | null; email: string | null } | null
  /** Last activity. */
  at: string
  addedAt: string
  /** Buyable items at today's price. */
  value: string
  quantity: number
  items: LeadItem[]
}

export interface StoreLeads {
  counts: Record<LeadKind, number>
  rows: (PaymentLead | CartLead)[]
  meta: ListMeta
  /** The dates the list covers after the server's caps (ISO); null for ACTIVE. */
  range: { from: string; to: string | null } | null
}

export const storeLeadsApi = {
  /** `range` (ISO dates) filters the chosen kind only; missing = its default window. */
  list(
    storeRef: string,
    kind: LeadKind,
    page = 1,
    range: { from?: string; to?: string } = {},
  ): Promise<StoreLeads> {
    return call<StoreLeads>(
      http.get(`${base()}/${storeRef}/leads`, { params: { kind, page, pageSize: 20, ...range } }),
    )
  },
}

/** Platform fee cache per store — the product form asks once per session. */
const platformFeeRequests = new Map<string, Promise<StorePlatformFee>>()

export const storeFinanceApi = {
  platformFee(storeRef: string): Promise<StorePlatformFee> {
    let request = platformFeeRequests.get(storeRef)
    if (!request) {
      request = call<StorePlatformFee>(http.get(`${base()}/${storeRef}/platform-fee`))
      request.catch(() => platformFeeRequests.delete(storeRef))
      platformFeeRequests.set(storeRef, request)
    }
    return request
  },
  earnings(storeRef: string, page = 1): Promise<SellerEarnings> {
    return call<SellerEarnings>(http.get(`${base()}/${storeRef}/earnings`, { params: { page } }))
  },
  transactions(storeRef: string, query: SellerTransactionsQuery): Promise<SellerTransactions> {
    return call<SellerTransactions>(http.get(`${base()}/${storeRef}/transactions`, { params: query }))
  },
  /** One order's row — the order page's Money card. */
  transaction(storeRef: string, orderId: string): Promise<SellerTransaction> {
    return call<SellerTransaction>(http.get(`${base()}/${storeRef}/transactions/${orderId}`))
  },
}

/**
 * Payout bank accounts of one store (`storeRef` = id or slug). Capped at 5.
 * Saving runs a bank check (up to ~50 s) and answers `{ account, check }`.
 * Every change but the first account needs a code from `requestCode`.
 */
export const storeBankApi = {
  async list(storeRef: string): Promise<StoreBankAccount[]> {
    return call<StoreBankAccount[]>(
      http.get(`${base()}/${storeRef}/bank-accounts`),
    )
  },

  async history(storeRef: string): Promise<BankHistoryEvent[]> {
    return call<BankHistoryEvent[]>(
      http.get(`${base()}/${storeRef}/bank-accounts/history`),
    )
  },

  /** Send the confirmation code (verified phone, else email). */
  async requestCode(storeRef: string): Promise<BankCodeSent> {
    return call<BankCodeSent>(http.post(`${base()}/${storeRef}/bank-accounts/otp`))
  },

  async create(storeRef: string, input: BankAccountInput): Promise<BankSaveResult> {
    return call<BankSaveResult>(
      http.post(`${base()}/${storeRef}/bank-accounts`, input),
    )
  },

  /** Left-out fields stay as they are — including the account number. */
  async update(
    storeRef: string,
    accountId: string,
    patch: Partial<BankAccountDetails> & { isPrimary?: true; otp: string },
  ): Promise<BankSaveResult> {
    return call<BankSaveResult>(
      http.patch(`${base()}/${storeRef}/bank-accounts/${accountId}`, patch),
    )
  },

  /** Promote an account to primary (the only way to demote the current one). */
  async setPrimary(storeRef: string, accountId: string, otp: string): Promise<BankSaveResult> {
    return this.update(storeRef, accountId, { isPrimary: true, otp })
  },

  /** Run the check again (after "bank didn't answer" / "unavailable"). */
  async recheck(storeRef: string, accountId: string): Promise<BankSaveResult> {
    return call<BankSaveResult>(
      http.post(`${base()}/${storeRef}/bank-accounts/${accountId}/check`),
    )
  },

  /** Withdraw new details that are waiting for their check. */
  async discardChange(storeRef: string, accountId: string): Promise<StoreBankAccount> {
    return call<StoreBankAccount>(
      http.delete(`${base()}/${storeRef}/bank-accounts/${accountId}/change`),
    )
  },

  async remove(storeRef: string, accountId: string): Promise<void> {
    await call(http.delete(`${base()}/${storeRef}/bank-accounts/${accountId}`))
  },
}

// ---------------------------------------------------------------------------
// Store catalog (categories + products inside one store)
// ---------------------------------------------------------------------------

/**
 * A node of the GLOBAL taxonomy a shelf or product is tagged with, resolved
 * to its full path by the server so the UI never has to fetch the tree to
 * render it.
 */
export interface TaxonomyRef {
  id: string
  name: string
  slug: string
  /** "Automotive > Motorcycle Parts". */
  pathLabel: string
  /** What the product form suggests for things filed here — one-tap presets, never mandatory. */
  optionTemplates: ProductOptionType[]
  specTemplates: string[]
}

export interface StoreCategory {
  id: string
  name: string
  /** URL identity, generated on create and stable across renames. */
  slug: string
  /** Parent shelf id — null for roots. The tree mirrors the platform taxonomy, any depth. */
  parentId: string | null
  /** Disabled categories (and everything inside) are hidden from the public storefront. */
  isActive: boolean
  /** Shows this root category in the storefront homepage's Featured row. */
  isFeatured: boolean
  /** Position among siblings on the storefront; ties fall back to age. */
  sortOrder: number
  /** Optional shelf artwork (a URL the seller pastes). */
  imageUrl: string | null
  /**
   * The platform category this shelf IS. Null only for shelves typed before
   * the taxonomy existed, which an admin converts.
   */
  categoryId: string | null
  /** The tagged node with its ancestors; null whenever categoryId is null. */
  taxonomy: TaxonomyRef | null
  productCount: number
  subcategoryCount: number
  createdAt: string
}

/**
 * Adding a shelf means CHOOSING a platform category, never naming one. The
 * shelf takes the chosen node's name and position, so picking a deep
 * category creates its ancestors too.
 */
export interface StoreCategoryCreateInput {
  categoryId: string
  /** null clears the artwork. */
  imageUrl?: string | null
  sortOrder?: number
}

/**
 * What a seller may change about an existing shelf: how it looks and whether
 * it shows. The name and the platform category are both fixed — the name is
 * the chosen category's, and re-pointing a legacy shelf is an admin action.
 */
export interface StoreCategoryInput {
  isActive?: boolean
  isFeatured?: boolean
  /** null clears the artwork. */
  imageUrl?: string | null
  sortOrder?: number
}

/**
 * Owner-controlled merchandising. Each flag maps to exactly ONE storefront
 * homepage section — a product shows in a section if and only if that flag is
 * set. `hideFromSearch` is separate: it hides the product from search while
 * leaving it browsable in its category.
 */
export interface StoreProductMerchandising {
  isFeatured: boolean
  isBestSeller: boolean
  isNewArrival: boolean
  hideFromSearch: boolean
}

/**
 * One dimension a product is sold along — "Size" → S / M / L. Values are free
 * text and only ever compared as strings: "500 ml", "42 inch" and "XL" are all
 * just values, deliberately without a unit system. Mirror of the server's
 * `ProductOptionType`.
 */
export interface ProductOptionType {
  name: string
  values: string[]
}

/** One value per option type, keyed by the type's name. */
export type OptionValues = Record<string, string>

/** A descriptive, non-purchasable attribute row ("Material: Memory foam"). */
export interface ProductSpec {
  label: string
  value: string
}

export interface StoreProductVariant {
  id: string
  /** DERIVED from `optionValues` — the values joined in option-type order ("M / Red"). */
  name: string
  /** Decimal on the wire. Every variant carries its own price. */
  price: string
  stockQuantity: number
  /** Disabled variants are hidden from the public storefront. */
  isActive: boolean
  /** What this combination IS: one value per product option type. */
  optionValues: OptionValues
  /** Stock-keeping code, unique within the store; null when unset. */
  sku: string | null
  /** Strike-through MRP (Decimal on the wire); null = no discount shown. */
  compareAtPrice: string | null
  /** The product photo that shows this variant; null = the cover. */
  mediaId: string | null
  /** Every photo this variant shows, in order ([0] = mediaId). */
  mediaIds: string[]
  createdAt: string
}

/**
 * One media item of a product — up to 20 images + 1 video. `url` is derived
 * server-side from storage configuration (the DB stores only object keys).
 * The image with the lowest displayOrder is the COVER image.
 */
export interface StoreProductMediaItem {
  id: string
  type: 'IMAGE' | 'VIDEO'
  url: string | null
  altText: string | null
  displayOrder: number
}

/**
 * The variant is the unit of sale, so a product has no price column of its
 * own — `price` / `priceMax` / `stockQuantity` are **derived** from its
 * variants. A product with no options still has exactly one variant behind
 * the scenes (the implicit "Default"), surfaced here as `defaultVariant`.
 */
export interface StoreProduct extends StoreProductMerchandising {
  id: string
  name: string
  /** URL identity, generated on create and stable across renames. */
  slug: string
  description: string | null
  /** Cheapest variant price ("from" price). Decimal serialized as a string. */
  price: string | null
  /** Dearest variant price — equal to `price` unless options differ. */
  priceMax: string | null
  /** Total stock across variants. */
  stockQuantity: number
  /** False when the product only carries its implicit Default variant. */
  hasVariants: boolean
  /** Never published yet — created step by step and not finished. */
  isDraft: boolean
  /** How finished it is, and what to do next. Photo and price are what publishing needs. */
  completeness: {
    percent: number
    missing: ('photo' | 'price' | 'description' | 'specifications')[]
  }
  /** The implicit variant of an option-less product (null once options exist). */
  defaultVariant: {
    id: string
    price: string
    stockQuantity: number
    sku: string | null
    compareAtPrice: string | null
  } | null
  /** Disabled products are hidden from the public storefront. */
  isActive: boolean
  category: { id: string; name: string; parentId: string | null }
  /** Where this product sits in the GLOBAL taxonomy, independent of its shelf. */
  globalCategoryId: string | null
  /** The taxonomy node with its ancestors; null when unclassified. */
  globalCategory: TaxonomyRef | null
  /**
   * The ordered dimensions whose cartesian product the variants are. Empty
   * for a simple product. A product that predates option types is presented
   * with one synthesised type ("Option") whose values are its old labels.
   */
  optionTypes: ProductOptionType[]
  /** Ordered spec rows; empty means the storefront falls back to the description. */
  specifications: ProductSpec[]
  /**
   * This product's own delivery-area rule, or `null` when it follows the
   * store default (`store.shipping.deliveryRule`).
   */
  deliveryRule: DeliveryRule | null
  /**
   * This product's own shipping charge, or `null` when it follows the store
   * rate (`store.shipping.rate`).
   */
  shippingOverride: ProductShippingOverride | null
  /** Cash on delivery allowed for orders containing this product. */
  codAvailable: boolean
  /** Real combinations only, in matrix order — the Default variant is never listed. */
  variants: StoreProductVariant[]
  /** Ordered media: images by displayOrder (first = cover), video last. */
  media: StoreProductMediaItem[]
  /**
   * The product families this one belongs to — the "Other products" option
   * mode ("Colour": Maroon / Blue / Tan, each its own product). Every member
   * sees the same list from its own wizard.
   */
  groups: StoreProductGroup[]
  createdAt: string
}

/** One product in a family, as the owner UI lists it. */
export interface StoreProductGroupMember {
  productId: string
  name: string
  slug: string
  imageUrl: string | null
  /** Cheapest price, or null while it has none. */
  price: string | null
  isDraft: boolean
  /** Its position on the axis — "Maroon". */
  value: string
  /** The seller's order — the order of the storefront's swatch row. */
  position: number
}

/**
 * A family of separate products that are the same item on ONE axis. Sizes
 * and other typed options stay variants inside each member; every member is
 * listed like any other product, and the group only makes them switchable
 * on each other's storefront page.
 */
export interface StoreProductGroup {
  id: string
  /** The axis — "Colour". */
  optionName: string
  /** THIS product's value on it. */
  value: string
  members: StoreProductGroupMember[]
}

/**
 * `PUT …/products/:id/groups` — the FULL set of families this product is in
 * (set semantics, like `…/options`): a family in the body is written
 * member-for-member, one missing is dissolved, `groups: []` leaves them all.
 */
export interface StoreProductGroupsInput {
  groups: {
    optionName: string
    members: { productId: string; value: string }[]
  }[]
}

/**
 * A product of the store as a candidate for one axis of a family, with why
 * it can or cannot be picked. Same-shelf products come first.
 */
export interface GroupCandidate {
  id: string
  name: string
  slug: string
  imageUrl: string | null
  price: string | null
  isDraft: boolean
  category: { id: string; name: string }
  sameShelf: boolean
  eligibility:
    | 'eligible'
    | 'in-this-group'
    | 'in-other-group'
    | 'has-typed-option'
    | 'too-many-options'
  /** Set for `in-other-group`: which family already has it, named by another member. */
  conflictGroup: { optionName: string; otherName: string | null } | null
}

/**
 * One combination in a create or options-replace payload. `name` is never
 * sent — the server derives it. `id` names an existing combination to update
 * in place (keeping its cart and order links); omit it for new ones.
 */
export interface StoreVariantInput {
  id?: string
  optionValues: OptionValues
  /** Required — a variant always sets its own price. */
  price: number
  stockQuantity: number
  /** Defaults to true. */
  isActive?: boolean
  /** Stock-keeping code; null clears it. Unique within the store. */
  sku?: string | null
  /** Strike-through MRP; must be above `price`. null clears it. */
  compareAtPrice?: number | null
  /** One of the product's own photos; null = the cover. */
  mediaId?: string | null
  /** Every photo it shows, in order (first = main). Wins over `mediaId`. */
  mediaIds?: string[]
}

/**
 * Creating a product makes a DRAFT: a name and a category are all it takes.
 * It exists (disabled) from that moment and the wizard fills in the rest
 * step by step. A simple product may bring its price along.
 */
export interface StoreProductCreateInput {
  name: string
  /** The shelf. Its platform category is what classifies the product. */
  categoryId: string
  description?: string
  price?: number
  stockQuantity?: number
  sku?: string | null
  compareAtPrice?: number | null
}

/**
 * `PUT …/products/:id/options` — the FULL target state. The server reconciles
 * the stored variants to it atomically. `optionTypes: []` + `variants: []`
 * turns the product back into a simple one.
 */
export interface StoreProductOptionsInput {
  optionTypes: ProductOptionType[]
  variants: StoreVariantInput[]
}

/**
 * Catalog endpoints of one store (`storeRef` = store id or slug). Products
 * require a category of the same store, so a category must be created
 * before the first product — the enforced setup sequence.
 */
export const storeCatalogApi = {
  async listCategories(storeRef: string): Promise<StoreCategory[]> {
    return call<StoreCategory[]>(http.get(`${base()}/${storeRef}/categories`))
  },

  async createCategory(
    storeRef: string,
    input: StoreCategoryCreateInput,
  ): Promise<StoreCategory> {
    return call<StoreCategory>(
      http.post(`${base()}/${storeRef}/categories`, input),
    )
  },

  /**
   * Partial shelf update — one PATCH serves the whole row (the active and
   * featured switches, artwork and sort order).
   */
  async updateCategory(
    storeRef: string,
    categoryId: string,
    patch: StoreCategoryInput,
  ): Promise<StoreCategory> {
    return call<StoreCategory>(
      http.patch(`${base()}/${storeRef}/categories/${categoryId}`, patch),
    )
  },

  async setCategoryActive(
    storeRef: string,
    categoryId: string,
    isActive: boolean,
  ): Promise<StoreCategory> {
    return call<StoreCategory>(
      http.patch(`${base()}/${storeRef}/categories/${categoryId}`, { isActive }),
    )
  },

  /** Feature a root category on the storefront homepage. */
  async setCategoryFeatured(
    storeRef: string,
    categoryId: string,
    isFeatured: boolean,
  ): Promise<StoreCategory> {
    return call<StoreCategory>(
      http.patch(`${base()}/${storeRef}/categories/${categoryId}`, {
        isFeatured,
      }),
    )
  },

  /** Rename a category (same PATCH endpoint as the active toggle). */
  async renameCategory(
    storeRef: string,
    categoryId: string,
    name: string,
  ): Promise<StoreCategory> {
    return call<StoreCategory>(
      http.patch(`${base()}/${storeRef}/categories/${categoryId}`, { name }),
    )
  },

  async deleteCategory(storeRef: string, categoryId: string): Promise<void> {
    await call(http.delete(`${base()}/${storeRef}/categories/${categoryId}`))
  },

  async listProducts(storeRef: string): Promise<StoreProduct[]> {
    return call<StoreProduct[]>(http.get(`${base()}/${storeRef}/products`))
  },

  async createProduct(
    storeRef: string,
    input: StoreProductCreateInput,
  ): Promise<StoreProduct> {
    return call<StoreProduct>(http.post(`${base()}/${storeRef}/products`, input))
  },

  /**
   * Partial product update — editable details (name, description, category),
   * the storefront visibility switch and/or any of the merchandising flags
   * (one endpoint serves the whole row). `description: null` clears it. The
   * slug never changes on rename (stable public URL).
   */
  async updateProduct(
    storeRef: string,
    productId: string,
    patch: Partial<StoreProductMerchandising> & {
      isActive?: boolean
      name?: string
      description?: string | null
      /** Move to another shelf; the classification follows it. */
      categoryId?: string
      /** Ordered spec rows; `null` or `[]` clears them. */
      specifications?: ProductSpec[] | null
      /** Delivery-area override; `null` drops it (follow the store default). */
      deliveryRule?: DeliveryRule | null
      /** Shipping-charge override; `null` drops it (follow the store rate). */
      shippingOverride?: ProductShippingOverride | null
      codAvailable?: boolean
    },
  ): Promise<StoreProduct> {
    return call<StoreProduct>(
      http.patch(`${base()}/${storeRef}/products/${productId}`, patch),
    )
  },

  async deleteProduct(storeRef: string, productId: string): Promise<void> {
    await call(http.delete(`${base()}/${storeRef}/products/${productId}`))
  },

  // Options & variants — every mutation returns the full parent product, so
  // callers can replace one product row in place. Variants are the cartesian
  // product of the option types and change only as a SET, through the PUT;
  // per-variant PATCH is for price / stock / on-off alone.

  /** Replace the option types and the whole variant matrix atomically. */
  async replaceProductOptions(
    storeRef: string,
    productId: string,
    input: StoreProductOptionsInput,
  ): Promise<StoreProduct> {
    return call<StoreProduct>(
      http.put(`${base()}/${storeRef}/products/${productId}/options`, input),
    )
  },

  // Product groups — the "Other products" option mode. Replaced as a set,
  // like options; the response is the product with its `groups`.

  /** Replace every family this product is in, atomically. */
  async replaceProductGroups(
    storeRef: string,
    productId: string,
    input: StoreProductGroupsInput,
  ): Promise<StoreProduct> {
    return call<StoreProduct>(
      http.put(`${base()}/${storeRef}/products/${productId}/groups`, input),
    )
  },

  /** The store's products as candidates for one axis of this product's family. */
  async listGroupCandidates(
    storeRef: string,
    productId: string,
    query: { optionName: string; q?: string },
  ): Promise<GroupCandidate[]> {
    const params = new URLSearchParams({ optionName: query.optionName })
    if (query.q) params.set('q', query.q)
    return call<GroupCandidate[]>(
      http.get(
        `${base()}/${storeRef}/products/${productId}/group-candidates?${params}`,
      ),
    )
  },

  /**
   * A new draft that starts as this product's twin — name, shelf,
   * description, specifications, delivery rule, shipping override and COD
   * copied once; photos, variants and options are not.
   */
  async copyProduct(
    storeRef: string,
    productId: string,
    input: { name?: string } = {},
  ): Promise<StoreProduct> {
    return call<StoreProduct>(
      http.post(`${base()}/${storeRef}/products/${productId}/copy`, input),
    )
  },

  async updateVariant(
    storeRef: string,
    productId: string,
    variantId: string,
    patch: {
      price?: number
      stockQuantity?: number
      isActive?: boolean
      sku?: string | null
      compareAtPrice?: number | null
      mediaId?: string | null
    },
  ): Promise<StoreProduct> {
    return call<StoreProduct>(
      http.patch(
        `${base()}/${storeRef}/products/${productId}/variants/${variantId}`,
        patch,
      ),
    )
  },

  // Media — up to 20 images + 1 video per product; first image = cover. Like
  // variants, every mutation returns the full parent product.

  /** Upload one image or video (the file's content type decides which). */
  async addProductMedia(
    storeRef: string,
    productId: string,
    file: Blob,
    filename: string,
    onProgress?: (fraction: number) => void,
  ): Promise<StoreProduct> {
    const form = new FormData()
    form.append('file', file, filename)
    return call<StoreProduct>(
      http.post(`${base()}/${storeRef}/products/${productId}/media`, form, {
        onUploadProgress: (e) => {
          if (onProgress && e.total) onProgress(e.loaded / e.total)
        },
      }),
    )
  },

  /** Swap a media item's file, keeping its position and alt text. */
  async replaceProductMediaFile(
    storeRef: string,
    productId: string,
    mediaId: string,
    file: Blob,
    filename: string,
    onProgress?: (fraction: number) => void,
  ): Promise<StoreProduct> {
    const form = new FormData()
    form.append('file', file, filename)
    return call<StoreProduct>(
      http.put(
        `${base()}/${storeRef}/products/${productId}/media/${mediaId}/file`,
        form,
        {
          onUploadProgress: (e) => {
            if (onProgress && e.total) onProgress(e.loaded / e.total)
          },
        },
      ),
    )
  },

  /** Set or clear (null) a media item's alt text. */
  async updateProductMediaAlt(
    storeRef: string,
    productId: string,
    mediaId: string,
    altText: string | null,
  ): Promise<StoreProduct> {
    return call<StoreProduct>(
      http.patch(
        `${base()}/${storeRef}/products/${productId}/media/${mediaId}`,
        { altText },
      ),
    )
  },

  /** Persist the full image order — the first id becomes the cover. */
  async reorderProductMedia(
    storeRef: string,
    productId: string,
    mediaIds: string[],
  ): Promise<StoreProduct> {
    return call<StoreProduct>(
      http.put(`${base()}/${storeRef}/products/${productId}/media/order`, {
        mediaIds,
      }),
    )
  },

  async deleteProductMedia(
    storeRef: string,
    productId: string,
    mediaId: string,
  ): Promise<StoreProduct> {
    return call<StoreProduct>(
      http.delete(
        `${base()}/${storeRef}/products/${productId}/media/${mediaId}`,
      ),
    )
  },
}

/**
 * Anonymous storefront lookups — no session required. Split by page so a
 * large catalog is never fetched in one go: `getBySlug` returns the shell
 * (branding + category tree) once, and products are queried per page.
 */
export const publicStoreApi = {
  /**
   * Store shell by slug; 404 for unknown or unpublished stores — except for
   * the signed-in owner, who receives their unpublished store as a draft
   * preview (`isPublished: false`).
   */
  async getBySlug(slug: string): Promise<PublicStore> {
    return normalizePublic(
      await call<RawPublicStore>(http.get(`${PUBLIC_STORES}/${slug}`)),
    )
  },

  async getHome(slug: string): Promise<PublicStoreHome> {
    return call<PublicStoreHome>(http.get(`${PUBLIC_STORES}/${slug}/home`))
  },

  /** Server-paginated product listing (category page + search results). */
  async listProducts(
    slug: string,
    query: PublicProductQuery = {},
  ): Promise<{ items: PublicProduct[]; meta: ListMeta }> {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value))
    }
    const qs = params.toString()
    return callList<PublicProduct>(
      http.get(`${PUBLIC_STORES}/${slug}/products${qs ? `?${qs}` : ''}`),
    )
  },

  async getCategory(
    slug: string,
    categorySlug: string,
  ): Promise<PublicCategoryDetail> {
    return call<PublicCategoryDetail>(
      http.get(`${PUBLIC_STORES}/${slug}/categories/${categorySlug}`),
    )
  },

  async getProduct(
    slug: string,
    productSlug: string,
  ): Promise<PublicProductDetail> {
    return call<PublicProductDetail>(
      http.get(`${PUBLIC_STORES}/${slug}/products/${productSlug}`),
    )
  },

  /**
   * Can these products be delivered to `pincode`? Evaluates each product's
   * effective delivery-area rule (own override, else the store default) —
   * the same check the order placement enforces. Products that are no
   * longer publicly visible are absent from `results`.
   */
  async checkDelivery(
    slug: string,
    pincode: string,
    productIds: string[],
  ): Promise<DeliveryCheck> {
    const params = new URLSearchParams({
      pincode,
      productIds: productIds.join(','),
    })
    return call<DeliveryCheck>(
      http.get(`${PUBLIC_STORES}/${slug}/delivery-check?${params.toString()}`),
    )
  },
}

export interface DeliveryCheck {
  pincode: string
  results: { productId: string; deliverable: boolean }[]
}

// ---------------------------------------------------------------------------
// Orders — placement + confirmation lookup (guest checkout, no auth)
// ---------------------------------------------------------------------------

export interface OrderItemInput {
  productId: string
  /** Chosen option id — null for simple products. */
  variantId: string | null
  quantity: number
}

/**
 * Order payload. Items carry references + quantities only — the server
 * re-prices everything from the live catalog and re-checks stock, so stale
 * cart snapshots can never buy at an old price.
 */
/** Billing details when they differ from the delivery address. */
export interface BillingAddressInput {
  name: string
  phone?: string | null
  address: string
  pincode: string
  state?: string | null
  country?: string | null
}

export interface OrderCreateInput {
  fulfilment: 'DELIVERY' | 'PICKUP'
  paymentMethod: 'ONLINE' | 'COD'
  /** Null / absent = billed to the delivery (or contact) details. */
  billingAddress?: BillingAddressInput | null
  customer: {
    name?: string | null
    phone?: string | null
    email?: string | null
    address?: string | null
    pincode?: string | null
    state?: string | null
    country?: string | null
  }
  items: OrderItemInput[]
  /** Answers to the store's own questions, keyed by question id. */
  customFields?: Record<string, string>
  /** Attribution token from an affiliate link, if the visitor arrived through one. */
  affiliateRef?: string | null
}

/**
 * The server's price summary for a cart — every rupee the checkout shows
 * comes from here, never from client arithmetic.
 *   total = subtotal − discount + shippingCharge + tax
 */
export interface OrderQuote {
  fulfilment: 'DELIVERY' | 'PICKUP'
  /** Decimal strings on the wire. */
  subtotal: string
  shippingCharge: string
  /** "Free delivery" / "Standard delivery" / "Store pickup". */
  shippingMethod: string
  shippingBasis: ShippingBasis
  tax: string
  discount: string
  total: string
  paymentMethods: {
    online: boolean
    cod: boolean
    /** Product names that rule COD out for this cart (empty when the store disables it). */
    codUnavailableFor: string[]
  }
  /**
   * Why COD or pickup is unavailable for this cart because of a package
   * (e.g. supplier items) — null when allowed. Always null until a package
   * is plugged in; checkout shows them from dropshipping Phase 4.
   */
  restrictions: { cod: string | null; pickup: string | null }
  /** Lines the server could price; vanished ones are simply absent. */
  lines: {
    productId: string
    variantId: string | null
    quantity: number
    unitPrice: string
    lineTotal: string
  }[]
}

/** Why a shipping charge is what it is (snapshotted on the order too). */
export type ShippingBasis =
  | { kind: 'PICKUP' }
  | { kind: 'STORE_FREE' }
  | { kind: 'STORE_FLAT'; amount: number; freeAbove: number | null }
  | { kind: 'FREE_ABOVE'; amount: number; freeAbove: number }
  | { kind: 'PRODUCT_FREE' }
  | { kind: 'PRODUCT_RATE'; amount: number; productName: string }

/** Billing snapshot on a placed order (null = same as delivery). */
/** One answer to a store's own checkout question, as it was asked. */
export interface OrderCustomAnswer {
  id: string
  label: string
  section: CustomFieldSection
  value: string
}

export interface OrderBillingAddress {
  name: string
  phone: string | null
  addressLine: string
  pincode: string
  state: string | null
  country: string | null
}

export interface PlacedOrderItem {
  id: string
  productName: string
  variantName: string | null
  /** The variant's SKU when the order was placed. */
  sku: string | null
  /** Null once the product has been deleted. */
  productId: string | null
  productSlug: string | null
  imageUrl: string | null
  /** Decimal strings on the wire. */
  unitPrice: string
  quantity: number
  lineTotal: string
  /** The parcel this line went out in — null until it ships. */
  shipmentId: string | null
  /** Set when another party ships this line (e.g. a supplier); null = the store. */
  fulfilledBy: string | null
}

/** One parcel of an order — courier, tracking, and what happened to it. */
export interface OrderShipment {
  id: string
  /** Code from the courier list; null for a courier the seller typed ("Other"). */
  carrierCode: string | null
  /** Courier name as the customer sees it ("Own delivery" for the store's own). */
  carrier: string
  /** Null for own delivery — and on anyone else's view of the order link. */
  trackingNumber: string | null
  /** A tracking link the seller pasted; null = none (copy the number instead). */
  trackingUrl: string | null
  /** The courier's own website — "Open {courier}" when there's no link. */
  courierSite: string | null
  /** "Shipped by …" — null = the store itself. */
  senderName: string | null
  source: 'SELLER' | 'PACKAGE'
  shippedAt: string
  /**
   * "YYYY-MM-DD" — when the customer can expect it, set by an admin. The
   * customer's views only receive it once the admin ticked "Show to customer".
   */
  expectedDeliveryAt: string | null
  /** Seller and admin views only: the admin's "Show to customer" tick. */
  expectedDeliveryVisible?: boolean
  deliveredAt: string | null
  /** The parcel came back undelivered (returned to sender). */
  returnedAt: string | null
  /** Seller and admin views only: on cancelling, its items went back in stock. */
  restocked?: boolean
  /** Seller and admin views only: the proof-of-delivery photo. */
  podUrl?: string | null
}

/** A courier in the "Mark as sent" picker (GET /public/couriers). */
export interface Courier {
  code: string
  /** Empty for "other" — the seller types the name. */
  name: string
  site: string | null
  /** False for own delivery: no tracking number to give. */
  tracking: boolean
}

/** Courier + tracking for sending a parcel or correcting its tracking. */
export interface ShipmentTrackingInput {
  carrierCode: string
  carrierName?: string | null
  trackingNumber?: string | null
  trackingUrl?: string | null
}

let couriersRequest: Promise<Courier[]> | null = null

export const courierApi = {
  /** The courier list — fetched once per session (it is static). */
  list(): Promise<Courier[]> {
    couriersRequest ??= call<Courier[]>(http.get('/api/v1/public/couriers')).catch(
      (err: unknown) => {
        couriersRequest = null
        throw err
      },
    )
    return couriersRequest
  },
}

/**
 * The order lifecycle. Sellers move orders forward; CANCELLED sits apart.
 * AWAITING_PAYMENT = an online order not paid yet — only its buyer sees it.
 */
export type OrderStatus =
  | 'AWAITING_PAYMENT'
  | 'PENDING'
  | 'CONFIRMED'
  | 'PACKED'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'CANCELLED'

/** The delivery address as one value — before / after a correction. */
export interface OrderAddressSnapshot {
  addressLine: string | null
  pincode: string | null
  state: string | null
  country: string | null
  /** The store's DELIVERY questions (Post Office, Tehsil…). */
  answers: { id: string; label: string; value: string }[]
}

/** The seller (or UnieMax support for them) corrected the delivery address. */
export interface OrderAddressChange {
  id: string
  changedBy: 'SELLER' | 'SUPPORT'
  changedAt: string
  before: OrderAddressSnapshot
  after: OrderAddressSnapshot
}

/** `PATCH /stores/:id/orders/:orderId/address` — the full address every time. */
export interface OrderAddressInput {
  address: string
  pincode: string
  state: string | null
  country: string | null
  /** DELIVERY question id → answer; blank removes it. */
  answers: Record<string, string>
}

export interface PlacedOrder {
  id: string
  orderNumber: string
  status: OrderStatus
  storeName: string
  storeSlug: string
  fulfilment: 'DELIVERY' | 'PICKUP'
  customerName: string | null
  customerPhone: string | null
  customerEmail: string | null
  addressLine: string | null
  pincode: string | null
  state: string | null
  country: string | null
  billingAddress: OrderBillingAddress | null
  /** Answers to the store's own checkout questions. */
  customFields: OrderCustomAnswer[]
  subtotal: string
  shippingCharge: string
  /** Null on orders placed before shipping rates existed. */
  shippingMethod: string | null
  shippingBasis: ShippingBasis | null
  tax: string
  discount: string
  /** Grand total. */
  total: string
  paymentMethod: 'ONLINE' | 'COD' | 'OFFLINE'
  paymentStatus: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED'
  /** "DEV-SIMULATED" on development-mode online payments. */
  paymentRef: string | null
  /** CHECKOUT, or BILL — a seller's bill the customer paid (features/bills). */
  source?: 'CHECKOUT' | 'BILL'
  /** The seller's bill this order paid (source BILL). */
  billId?: string | null
  /** OFFLINE (a seller's bill paid to the seller directly): CASH / UPI / BANK / OTHER. */
  offlineMode?: 'CASH' | 'UPI' | 'BANK' | 'OTHER' | null
  /** A seller's bill paid by someone other than its customer. */
  paidByName?: string | null
  paidByPhone?: string | null
  /** The refund of a cancelled paid order: on its way, sent, or needing
   *  UnieMax's help. Null when no money was owed back. */
  refund?: {
    status: 'PENDING' | 'SUCCEEDED' | 'FAILED'
    amount: string
    processedAt: string | null
  } | null
  placedAt: string
  /** Lifecycle stamps — null until the seller reaches that stage (a skipped
   *  stage, e.g. SHIPPED on a pickup order, stays null forever). */
  confirmedAt: string | null
  packedAt: string | null
  shippedAt: string | null
  deliveredAt: string | null
  cancelledAt: string | null
  /** Optional seller note captured on cancellation. */
  cancelReason: string | null
  /** The buyer cancelled it themselves (before the seller confirmed). */
  cancelledByCustomer: boolean
  items: PlacedOrderItem[]
  /** Parcels the order went out in, oldest first. */
  shipments: OrderShipment[]
  /** Corrections of the delivery address, oldest first — the seller's view
   *  only (always empty for the customer). */
  addressChanges?: OrderAddressChange[]
  /** Order lookup only: true when the viewer is not the customer who placed
   *  the order — contact + delivery fields then come back null. */
  redacted?: boolean
  /** Cashfree session for an ONLINE order awaiting payment — feed it to the
   *  web SDK's checkout(). Null/absent on COD, simulated and read paths. */
  payment?: PaymentSession | null
}

/** A live Cashfree payment session (drives @cashfreepayments/cashfree-js). */
export interface PaymentSession {
  paymentSessionId: string
  cfOrderId: string
  /** Which SDK environment to load. */
  mode: 'sandbox' | 'production'
}

/** "Pay now" answer — PAID means the money already landed (nothing to do). */
export type PaySessionResult =
  | { paymentStatus: 'PAID' }
  | { paymentStatus: 'PENDING'; payment: PaymentSession }

export const publicOrderApi = {
  /**
   * Price this cart the way placement will — subtotal, shipping, tax,
   * discount, total and the payment methods it may use. Read-only.
   */
  async quote(
    storeSlug: string,
    input: { fulfilment: 'DELIVERY' | 'PICKUP'; items: OrderItemInput[] },
  ): Promise<OrderQuote> {
    return call<OrderQuote>(
      http.post(`${PUBLIC_STORES}/${storeSlug}/orders/quote`, input),
    )
  },

  /**
   * Place the order (201). Server-side gates: published store only, method/
   * fulfilment must be seller-enabled, required checkout fields validated
   * per the store's config, stock re-checked. With the gateway configured,
   * ONLINE orders return `payment.paymentSessionId` for the Cashfree SDK;
   * without it dev simulates the payment and production answers 503.
   */
  /**
   * `idempotencyKey` — one per checkout attempt: a retried or double-fired
   * placement with the same key gets the order the first one created.
   */
  async place(
    slug: string,
    input: OrderCreateInput,
    idempotencyKey?: string,
  ): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.post(`${PUBLIC_STORES}/${slug}/orders`, input, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      }),
    )
  },

  /** Confirmation lookup by the order's unguessable id (guest-friendly). */
  async get(slug: string, orderId: string): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.get(`${PUBLIC_STORES}/${slug}/orders/${orderId}`),
    )
  },

  /**
   * Pay now / retry payment on an unpaid ONLINE order (signed-in owner
   * only). Reuses the active Cashfree session or registers a new attempt.
   */
  async paySession(slug: string, orderId: string): Promise<PaySessionResult> {
    return call<PaySessionResult>(
      http.post(`${PUBLIC_STORES}/${slug}/orders/${orderId}/pay`),
    )
  },

  /** The buyer cancels an order the seller hasn't confirmed yet (unpaid only). */
  async cancel(slug: string, orderId: string): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.post(`${PUBLIC_STORES}/${slug}/orders/${orderId}/cancel`, {}),
    )
  },
}

/** Launch the Cashfree hosted checkout — navigates away on success. */
export async function launchCashfreeCheckout(
  payment: PaymentSession,
): Promise<void> {
  const { load } = await import('@cashfreepayments/cashfree-js')
  const cashfree = await load({ mode: payment.mode })
  await cashfree.checkout({
    paymentSessionId: payment.paymentSessionId,
    redirectTarget: '_self',
  })
}

// ---------------------------------------------------------------------------
// Seller order management (/stores/:id/orders — owner-scoped)
// ---------------------------------------------------------------------------

/** Lean list row — the shape of the orders list and dashboard rows. */
export interface SellerOrderSummary {
  id: string
  orderNumber: string
  status: OrderStatus
  fulfilment: 'DELIVERY' | 'PICKUP'
  customerName: string | null
  paymentMethod: 'ONLINE' | 'COD' | 'OFFLINE'
  paymentStatus: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED'
  /** Decimal string. */
  total: string
  placedAt: string
  itemCount: number
  /** Another party (a supplier) ships some of the lines. Absent on the dashboard's recent orders. */
  hasPackageLines?: boolean
  /** BILL = made from a seller's bill (shows "From a bill"). */
  source?: 'CHECKOUT' | 'BILL'
}

export interface SellerOrderListQuery {
  status?: OrderStatus
  /** Matches order number or customer name/phone. */
  q?: string
  page?: number
  pageSize?: number
}

export const sellerOrderApi = {
  /** The store's orders, newest first (server-paginated + filtered). */
  async list(
    storeRef: string,
    query: SellerOrderListQuery = {},
  ): Promise<{ items: SellerOrderSummary[]; meta: ListMeta }> {
    return callList<SellerOrderSummary>(
      http.get(`${base()}/${storeRef}/orders`, { params: query }),
    )
  },

  /** One order, full shape (items, customer, payment, lifecycle stamps). */
  async get(storeRef: string, orderId: string): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.get(`${base()}/${storeRef}/orders/${orderId}`),
    )
  },

  /**
   * Move the order forward (confirm → pack → ship → deliver; jumps ahead are
   * allowed, never backwards). Delivering a COD order also marks it paid.
   */
  async updateStatus(
    storeRef: string,
    orderId: string,
    status: 'CONFIRMED' | 'PACKED' | 'SHIPPED' | 'DELIVERED',
  ): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.patch(`${base()}/${storeRef}/orders/${orderId}/status`, { status }),
    )
  },

  /**
   * Cancel the order — before it ships, or once its parcel came back. Items
   * that never shipped go back in stock; items that came back only when
   * `restockReturned` says so (required for such an order). A paid payment
   * flips to refunded.
   */
  async cancel(
    storeRef: string,
    orderId: string,
    reason: string | null,
    restockReturned?: boolean,
  ): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.post(`${base()}/${storeRef}/orders/${orderId}/cancel`, {
        reason,
        ...(restockReturned === undefined ? {} : { restockReturned }),
      }),
    )
  },

  /**
   * Send the order: one parcel with everything not already on its way (also
   * "add tracking" to an order sent before parcels existed, and "send again"
   * after a parcel came back). The customer is told, with the tracking.
   */
  async ship(
    storeRef: string,
    orderId: string,
    input: ShipmentTrackingInput,
  ): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.post(`${base()}/${storeRef}/orders/${orderId}/shipments`, input),
    )
  },

  /**
   * Correct the delivery address (until the order is delivered). The old
   * address is kept in `addressChanges`; the customer is told.
   */
  async updateAddress(
    storeRef: string,
    orderId: string,
    input: OrderAddressInput,
  ): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.patch(`${base()}/${storeRef}/orders/${orderId}/address`, input),
    )
  },

  /** Correct a parcel's courier, number or link while it is on its way. */
  async updateTracking(
    storeRef: string,
    orderId: string,
    shipmentId: string,
    input: ShipmentTrackingInput,
  ): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.patch(`${base()}/${storeRef}/orders/${orderId}/shipments/${shipmentId}`, input),
    )
  },

  /** Delivered — with an optional proof-of-delivery photo (already WebP). */
  async markDelivered(
    storeRef: string,
    orderId: string,
    shipmentId: string,
    photo: { blob: Blob; filename: string } | null,
    onProgress?: (fraction: number) => void,
  ): Promise<PlacedOrder> {
    const url = `${base()}/${storeRef}/orders/${orderId}/shipments/${shipmentId}/delivered`
    if (!photo) return call<PlacedOrder>(http.post(url, {}))
    const form = new FormData()
    form.append('file', photo.blob, photo.filename)
    return call<PlacedOrder>(
      http.post(url, form, {
        onUploadProgress: (e) => {
          if (onProgress && e.total) onProgress(e.loaded / e.total)
        },
      }),
    )
  },

  /** The parcel came back undelivered — then send it again, or cancel. */
  async markReturned(
    storeRef: string,
    orderId: string,
    shipmentId: string,
  ): Promise<PlacedOrder> {
    return call<PlacedOrder>(
      http.post(`${base()}/${storeRef}/orders/${orderId}/shipments/${shipmentId}/returned`, {}),
    )
  },
}

// --- Storefront URL builders (one place that knows the route shape) --------

/**
 * The combined cart. `from` is the slug of the store the visitor opens the
 * cart FROM — carried as `?from=` so /cart can continue that store's theme.
 * The context lives in the URL (not storage) on purpose: history back/
 * forward, refresh and multiple tabs all restore the right theme for free.
 * Omit it from marketplace surfaces — the cart then renders neutral.
 */
export const cartUrl = (from?: string | null) =>
  from ? `/cart?from=${encodeURIComponent(from)}` : '/cart'

export const storeHomeUrl = (storeSlug: string) => `/store/${storeSlug}`
/** Help & Support WITH THIS SHOP — answered by the seller, not by UnieMax. */
export const storeSupportUrl = (storeSlug: string) =>
  `/store/${storeSlug}/support`
export const storeCategoryUrl = (storeSlug: string, categorySlug: string) =>
  `/store/${storeSlug}/category/${categorySlug}`
export const storeProductUrl = (storeSlug: string, productSlug: string) =>
  `/store/${storeSlug}/product/${productSlug}`
/**
 * Browse-all page; doubles as the search results page when `q` is given and
 * as a section listing (the homepage "View all" target) when `section` is.
 */
export const storeShopUrl = (
  storeSlug: string,
  opts: { q?: string; section?: PublicSection } = {},
) => {
  const params = new URLSearchParams()
  if (opts.q) params.set('q', opts.q)
  if (opts.section) params.set('section', opts.section)
  const qs = params.toString()
  return `/store/${storeSlug}/shop${qs ? `?${qs}` : ''}`
}
