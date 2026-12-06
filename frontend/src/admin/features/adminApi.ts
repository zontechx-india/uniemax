import { call, callEnvelope, callList, http } from '../../shared/auth/http'
import type { ListMeta } from '../../shared/auth/http'
import type { Admin } from '../../shared/auth/authApi'
import type { MarketHomeSection } from '../../storefront/features/discovery/marketHomeSections'
import type { BrowsableCategory } from '../../storefront/features/discovery/discoveryApi'

/**
 * Typed client for `/api/v1/admin/**` — the ONE place the console knows the
 * shape of the admin API. Pages call these functions; nothing else in the
 * admin app touches `http` directly.
 *
 * **Money arrives as a decimal string** ("14250.00"), never a number: the
 * backend serialises Prisma `Decimal` that way so no amount is ever rounded
 * by a float. Format it with `formatMoney()` (ui/format.ts) — don't do
 * arithmetic on it in the browser.
 */

const BASE = '/api/v1/admin'

// ---- Shared row shapes ----------------------------------------------------

export type OrderStatus =
  | 'AWAITING_PAYMENT'
  | 'PENDING'
  | 'CONFIRMED'
  | 'PACKED'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'CANCELLED'
export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED'
export type PaymentMethod = 'ONLINE' | 'COD' | 'OFFLINE'
export type BankVerificationStatus = 'PENDING' | 'VERIFIED' | 'FAILED'

/** One refund of an online payment. FAILED = a person must refund it by hand. */
export interface OrderRefund {
  id: string
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED'
  amount: string
  reason: string | null
  failureReason: string | null
  hubRefundId: string | null
  attempts: number
  createdAt: string
  processedAt: string | null
}

export interface OrderRow {
  id: string
  orderNumber: string
  status: OrderStatus
  storeId: string | null
  storeName: string
  storeSlug: string
  customerName: string | null
  customerPhone: string | null
  fulfilment: 'DELIVERY' | 'PICKUP'
  paymentMethod: PaymentMethod
  paymentStatus: PaymentStatus
  paymentRef: string | null
  total: string
  placedAt: string
  itemCount: number
  /** CHECKOUT, or BILL — paid from a seller's bill. */
  source?: 'CHECKOUT' | 'BILL'
  /** The seller's bill this order paid (source BILL). */
  billId?: string | null
}

/** A seller's bill as the console reads it (read-only; GET /admin/bills). */
export interface AdminBill {
  id: string
  number: string
  link: string
  state: 'OPEN' | 'PAID' | 'CANCELLED' | 'EXPIRED'
  stage: 'NEW' | 'SHARED' | 'OPENED'
  store: { id: string; name: string; slug: string }
  customerName: string | null
  customerPhone: string
  fulfilment: 'DELIVERY' | 'PICKUP'
  items: {
    productId: string
    variantId: string | null
    productName: string
    variantName: string | null
    sku: string | null
    imageUrl: string | null
    unitPrice: string
    quantity: number
    lineTotal: string
  }[]
  itemCount: number
  subtotal: string
  shippingCharge: string
  discountType: 'AMOUNT' | 'PERCENT' | null
  discountValue: string | null
  discount: string
  total: string
  note: string | null
  expiresAt: string
  sharedAt: string | null
  shares: { at: string; via: 'WHATSAPP' | 'COPY' | 'SHARE' }[]
  openedAt: string | null
  paidAt: string | null
  cancelledAt: string | null
  createdAt: string
  order: { id: string; orderNumber: string; status: OrderStatus; paymentRef: string | null } | null
}

export type OrderMessageKey =
  | 'SELLER_NEW_ORDER'
  | 'CUSTOMER_PLACED'
  | 'CONFIRMED'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'CANCELLED'
export type OrderMessageChannel = 'whatsapp' | 'email'

/** `GET /orders/:id/messages` — what can be sent again, and to whom. */
export interface OrderMessages {
  whatsappEnabled: boolean
  /** False = emails are printed to the server console, not delivered. */
  emailDelivered: boolean
  messages: {
    key: OrderMessageKey
    label: string
    audience: 'seller' | 'customer'
    /** The order has reached this message's stage — only then can it be sent. */
    reached: boolean
    email: { to: string | null }
    /** Null = the message has no WhatsApp template. */
    whatsapp: { to: string | null; templateName: string | null } | null
  }[]
}

/** `GET /orders/:id/messages/preview` — exactly what a send would deliver. */
export interface OrderMessagePreview {
  message: OrderMessageKey
  channel: OrderMessageChannel
  label: string
  whatsapp?: {
    to: string | null
    templateName: string
    language: string
    /** The {{1}}, {{2}}… values, in order. */
    bodyParams: string[]
    header: string | null
    /** The approved text with the values filled in; null = Meta's list unreachable. */
    body: string | null
    footer: string | null
    buttons: string[]
  }
  email?: { to: string; subject: string; text: string; html: string; delivered: boolean }
}

export interface OrderMessageSent {
  orderNumber: string
  message: OrderMessageKey
  channel: OrderMessageChannel
  to: string
  templateName?: string
  wamid?: string | null
  delivered?: boolean
}

export interface OrderDetail extends OrderRow {
  customerEmail: string | null
  addressLine: string | null
  pincode: string | null
  state: string | null
  country: string | null
  subtotal: string
  shippingCharge: string
  /** "Free delivery" / "Standard delivery" / "Store pickup"; null on legacy orders. */
  shippingMethod: string | null
  tax: string
  discount: string
  /** Billing snapshot when it differed from delivery; null = same. */
  billingAddress: {
    name: string
    phone: string | null
    addressLine: string
    pincode: string
    state: string | null
    country: string | null
  } | null
  /** Answers to the store's own checkout questions. */
  customFields: { id: string; label: string; section: 'CONTACT' | 'DELIVERY'; value: string }[]
  cfOrderId: string | null
  paymentIntentId: string | null
  /** A seller's bill: how the seller was paid (OFFLINE), who paid (someone else). */
  offlineMode: 'CASH' | 'UPI' | 'BANK' | 'OTHER' | null
  paidByName: string | null
  paidByPhone: string | null
  /** Refunds to the customer through PaymentHub, newest first. */
  refunds?: OrderRefund[]
  confirmedAt: string | null
  packedAt: string | null
  shippedAt: string | null
  deliveredAt: string | null
  cancelledAt: string | null
  cancelReason: string | null
  /** The buyer cancelled it themselves (before the seller confirmed). */
  cancelledByCustomer: boolean
  customer: { id: string; name: string | null; email: string | null; phone: string | null } | null
  store: { id: string; name: string; slug: string } | null
  items: {
    id: string
    productId: string | null
    productName: string
    variantName: string | null
    sku: string | null
    imageUrl: string | null
    unitPrice: string
    quantity: number
    lineTotal: string
    /** The parcel this line went out in — null until it ships. */
    shipmentId: string | null
  }[]
  /** Parcels the order went out in, oldest first — staff see them as the seller does. */
  shipments: OrderParcel[]
}

/** One parcel of an order: courier, tracking and what happened to it. */
export interface OrderParcel {
  id: string
  carrierCode: string | null
  carrier: string
  trackingNumber: string | null
  trackingUrl: string | null
  courierSite: string | null
  /** "Shipped by …" — null = the store itself. */
  senderName: string | null
  source: 'SELLER' | 'PACKAGE'
  shippedAt: string
  /** "YYYY-MM-DD", set by an admin; null = none. */
  expectedDeliveryAt: string | null
  /** The admin's "Show to customer" tick. */
  expectedDeliveryVisible: boolean
  deliveredAt: string | null
  returnedAt: string | null
  restocked: boolean
  /** Proof-of-delivery photo — staff and the seller only. */
  podUrl: string | null
}

/**
 * How far a seller has got with setting their store up — the console's
 * mirror of the backend's `summariseReadiness()`.
 *
 * The platform evaluates this from ONE requirement registry
 * (`storeReadiness.ts`), which is also what the publish and payment
 * endpoints enforce and what the seller sees on their own pages. So an admin
 * chasing a seller is never quoting a different rulebook.
 */
export interface SetupSummary {
  complete: boolean
  metCount: number
  totalCount: number
  /** Unfinished steps in registry order. Empty when `complete`. */
  pending: SetupStep[]
}

export interface SetupStep {
  key: string
  /** "Business & contact", "Address", "Tax details"… */
  title: string
  /** Section path under `/mystores/{slug}` — `business`, `products`, … */
  href: string
  metCount: number
  totalCount: number
}

/** One requirement, from the detail endpoint's full evaluation. */
export interface SetupRequirement {
  key: string
  label: string
  step: string
  gates: ('PUBLISH' | 'PAYOUT_SETUP' | 'ONLINE_PAYMENT' | 'PICKUP')[]
  met: boolean
}

export interface StoreRow {
  id: string
  name: string
  slug: string
  logoUrl: string | null
  isPublished: boolean
  publishedAt: string | null
  suspendedAt: string | null
  suspendedReason: string | null
  /** Set when an admin has checked the store's GSTIN by hand. */
  verifiedAt: string | null
  createdAt: string
  owner: { id: string; name: string | null; email: string | null; phone: string | null }
  counts: { products: number; categories: number; orders: number }
  revenue: string
  setup: SetupSummary
}

/**
 * A store appearance template — a curated palette a seller can apply to their
 * storefront in one click. Colors ONLY: the same five keys as a store's own
 * theme, and nothing else about a store.
 */
export interface ThemeTemplateColors {
  backgroundColor: string
  primaryColor: string
  /** Links, prices & highlights. `null` = Auto (follows primary). */
  secondaryColor: string | null
  /** Cards & panels. `null` = Auto (derived from the background). */
  surfaceColor: string | null
  /** Text on CTA buttons. `null` = Auto (from the primary's luminance). */
  buttonTextColor: string | null
}

export interface ThemeTemplate {
  id: string
  name: string
  description: string | null
  theme: ThemeTemplateColors
  isActive: boolean
  displayOrder: number
  createdAt: string
  updatedAt: string
}

export interface ThemeTemplateInput {
  name: string
  description: string | null
  theme: ThemeTemplateColors
  isActive: boolean
  displayOrder: number
}

export interface BankAccount {
  id: string
  accountHolderName: string
  /** Full number — the console settles payouts to it. */
  accountNumber: string
  accountNumberLast4: string
  ifsc: string
  bankName: string
  branch: string
  upiId: string | null
  isPrimary: boolean
  /** Set = the seller removed it; kept only because payouts name it. */
  archivedAt: string | null
  verificationStatus: BankVerificationStatus
  verificationMethod: 'THIRD_PARTY' | 'MANUAL' | null
  /** The verification provider's check id, when a third party verified it. */
  verificationRef: string | null
  verificationNote: string | null
  verifiedAt: string | null
  /** Name (or email) of the admin who set the verification status. */
  verifiedBy: string | null
  updatedAt: string
  /** PaymentHub's last answer — admin-only; reasonCode can say fraud. */
  checkStatus: BankCheckStatus | null
  checkReasonCode: string | null
  /** The name the bank holds — filled only on VALID. */
  checkRegisteredName: string | null
  checkNameMatch: string | null
  checkedAt: string | null
  phone: string | null
  /** Becomes the main account once verified. */
  promoteWhenVerified: boolean
  /** New details waiting for their check — payouts stay on the above. */
  pendingChange: {
    id: string
    accountHolderName: string
    accountNumber: string
    accountNumberLast4: string
    ifsc: string
    bankName: string
    branch: string
    checkStatus: BankCheckStatus | null
    checkReasonCode: string | null
    checkRegisteredName: string | null
    checkNameMatch: string | null
    checkedAt: string | null
    createdAt: string
  } | null
  createdAt: string
}

/** UNAVAILABLE = the check could not run (hub/verifier) — never a verdict. */
export type BankCheckStatus = 'VALID' | 'NEEDS_REVIEW' | 'INVALID' | 'RETRY_LATER' | 'UNAVAILABLE'

/** One line of a store's payout-account history (masked; `note` is admin-only). */
export interface BankHistoryEvent {
  id: string
  accountId: string
  action: string
  actor: 'SELLER' | 'ADMIN' | 'SYSTEM'
  actorId: string | null
  details: { holder: string; last4: string; ifsc: string; bankName: string; branch: string } | null
  checkStatus: BankCheckStatus | null
  note: string | null
  createdAt: string
}

export interface StoreDetail extends StoreRow {
  /**
   * The full evaluation, not just the summary — the detail page names the
   * individual missing requirements ("Contact email", "PAN"), which is what
   * an admin has to put in the message they send the seller.
   */
  readiness: {
    steps: (SetupStep & {
      blurb: string
      complete: boolean
      requirements: SetupRequirement[]
    })[]
    complete: boolean
    metCount: number
    totalCount: number
  }
  /** The details an admin checks on the GST portal, plus the decision. */
  verification: {
    verifiedAt: string | null
    /** The GSTIN that was checked when the store was verified. */
    verifiedGstin: string | null
    /** Name (or email) of the admin who verified it. */
    verifiedBy: string | null
    businessName: string | null
    sellerName: string | null
    gstin: string | null
    gstExempt: boolean
    pan: string | null
    address: {
      line1: string
      line2: string | null
      city: string
      state: string
      pincode: string
      country: string
    } | null
  }
  settings: {
    payments: { acceptOnlinePayment: boolean; acceptCod: boolean }
    shipping: {
      mode: 'DELIVERY' | 'PICKUP' | 'BOTH'
      rate: { type: 'FREE' | 'FLAT'; amount: number; freeAbove: number | null }
    }
    checkout: Record<string, boolean>
  }
  bankAccounts: BankAccount[]
  /** Newest first, last 30. */
  bankHistory: BankHistoryEvent[]
  orderStatus: Partial<Record<OrderStatus, number>>
  recentOrders: Pick<
    OrderRow,
    'id' | 'orderNumber' | 'status' | 'customerName' | 'paymentMethod' | 'paymentStatus' | 'total' | 'placedAt'
  >[]
}

export interface CustomerRow {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  avatarUrl: string | null
  emailVerifiedAt: string | null
  phoneVerifiedAt: string | null
  blockedAt: string | null
  blockedReason: string | null
  createdAt: string
  counts: { stores: number; orders: number; addresses: number }
  isSeller: boolean
}

export interface CustomerDetail extends CustomerRow {
  altPhone: string | null
  stores: {
    id: string
    name: string
    slug: string
    logoUrl: string | null
    isPublished: boolean
    suspendedAt: string | null
    createdAt: string
  }[]
  spend: { orders: number; total: string }
  recentOrders: Pick<
    OrderRow,
    'id' | 'orderNumber' | 'status' | 'storeName' | 'storeSlug' | 'paymentMethod' | 'paymentStatus' | 'total' | 'placedAt'
  >[]
  revokedSessions?: number
}

/**
 * One seller's shelf, seen from the console. `state` says how far it is from
 * being a platform category: typed and never linked, linked by the earlier
 * bulk migration but still wearing its typed name, or fully converted.
 */
export type ShelfState = 'unmapped' | 'tagged' | 'converted'

export interface ShelfConversionPlan {
  action: 'rename' | 'merge'
  /** Why it must not run, in the admin's words; null when it can. */
  blocked: string | null
  from: { name: string; shelfPath: string; productCount: number; subcategoryCount: number }
  to: { name: string; pathLabel: string }
  parent: { name: string; created: boolean } | null
  mergeInto: { id: string; name: string } | null
  productsMoved: number
  nameChanges: boolean
}

/**
 * How much of the live catalog the global category pages (`/c/{slug}`) can
 * show. Every count is over products a category page could list.
 */
export interface CatalogCoverage {
  discoverableProducts: number
  onCategoryPages: number
  /** On an unconverted shelf — no platform category. */
  unclassifiedProducts: number
  /** Tagged with a category that is currently disabled. */
  inDisabledCategories: number
  shelvesToConvert: number
  /** Where the unclassified products are, most first (top 10). */
  stores: { id: string; name: string; slug: string; unclassifiedProducts: number }[]
}

export interface ShelfRow {
  id: string
  name: string
  slug: string
  isActive: boolean
  /** "KTM › Duke 200" — how the shelf reads inside the seller's own shop. */
  shelfPath: string
  isSubcategory: boolean
  store: { id: string; name: string; slug: string }
  productCount: number
  subcategoryCount: number
  categoryId: string | null
  category: { id: string; name: string; pathLabel: string } | null
  state: ShelfState
  converted: boolean
}

export interface ProductRow {
  id: string
  name: string
  slug: string
  isActive: boolean
  priceMin: string | null
  priceMax: string | null
  stockTotal: number
  isFeatured: boolean
  isBestSeller: boolean
  isNewArrival: boolean
  createdAt: string
  store: { id: string; name: string; slug: string; isPublished: boolean }
  category: { id: string; name: string }
  imageUrl: string | null
  variantCount: number
}

/** Seller-defined purchasable dimension: `{ name: "Size", values: ["S", "M"] }`. */
export interface ProductOptionType {
  name: string
  values: string[]
}

/** Descriptive spec-table row: `{ label: "Material", value: "Memory foam" }`. */
export interface ProductSpecification {
  label: string
  value: string
}

/** Per-product delivery-area override. `null` on the product = follows the store default. */
export interface ProductDeliveryRule {
  type: 'ALL' | 'INCLUDE' | 'EXCLUDE'
  pincodes: string[]
}

export interface ProductDetail extends ProductRow {
  description: string | null
  hideFromSearch: boolean
  updatedAt: string
  optionTypes: ProductOptionType[]
  specifications: ProductSpecification[]
  deliveryRule: ProductDeliveryRule | null
  /** Per-product shipping charge. `null` = follows the store rate. */
  shippingOverride: { type: 'FREE' | 'FLAT'; amount: number } | null
  /** Whether cash on delivery may be chosen for orders containing this product. */
  codAvailable: boolean
  variants: {
    id: string
    name: string
    price: string
    stockQuantity: number
    isActive: boolean
    isDefault: boolean
    /** `{ [optionTypeName]: value }`; null on the implicit default variant. */
    optionValues: Record<string, string> | null
  }[]
  media: { id: string; type: 'IMAGE' | 'VIDEO'; url: string | null; altText: string | null }[]
}

export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED'
export type TicketPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'
export type TicketCategory =
  | 'ORDERS'
  | 'PAYMENTS'
  | 'PAYOUTS'
  | 'PRODUCTS'
  | 'STORE_SETUP'
  | 'STORE_REPORT'
  | 'ACCOUNT'
  | 'TECHNICAL'
  | 'OTHER'

/**
 * Which side of the platform a ticket came from. Derived server-side from
 * whether the ticket names a store, so it can never disagree with the row:
 * `STORE` = a seller writing from their shop's Help & Support, `ACCOUNT` = a
 * shopper writing from the account menu.
 */
export type TicketScope = 'STORE' | 'ACCOUNT'

export interface TicketMessage {
  id: string
  authorType: 'ADMIN' | 'CUSTOMER'
  authorId: string
  authorName: string | null
  body: string
  createdAt: string
}

export interface TicketRow {
  id: string
  ticketNumber: string
  subject: string
  category: TicketCategory
  status: TicketStatus
  priority: TicketPriority
  storeId: string | null
  storeName: string | null
  storeSlug: string | null
  contactEmail: string | null
  contactPhone: string | null
  lastMessageAt: string
  resolvedAt: string | null
  closedAt: string | null
  createdAt: string
  messageCount: number
  customer: { id: string; name: string | null; email: string | null; phone: string | null }
}

export interface TicketDetail extends TicketRow {
  messages: TicketMessage[]
}

/**
 * The support list's meta carries `openCount` — every OPEN/IN_PROGRESS ticket
 * platform-wide, regardless of the current filter — so the queue tab can show
 * the backlog without a second request.
 */
export interface TicketListMeta extends ListMeta {
  openCount: number
}

export interface AuditRow {
  id: string
  adminId: string
  adminEmail: string
  action: string
  entityType: string
  entityId: string
  meta: Record<string, unknown> | null
  ip: string | null
  userAgent: string | null
  createdAt: string
}

export interface Dashboard {
  range: { days: number; since: string }
  totals: {
    stores: number
    publishedStores: number
    draftStores: number
    customers: number
    sellers: number
    blockedCustomers: number
    products: number
    orders: number
    revenue: string
  }
  today: { orders: number; revenue: string }
  orderStatus: Record<
    'pending' | 'confirmed' | 'packed' | 'shipped' | 'delivered' | 'cancelled',
    number
  >
  payments: {
    paid: number
    pending: number
    failed: number
    refunded: number
    collected: string
    codRevenue: string
    onlineRevenue: string
  }
  series: { date: string; orders: number; revenue: string }[]
  topStores: {
    id: string
    name: string
    slug: string
    logoUrl: string | null
    orders: number
    revenue: string
  }[]
  topProducts: {
    id: string
    name: string
    storeName: string
    storeSlug: string
    unitsSold: number
    revenue: string
  }[]
  recentOrders: Pick<
    OrderRow,
    'id' | 'orderNumber' | 'status' | 'storeName' | 'storeSlug' | 'customerName' | 'paymentMethod' | 'paymentStatus' | 'total' | 'placedAt'
  >[]
  lowStock: { id: string; name: string; stockTotal: number; storeName: string; storeSlug: string }[]
  integrations: { paymentGateway: boolean; push: boolean }
}

export interface Paged<T> {
  items: T[]
  meta: ListMeta
}

/** Query params, with `undefined` entries dropped so URLs stay clean. */
// ---- WhatsApp Cloud API ----------------------------------------------------

/** accepted → sent → delivered → read, or failed. Null on inbound messages. */
export type WaStatus = 'accepted' | 'sent' | 'delivered' | 'read' | 'failed'

export interface WaIntegrationStatus {
  enabled: boolean
  production: boolean
  phoneNumberId: string | null
  wabaId: string | null
  graphVersion: string
  sendRatePerSec: number
  /** Non-production only: the only numbers sends may go to. */
  allowlist: string[] | null
  lastWebhookAt: string | null
}

export interface WaMessage {
  id: string
  wamid: string | null
  direction: 'IN' | 'OUT'
  type: string
  body: string | null
  mediaId: string | null
  templateName: string | null
  lastStatus: WaStatus | null
  /** Meta's reason, when lastStatus is "failed" (refused at send or failed later). */
  errorCode: number | null
  errorTitle: string | null
  errorDetails: string | null
  campaignId: string | null
  createdAt: string
}

interface WaContactBase {
  waId: string
  name: string | null
  optedOut: boolean
  /** Marketing consent on record; null = none. */
  marketingOptInAt: string | null
  /** import | admin | start */
  marketingOptInSource: string | null
  tags: string[]
  unreadCount: number
  inboxState: 'OPEN' | 'DONE'
  lastInboundAt: string | null
  lastMessageAt: string | null
  /** When free-form text stops being allowed; null = window closed. */
  windowClosesAt: string | null
}

export interface WaContactRow extends WaContactBase {
  lastMessage: Pick<WaMessage, 'direction' | 'type' | 'body' | 'templateName' | 'lastStatus' | 'createdAt'> | null
}

export interface WaContact extends WaContactBase {
  messageCount: number
  createdAt: string
  /** Who this number is on the platform (matched by phone). */
  profiles: {
    stores: { id: string; name: string; slug: string; isPublished: boolean; suspendedAt: string | null }[]
    customers: { id: string; name: string | null; email: string | null; orderCount: number }[]
  }
}

export type WaContactFilter = 'window' | 'optedOut' | 'optedIn' | 'unread' | 'open' | 'done'

export type WaHeaderMediaType = 'image' | 'video' | 'document'

export interface WaTemplate {
  name: string
  language: string
  status: string
  category: string | null
  /** Text header. */
  header: string | null
  /** A media header every send must supply. */
  headerMedia: WaHeaderMediaType | null
  body: string
  footer: string | null
  buttons: string[]
  paramCount: number
  /** Link buttons whose URL ends in {{1}} — one value each, in order. */
  urlButtons: { index: number; text: string; url: string }[]
  sendable: boolean
  reason: string | null
}

/** One template slot: text with {field} placeholders, and what to use if a field is empty. */
export interface WaValueSource {
  value: string
  fallback?: string
}

export interface WaMapping {
  body: WaValueSource[]
  /** `track`: value is the destination URL; the button gets a click-counting code. */
  buttons: (WaValueSource & { track: boolean })[]
  header: { type: WaHeaderMediaType; link: string } | null
}

export interface WaField {
  key: string
  label: string
  example: string
}

export type WaFieldKind = 'sellers' | 'contacts' | 'list' | 'sellerOrders'

export interface WaFieldCatalogue {
  sellers: WaField[]
  contacts: WaField[]
  orders: WaField[]
}

export interface WaSellerFilters {
  setup?: 'complete' | 'incomplete'
  setupBelow?: number
  published?: boolean
  hasProducts?: boolean
  orders?: 'none' | 'any'
  noOrdersInDays?: number
  joinedWithinDays?: number
  state?: string
  storeIds?: string[]
}

export interface WaContactFilters {
  tags?: string[]
  optedIn?: boolean
}

export type WaSegmentDefinition =
  | { kind: 'sellers'; filters: WaSellerFilters }
  | { kind: 'contacts'; filters: WaContactFilters }

export type WaRetargetFilter =
  | 'failed'
  | 'not_delivered'
  | 'not_read'
  | 'read'
  | 'clicked'
  | 'not_clicked'
  | 'replied'
  | 'not_replied'

export type WaAudience =
  | WaSegmentDefinition
  | { kind: 'segment'; segmentId: string }
  | { kind: 'campaign'; campaignId: string; filter: WaRetargetFilter }
  | { kind: 'list'; rows: { phone: string; fields: Record<string, string> }[] }

export interface WaAudiencePreview {
  total: number
  invalid: number
  duplicates: number
  optedOut: number
  optedIn: number
  fieldKind: 'sellers' | 'contacts' | 'list'
  sample: { waId: string; name: string | null; storeId: string | null; fields: Record<string, string> }[]
}

export interface WaSegment {
  id: string
  name: string
  definition: WaSegmentDefinition
  createdAt: string
  updatedAt: string
  /** Current size; null if it couldn't be resolved. */
  count: number | null
}

export interface WaOverview {
  since: string
  phone: {
    number: string | null
    name: string | null
    qualityRating: string | null
    messagingLimit: string | null
    nameStatus: string | null
    status: string | null
  } | null
  phoneError: string | null
  messages: {
    sent: number
    delivered: number
    read: number
    failed: number
    received: number
    fromAutomations: number
    clicks: number
  }
  contacts: { total: number; optedIn: number; optedOut: number }
  activeCampaigns: number
  daily: { day: string; direction: 'IN' | 'OUT'; count: number }[]
  recentCampaigns: Pick<
    WaCampaignRow,
    'id' | 'name' | 'status' | 'total' | 'sent' | 'failed' | 'createdAt' | 'scheduledAt'
  >[]
}

export interface WaQuickReply {
  id: string
  title: string
  body: string
}

export interface WaAutomation {
  key: string
  title: string
  description: string
  fieldKind: 'sellers' | 'sellerOrders'
  configFields: { key: string; label: string; hint: string; kind: 'dayList' | 'days' }[]
  enabled: boolean
  enabledAt: string | null
  templateName: string | null
  languageCode: string | null
  mapping: WaMapping
  config: Record<string, unknown>
  last7Days: { sent: number; skipped: number; failed: number }
  lastRunAt: string | null
}

export interface WaAutomationRun {
  id: string
  refKey: string
  waId: string | null
  storeId: string | null
  storeName: string | null
  status: 'PENDING' | 'SENT' | 'SKIPPED' | 'FAILED'
  note: string | null
  createdAt: string
}

/** setup = everything outstanding · a step key = that step alone · tip = marketing nudge. */
export type SellerReminderKey = 'setup' | 'catalog' | 'address' | 'tax' | 'payout' | 'tip'

export interface SellerReminder {
  key: SellerReminderKey
  /** The readiness step it chases; null for `setup` and `tip`. */
  step: string | null
  templateName: string
  language: string
  category: string | null
  available: boolean
  /** Why it can't be sent now — step complete, opted out, sent recently… */
  reason: string | null
  /** The message as the seller will read it; null if Meta's list is unavailable. */
  preview: string | null
  lastSent: { at: string; status: WaStatus | null } | null
}

export interface SellerReminders {
  /** Store contact phone first, the owner's login phone as fallback. */
  recipient: { phone: string; waId: string; source: 'business' | 'owner' } | null
  optedOut: boolean
  reminders: SellerReminder[]
}

export interface WaCampaignRow {
  id: string
  name: string
  templateName: string
  languageCode: string
  category: string | null
  status: WaCampaignStatus
  scheduledAt: string | null
  startedAt: string | null
  total: number
  sent: number
  skipped: number
  failed: number
  finishedAt: string | null
  createdAt: string
}

export type WaCampaignStatus = 'SCHEDULED' | 'SENDING' | 'PAUSED' | 'COMPLETED' | 'CANCELLED'

export interface WaCampaign extends WaCampaignRow {
  /** The audience kind (a pasted list reports only its size). */
  audience: { kind: string; rows?: number; filter?: WaRetargetFilter; campaignId?: string } | null
  mapping: WaMapping | null
  requireOptIn: boolean
  frequencyCapHours: number
  /** Latest status of each campaign message. */
  statuses: Record<WaStatus, number>
  queue: { pending: number; sent: number; skipped: number; failed: number }
  engagement: { clicks: number | null; clickers: number | null; replied: number }
  skipReasons: { reason: string; count: number }[]
  /** Failed messages grouped by Meta error, most common first. */
  failures: { errorCode: number | null; errorTitle: string | null; count: number }[]
}

export type WaRecipientFilter =
  | 'pending'
  | 'skipped'
  | 'failed'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'clicked'
  | 'replied'

export interface WaRecipient {
  id: string
  waId: string
  name: string | null
  status: 'PENDING' | 'SENDING' | 'SENT' | 'SKIPPED' | 'FAILED'
  note: string | null
  processedAt: string | null
  lastStatus: WaStatus | null
  errorCode: number | null
  errorTitle: string | null
  clicked: boolean
}

export interface WaCampaignDraft {
  name: string
  templateName: string
  languageCode: string
  audience: WaAudience
  mapping: WaMapping
  requireOptIn: boolean
  frequencyCapHours: number
  scheduledAt: string | null
}

export interface WaCampaignPreview {
  total: number
  eligible: number
  skipped: Record<string, number>
  invalid: number
  duplicates: number
  category: string | null
  sample: {
    waId: string
    name: string | null
    body: string
    buttons: { text: string; url: string }[]
  }[]
}

export interface WaSendResult {
  messages?: { id: string }[]
}

type Params = Record<string, string | number | boolean | undefined>

const params = (input: Params) => ({
  params: Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== ''),
  ),
})

// ---- Endpoints ------------------------------------------------------------

// ---- Marketplace banners --------------------------------------------------

/**
 * The platform's own homepage carousel. Not to be confused with the per-store
 * banners sellers manage in their own console — different table, different
 * owner, different page.
 */
export type BannerLinkType = 'NONE' | 'STORE' | 'URL'

export const BANNER_LINK_TYPES: BannerLinkType[] = ['NONE', 'STORE', 'URL']

/** Where a banner currently points, resolved for display. */
export interface BannerLinkTarget {
  /** The destination's name — never the raw id an admin picked. */
  label: string
  /** Marketplace path, or null once the target can no longer be linked. */
  href: string | null
  /** Unpublished, suspended or deleted — the link would be a dead end. */
  missing: boolean
}

export interface BannerRow {
  id: string
  /** Doubles as the image's alt text and the row's label in the console. */
  title: string | null
  imageUrl: string | null
  linkType: BannerLinkType
  /** Store id, or the address for a URL banner. */
  linkValue: string | null
  displayOrder: number
  isActive: boolean
  target: BannerLinkTarget | null
}

export interface BannerInput {
  title?: string | null
  linkType?: BannerLinkType
  linkValue?: string | null
  isActive?: boolean
}

// ---- Seller payouts -------------------------------------------------------

export type PayoutStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'REVERSED'
  | 'CANCELLED'
export type PayoutMethod = 'MANUAL' | 'GATEWAY'
export type AdvanceOutcome = 'SETTLED' | 'DUES'

export interface PayoutEvent {
  id: string
  fromStatus: PayoutStatus | null
  toStatus: PayoutStatus
  source: 'ADMIN' | 'HUB_RESPONSE' | 'HUB_WEBHOOK'
  actorEmail: string | null
  note: string | null
  hubEventId: string | null
  payload: unknown
  createdAt: string
}

export interface Payout {
  id: string
  orderId: string
  method: PayoutMethod
  status: PayoutStatus
  amount: string
  duesDeducted: string
  payeeName: string | null
  payeeBank: string | null
  payeeIfsc: string | null
  payeeLast4: string | null
  senderName: string | null
  senderBank: string | null
  senderLast4: string | null
  paidAt: string | null
  paidAtTimeKnown: boolean
  utr: string | null
  notes: string | null
  gateway: string | null
  hubPayoutId: string | null
  gatewayRef: string | null
  hubRequest: unknown
  hubResponse: unknown
  failureReason: string | null
  createdByEmail: string | null
  createdAt: string
  /** Paid before the order was delivered (docs/seller-finance §9). */
  isAdvance: boolean
  /** How an advance was cleared: SETTLED (delivered) · DUES (cancelled / refunded) · null = not yet. */
  advanceOutcome: AdvanceOutcome | null
  events: PayoutEvent[]
  /** Where an admin may move it (manual payouts only). */
  nextStatuses: PayoutStatus[]
  /** A gateway payout PaymentHub never answered — can be sent again. */
  canResend: boolean
}

/** An order's fee breakdown — admin and seller only, never the customer. */
export interface OrderFinancials {
  paymentMethod: 'ONLINE' | 'COD' | 'OFFLINE'
  orderTotal: string
  itemsAmount: string
  shippingAmount: string
  platformFee: string
  /** null when lines used different rates. */
  platformFeePercent: string | null
  gatewayFee: string
  gatewayFeePercent: string
  gatewayFeeBearer: FeeBearer
  sellerEarning: string
  /** false = computed now; frozen once the order is delivered. */
  frozen: boolean
  postedAt: string | null
}

/** `GET /orders/:id/payouts` — the order page's payout section. */
export interface OrderPayouts {
  summary: {
    orderTotal: string
    platformFee: string
    /** The payout base: order total − platform fee (…). */
    sellerEarning: string
    paidOut: string
    inProgress: string
    duesDeducted: string
    remaining: string
    /** The store's COD dues now. */
    storeDues: string
    suggested: { amount: string; duesDeducted: string }
    financials: OrderFinancials
    /** Why no payout can be made — empty when one can. */
    blockers: string[]
    canPay: boolean
    /** Paying before delivery (docs/seller-finance §9). */
    advance: {
      /** A payout made now is an advance — the order isn't delivered. */
      now: boolean
      /** The store's "allow advance payouts" switch. */
      allowed: boolean
      /** Only the switch is in the way — offer to turn it on. */
      needsSwitch: boolean
      /** Paid (or on its way) before delivery on this order. */
      paid: string
    }
    storeId: string | null
    payee: {
      id: string
      accountHolderName: string
      bankName: string
      ifsc: string
      last4: string
      verificationStatus: BankVerificationStatus
    } | null
    gateway: { available: boolean; reason: string | null }
  }
  payouts: Payout[]
}

/** `GET /orders/:id/payouts/:payoutId/message/preview` */
export interface PayoutMessagePreview {
  channel: OrderMessageChannel
  email?: NonNullable<OrderMessagePreview['email']>
  whatsapp?: NonNullable<OrderMessagePreview['whatsapp']> & {
    /** false = the template isn't approved in Meta yet (or Meta is unreachable). */
    approved: boolean
  }
}

export interface ManualPayoutInput {
  amount: string
  /** COD dues settled by this payout instead of being sent. */
  duesDeducted: string
  idempotencyKey: string
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED'
  senderName: string
  senderBank?: string | null
  senderLast4?: string | null
  paidOn: string
  paidTime?: string | null
  utr?: string | null
  notes?: string | null
}

export interface PayoutRow {
  id: string
  method: PayoutMethod
  status: PayoutStatus
  amount: string
  payeeName: string | null
  payeeBank: string | null
  payeeLast4: string | null
  senderName: string | null
  paidAt: string | null
  paidAtTimeKnown: boolean
  utr: string | null
  gateway: string | null
  hubPayoutId: string | null
  failureReason: string | null
  createdByEmail: string | null
  createdAt: string
  isAdvance: boolean
  advanceOutcome: AdvanceOutcome | null
  order: { id: string; orderNumber: string; storeId: string | null; storeName: string; total: string; status: string }
}

export interface AwaitingPayoutRow {
  id: string
  orderNumber: string
  storeId: string | null
  storeName: string
  total: string
  placedAt: string
  deliveredAt: string | null
  /** Earlier payouts that failed / were reversed / cancelled. */
  pastAttempts: number
}

// ---- Seller finance -------------------------------------------------------

export type FeeKind = 'PLATFORM' | 'GATEWAY'
export type FeeBearer = 'SELLER' | 'PLATFORM'
export type LedgerBucket = 'PAYABLE' | 'IN_PAYOUT' | 'OWED' | 'ADVANCE'
export type LedgerEntryType =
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
  | 'ADVANCE_PAID'
  | 'ADVANCE_SETTLED'
  | 'ADVANCE_TO_DUES'

export interface RateNow {
  ruleId: string | null
  percent: string
  bearer: FeeBearer
  effectiveFrom: string | null
}

export interface FinanceRates {
  platform: RateNow
  platformCod: RateNow
  /** A seller's bill paid to the seller directly — `platform` until an OFFLINE rule exists. */
  platformOffline: RateNow
  gateway: RateNow
  upcoming: { kind: FeeKind; paymentMethod: FeeMethod | null; percent: string; bearer: FeeBearer; effectiveFrom: string }[]
}

/** A platform fee rule for one payment method only (null = every method). */
export type FeeMethod = 'ONLINE' | 'COD' | 'OFFLINE'

export interface FeeRule {
  id: string
  kind: FeeKind
  paymentMethod: FeeMethod | null
  scope: 'GLOBAL' | 'STORE' | 'CATEGORY'
  percent: string
  bearer: FeeBearer
  effectiveFrom: string
  retiredAt: string | null
  note: string | null
  createdByEmail: string | null
  createdAt: string
}

export interface FeeRules {
  current: FinanceRates
  rules: FeeRule[]
}

// ---- Policies (PolicyHub — docs/policyhub/README.md §8) -------------------

export interface PolicyVersionRef {
  version: number
  effectiveFrom: string | null
}

export interface PolicySummary {
  code: string
  name: string
  audience: string
  current: PolicyVersionRef | null
  scheduled: PolicyVersionRef | null
  draft: { version: number; updatedAt: string } | null
  versionCount: number
}

export type PolicyVersionState = 'DRAFT' | 'SCHEDULED' | 'CURRENT' | 'PAST'

export interface PolicyVersion {
  id: string
  version: number
  status: 'DRAFT' | 'PUBLISHED'
  state: PolicyVersionState
  body: string
  renderedBody: string
  /** Drafts only: what stops publishing. */
  problems: string[]
  changeSummary: string | null
  changeReason: string | null
  settings: Record<string, string> | null
  effectiveFrom: string | null
  effectiveTo: string | null
  publishedAt: string | null
  publishedByEmail: string | null
  createdByEmail: string
  createdAt: string
  updatedAt: string
}

export interface PolicyEvent {
  id: string
  version: number | null
  action: 'CREATED' | 'EDITED' | 'RESET' | 'PUBLISHED'
  actorEmail: string
  note: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  createdAt: string
}

export interface PolicyDetail {
  code: string
  name: string
  audience: string
  /** The code has structured settings (PYO-001: cutoff + window). */
  hasSettings: boolean
  current: PolicyVersionRef | null
  /** Newest first; the draft (if any) included. */
  versions: PolicyVersion[]
  events: PolicyEvent[]
}

export interface PolicyDraftInput {
  body?: string
  changeSummary?: string | null
  changeReason?: string | null
  settings?: Record<string, string> | null
}

export interface Balance {
  payable: string
  inPayout: string
  owed: string
  /** Paid ahead on orders not delivered yet — not part of `net`. */
  advance: string
  /** payable − owed */
  net: string
  updatedAt: string | null
}

export interface BalanceRow extends Balance {
  storeId: string
  storeName: string
  storeSlug: string | null
}

export interface DeliveredTotals {
  orders: number
  sales: string
  platformFees: string
  gatewayFees: string
}

export interface StoreFinance {
  store: { id: string; name: string; slug: string | null }
  /** UnieMax may pay this seller before delivery. */
  advancePayoutsAllowed: boolean
  balance: Balance
  delivered: { online: DeliveredTotals; cod: DeliveredTotals }
  rates: FinanceRates
}

export interface LedgerEntry {
  id: string
  storeId: string
  bucket: LedgerBucket
  type: LedgerEntryType
  /** Signed: + grows the bucket. */
  amount: string
  balanceBefore: string
  balanceAfter: string
  orderId: string | null
  orderNumber: string | null
  payoutId: string | null
  description: string
  createdByEmail: string | null
  createdAt: string
}

export const adminApi = {
  dashboard(days: number) {
    return call<Dashboard>(http.get(`${BASE}/dashboard`, params({ days })))
  },

  // Stores
  listStores(query: Params) {
    return callList<StoreRow>(http.get(`${BASE}/stores`, params(query)))
  },
  getStore(id: string) {
    return call<StoreDetail>(http.get(`${BASE}/stores/${id}`))
  },
  suspendStore(id: string, body: { suspended: boolean; reason?: string | null }) {
    return call<StoreDetail>(http.patch(`${BASE}/stores/${id}/suspend`, body))
  },
  verifyStore(id: string, body: { verified: boolean; note?: string | null }) {
    return call<StoreDetail>(http.patch(`${BASE}/stores/${id}/verification`, body))
  },
  verifyBankAccount(
    storeId: string,
    accountId: string,
    body: { status: BankVerificationStatus; note?: string | null },
  ) {
    return call<StoreDetail>(
      http.patch(`${BASE}/stores/${storeId}/bank-accounts/${accountId}/verification`, body),
    )
  },
  /** PaymentHub asks the bank — up to ~50 s, and a paid check. */
  checkBankAccount(storeId: string, accountId: string) {
    return call<{ store: StoreDetail; check: { status: BankCheckStatus; reused: boolean } }>(
      http.post(`${BASE}/stores/${storeId}/bank-accounts/${accountId}/bank-check`),
    )
  },

  // Customers
  listCustomers(query: Params) {
    return callList<CustomerRow>(http.get(`${BASE}/customers`, params(query)))
  },
  getCustomer(id: string) {
    return call<CustomerDetail>(http.get(`${BASE}/customers/${id}`))
  },
  blockCustomer(id: string, body: { blocked: boolean; reason?: string | null }) {
    return call<CustomerDetail>(http.patch(`${BASE}/customers/${id}/block`, body))
  },

  // Seller bills (read-only)
  listBills(query: Params) {
    return callList<AdminBill>(http.get(`${BASE}/bills`, params(query)))
  },
  getBill(id: string) {
    return call<AdminBill>(http.get(`${BASE}/bills/${id}`))
  },

  // Orders & payments
  listOrders(query: Params) {
    return callList<OrderRow>(http.get(`${BASE}/orders`, params(query)))
  },
  getOrder(id: string) {
    return call<OrderDetail>(http.get(`${BASE}/orders/${id}`))
  },
  /** Start a FAILED refund again — answers the refreshed order. */
  retryRefund(orderId: string, refundId: string) {
    return call<OrderDetail>(http.post(`${BASE}/orders/${orderId}/refunds/${refundId}/retry`, {}))
  },
  setExpectedDelivery(
    orderId: string,
    shipmentId: string,
    body: { expectedDeliveryAt: string | null; visible: boolean },
  ) {
    return call<OrderDetail>(
      http.patch(`${BASE}/orders/${orderId}/shipments/${shipmentId}/expected-delivery`, body),
    )
  },
  listOrderMessages(id: string) {
    return call<OrderMessages>(http.get(`${BASE}/orders/${id}/messages`))
  },
  previewOrderMessage(id: string, query: { message: OrderMessageKey; channel: OrderMessageChannel }) {
    return call<OrderMessagePreview>(http.get(`${BASE}/orders/${id}/messages/preview`, params(query)))
  },
  sendOrderMessage(id: string, body: { message: OrderMessageKey; channel: OrderMessageChannel }) {
    return call<OrderMessageSent>(http.post(`${BASE}/orders/${id}/messages`, body))
  },
  listPayments(query: Params) {
    return callList<OrderRow>(http.get(`${BASE}/payments`, params(query)))
  },

  // Seller payouts
  getOrderPayouts(orderId: string) {
    return call<OrderPayouts>(http.get(`${BASE}/orders/${orderId}/payouts`))
  },
  recordManualPayout(orderId: string, body: ManualPayoutInput) {
    return call<Payout>(http.post(`${BASE}/orders/${orderId}/payouts/manual`, body))
  },
  triggerGatewayPayout(orderId: string, body: { amount: string; idempotencyKey: string }) {
    return call<Payout>(http.post(`${BASE}/orders/${orderId}/payouts/gateway`, body))
  },
  resendGatewayPayout(orderId: string, payoutId: string) {
    return call<Payout>(http.post(`${BASE}/orders/${orderId}/payouts/${payoutId}/resend`))
  },
  /** The seller's "payout sent" message, exactly as it would go out. */
  previewPayoutMessage(orderId: string, payoutId: string, channel: OrderMessageChannel) {
    return call<PayoutMessagePreview>(
      http.get(`${BASE}/orders/${orderId}/payouts/${payoutId}/message/preview`, params({ channel })),
    )
  },
  sendPayoutMessage(orderId: string, payoutId: string, channel: OrderMessageChannel) {
    return call<{ channel: OrderMessageChannel; to: string; wamid?: string | null; delivered?: boolean }>(
      http.post(`${BASE}/orders/${orderId}/payouts/${payoutId}/message`, { channel }),
    )
  },
  updatePayoutStatus(
    orderId: string,
    payoutId: string,
    body: { status: PayoutStatus; reason?: string | null; utr?: string | null },
  ) {
    return call<Payout>(http.patch(`${BASE}/orders/${orderId}/payouts/${payoutId}/status`, body))
  },
  listSellerPayouts(query: Params) {
    return callList<PayoutRow>(http.get(`${BASE}/seller-payouts`, params(query)))
  },
  listAwaitingPayouts(query: Params) {
    return callList<AwaitingPayoutRow>(http.get(`${BASE}/seller-payouts/awaiting`, params(query)))
  },

  // Policies (PolicyHub). Any admin edits the draft; create + publish need
  // SUPER_ADMIN (the API enforces it).
  listPolicies() {
    return call<PolicySummary[]>(http.get(`${BASE}/policies`))
  },
  getPolicy(code: string) {
    return call<PolicyDetail>(http.get(`${BASE}/policies/${encodeURIComponent(code)}`))
  },
  createPolicy(body: { code: string; name: string; audience: string }) {
    return call<PolicyDetail>(http.post(`${BASE}/policies`, body))
  },
  startPolicyDraft(code: string) {
    return call<PolicyDetail>(http.post(`${BASE}/policies/${encodeURIComponent(code)}/draft`))
  },
  updatePolicyDraft(code: string, body: PolicyDraftInput) {
    return call<PolicyDetail>(http.patch(`${BASE}/policies/${encodeURIComponent(code)}/draft`, body))
  },
  resetPolicyDraft(code: string) {
    return call<PolicyDetail>(http.post(`${BASE}/policies/${encodeURIComponent(code)}/draft/reset`))
  },
  publishPolicyDraft(code: string, body: { effectiveFrom?: string }) {
    return call<PolicyDetail>(http.post(`${BASE}/policies/${encodeURIComponent(code)}/draft/publish`, body))
  },

  // Seller finance
  listFeeRules() {
    return call<FeeRules>(http.get(`${BASE}/finance/fee-rules`))
  },
  createFeeRule(body: {
    kind: FeeKind
    percent: string
    effectiveFrom?: string | null
    bearer?: FeeBearer
    note?: string | null
    /** PLATFORM only: just this payment method (e.g. OFFLINE bills). */
    paymentMethod?: FeeMethod
  }) {
    return call<FeeRules>(http.post(`${BASE}/finance/fee-rules`, body))
  },
  listBalances(query: Params) {
    return callList<BalanceRow>(http.get(`${BASE}/finance/balances`, params(query)))
  },
  /** Platform-wide sums of every store's balances. */
  async balanceTotals() {
    const envelope = await callEnvelope<{ totals: { payable: string; inPayout: string; owed: string; advance: string } }>(
      http.get(`${BASE}/finance/balances`, params({ pageSize: 1 })),
    )
    return envelope.totals
  },
  getStoreFinance(storeId: string) {
    return call<StoreFinance>(http.get(`${BASE}/finance/stores/${storeId}`))
  },
  listLedger(storeId: string, query: Params) {
    return callList<LedgerEntry>(http.get(`${BASE}/finance/stores/${storeId}/ledger`, params(query)))
  },
  addAdjustment(
    storeId: string,
    body: {
      bucket: 'PAYABLE' | 'OWED'
      direction: 'INCREASE' | 'DECREASE'
      amount: string
      reason: string
      idempotencyKey: string
    },
  ) {
    return call<StoreFinance>(http.post(`${BASE}/finance/stores/${storeId}/adjustments`, body))
  },
  /** Let (or stop) UnieMax paying this seller before delivery. */
  setAdvancePayouts(storeId: string, allowed: boolean) {
    return call<{ storeId: string; advancePayoutsAllowed: boolean; changed: boolean }>(
      http.patch(`${BASE}/finance/stores/${storeId}/advance-payouts`, { allowed }),
    )
  },

  // Catalog
  listProducts(query: Params) {
    return callList<ProductRow>(http.get(`${BASE}/catalog/products`, params(query)))
  },
  getProduct(id: string) {
    return call<ProductDetail>(http.get(`${BASE}/catalog/products/${id}`))
  },
  setProductVisibility(id: string, body: { isActive: boolean; reason?: string | null }) {
    return call<ProductDetail>(http.patch(`${BASE}/catalog/products/${id}/visibility`, body))
  },

  // Converting sellers' legacy free-text shelves into platform categories
  catalogCoverage() {
    return call<CatalogCoverage>(http.get(`${BASE}/catalog/coverage`))
  },
  listShelves(query: Params) {
    return callList<ShelfRow>(http.get(`${BASE}/catalog/shelves`, params(query)))
  },
  /** What convertShelf would do — nothing is written. */
  planShelfConversion(id: string, categoryId: string) {
    return call<ShelfConversionPlan>(
      http.post(`${BASE}/catalog/shelves/${id}/convert`, { categoryId, dryRun: true }),
    )
  },
  /** One-way: renames/re-parents the shelf, or merges it into the one already standing for the category. */
  convertShelf(id: string, categoryId: string) {
    return call<{ shelf: ShelfRow; plan: ShelfConversionPlan }>(
      http.post(`${BASE}/catalog/shelves/${id}/convert`, { categoryId }),
    )
  },

  // Support tickets
  listTickets(query: Params) {
    return callList<TicketRow>(http.get(`${BASE}/support/tickets`, params(query))) as Promise<{
      items: TicketRow[]
      meta: TicketListMeta
    }>
  },
  getTicket(id: string) {
    return call<TicketDetail>(http.get(`${BASE}/support/tickets/${id}`))
  },
  replyTicket(id: string, message: string) {
    return call<TicketDetail>(http.post(`${BASE}/support/tickets/${id}/messages`, { message }))
  },
  updateTicket(id: string, body: { status?: TicketStatus; priority?: TicketPriority }) {
    return call<TicketDetail>(http.patch(`${BASE}/support/tickets/${id}`, body))
  },

  // Audit trail
  listAudit(query: Params) {
    return callList<AuditRow>(http.get(`${BASE}/audit`, params(query)))
  },

  // Admin accounts (SUPER_ADMIN only — the API enforces it)
  listAdmins() {
    return call<Admin[]>(http.get(`${BASE}/admins`))
  },
  createAdmin(body: { email: string; password: string; name?: string; role: 'ADMIN' | 'SUPER_ADMIN' }) {
    return call<Admin>(http.post(`${BASE}/admins`, body))
  },
  updateAdmin(id: string, body: { name?: string; role?: 'ADMIN' | 'SUPER_ADMIN'; isActive?: boolean }) {
    return call<Admin>(http.patch(`${BASE}/admins/${id}`, body))
  },
  resetAdminPassword(id: string, password: string) {
    return call<{ revokedSessions: number }>(http.post(`${BASE}/admins/${id}/password`, { password }))
  },

  // Store appearance templates — the palettes sellers pick from. Applying
  // one COPIES its colors onto a store, so edits here never reach a live
  // storefront; disabling one only removes it from the seller's picker.
  listThemeTemplates() {
    return call<ThemeTemplate[]>(http.get(`${BASE}/theme-templates`))
  },
  createThemeTemplate(body: ThemeTemplateInput) {
    return call<ThemeTemplate>(http.post(`${BASE}/theme-templates`, body))
  },
  updateThemeTemplate(id: string, body: Partial<ThemeTemplateInput>) {
    return call<ThemeTemplate>(http.patch(`${BASE}/theme-templates/${id}`, body))
  },
  deleteThemeTemplate(id: string) {
    return call<{ id: string; deleted: boolean }>(
      http.delete(`${BASE}/theme-templates/${id}`),
    )
  },

  // Marketplace homepage sections — order + on/off. The PUT takes and
  // returns the FULL list.
  getHomeSections() {
    return call<MarketHomeSection[]>(http.get(`${BASE}/home-sections`))
  },
  saveHomeSections(sections: MarketHomeSection[]) {
    return call<MarketHomeSection[]>(
      http.put(`${BASE}/home-sections`, { sections }),
    )
  },
  // The category picker for category rows reads the same public lists the
  // homepage does: every category with products, and the rows shown now.
  browsableCategories() {
    return call<BrowsableCategory[]>(http.get('/api/v1/public/browse'))
  },
  homeRowNames() {
    return call<{ name: string; slug: string }[]>(http.get('/api/v1/public/home-rows'))
  },

  // Marketplace banners — every mutation answers with the FULL list, so the
  // page re-renders from one authoritative array rather than merging a row.
  listBanners() {
    return call<BannerRow[]>(http.get(`${BASE}/banners`))
  },
  createBanner(
    file: Blob,
    filename: string,
    input: BannerInput = {},
    onProgress?: (fraction: number) => void,
  ) {
    const form = new FormData()
    form.append('file', file, filename)
    if (input.title != null) form.append('title', input.title)
    if (input.linkType) form.append('linkType', input.linkType)
    if (input.linkValue != null) form.append('linkValue', input.linkValue)
    if (input.isActive !== undefined) form.append('isActive', String(input.isActive))
    return call<BannerRow[]>(
      http.post(`${BASE}/banners`, form, {
        onUploadProgress: (e) => {
          if (onProgress && e.total) onProgress(e.loaded / e.total)
        },
      }),
    )
  },
  updateBanner(id: string, body: BannerInput) {
    return call<BannerRow[]>(http.patch(`${BASE}/banners/${id}`, body))
  },
  replaceBannerImage(
    id: string,
    file: Blob,
    filename: string,
    onProgress?: (fraction: number) => void,
  ) {
    const form = new FormData()
    form.append('file', file, filename)
    return call<BannerRow[]>(
      http.put(`${BASE}/banners/${id}/image`, form, {
        onUploadProgress: (e) => {
          if (onProgress && e.total) onProgress(e.loaded / e.total)
        },
      }),
    )
  },
  deleteBanner(id: string) {
    return call<BannerRow[]>(http.delete(`${BASE}/banners/${id}`))
  },
  /** The COMPLETE id list in the wanted order — a partial order is ambiguous. */
  reorderBanners(bannerIds: string[]) {
    return call<BannerRow[]>(http.patch(`${BASE}/banners/order`, { bannerIds }))
  },

  // WhatsApp — `whatsappStatus` answers even while the integration is off;
  // everything else 503s until WA_ENABLED=true.
  whatsappStatus() {
    return call<WaIntegrationStatus>(http.get(`${BASE}/whatsapp/status`))
  },
  waOverview() {
    return call<WaOverview>(http.get(`${BASE}/whatsapp/overview`))
  },
  listWaContacts(query: Params) {
    return callList<WaContactRow>(http.get(`${BASE}/whatsapp/contacts`, params(query)))
  },
  getWaContact(waId: string) {
    return call<WaContact>(http.get(`${BASE}/whatsapp/contacts/${encodeURIComponent(waId)}`))
  },
  updateWaContact(
    waId: string,
    body: { inboxState?: 'OPEN' | 'DONE'; tags?: string[]; marketingOptIn?: boolean },
  ) {
    return call<WaContact>(http.patch(`${BASE}/whatsapp/contacts/${encodeURIComponent(waId)}`, body))
  },
  markWaRead(waId: string) {
    return call<{ read: boolean }>(
      http.post(`${BASE}/whatsapp/contacts/${encodeURIComponent(waId)}/read`),
    )
  },
  importWaContacts(body: {
    rows: { phone: string; name?: string; tags: string[]; optIn: boolean }[]
    tags: string[]
  }) {
    return call<{ created: number; updated: number; invalid: string[]; invalidCount: number }>(
      http.post(`${BASE}/whatsapp/contacts/import`, body),
    )
  },
  listWaTags() {
    return call<{ tag: string; count: number }[]>(http.get(`${BASE}/whatsapp/tags`))
  },
  /** Newest first — reverse for a chat thread. */
  listWaMessages(waId: string, query: Params = {}) {
    return callList<WaMessage>(
      http.get(`${BASE}/whatsapp/messages/${encodeURIComponent(waId)}`, params(query)),
    )
  },
  listWaTemplates(refresh = false) {
    return call<WaTemplate[]>(
      http.get(`${BASE}/whatsapp/templates`, params({ refresh: refresh || undefined })),
    )
  },
  sendWaTemplate(body: {
    to: string
    templateName: string
    languageCode: string
    bodyParams: string[]
    buttonParams: string[]
    header: { type: WaHeaderMediaType; link: string } | null
  }) {
    return call<WaSendResult>(http.post(`${BASE}/whatsapp/send-template`, body))
  },
  sendWaText(body: { to: string; text: string }) {
    return call<WaSendResult>(http.post(`${BASE}/whatsapp/send-text`, body))
  },
  sendWaMedia(body: { to: string; type: WaHeaderMediaType; link: string; caption?: string }) {
    return call<WaSendResult>(http.post(`${BASE}/whatsapp/send-media`, body))
  },
  /** Upload a JPEG/PNG/MP4; answers the public URL a message or header links to. */
  uploadWaMedia(file: Blob, filename: string, onProgress?: (fraction: number) => void) {
    const form = new FormData()
    form.append('file', file, filename)
    return call<{ url: string; type: 'image' | 'video' }>(
      http.post(`${BASE}/whatsapp/media`, form, {
        onUploadProgress: (e) => {
          if (onProgress && e.total) onProgress(e.loaded / e.total)
        },
      }),
    )
  },
  listWaQuickReplies() {
    return call<WaQuickReply[]>(http.get(`${BASE}/whatsapp/quick-replies`))
  },
  createWaQuickReply(body: { title: string; body: string }) {
    return call<WaQuickReply>(http.post(`${BASE}/whatsapp/quick-replies`, body))
  },
  updateWaQuickReply(id: string, body: { title: string; body: string }) {
    return call<WaQuickReply>(http.put(`${BASE}/whatsapp/quick-replies/${id}`, body))
  },
  deleteWaQuickReply(id: string) {
    return call<{ deleted: boolean }>(http.delete(`${BASE}/whatsapp/quick-replies/${id}`))
  },

  // WhatsApp audiences
  waFields() {
    return call<WaFieldCatalogue>(http.get(`${BASE}/whatsapp/fields`))
  },
  previewWaAudience(audience: WaAudience) {
    return call<WaAudiencePreview>(http.post(`${BASE}/whatsapp/audiences/preview`, { audience }))
  },
  listWaSegments() {
    return call<WaSegment[]>(http.get(`${BASE}/whatsapp/segments`))
  },
  createWaSegment(body: { name: string; definition: WaSegmentDefinition }) {
    return call<WaSegment>(http.post(`${BASE}/whatsapp/segments`, body))
  },
  updateWaSegment(id: string, body: { name: string; definition: WaSegmentDefinition }) {
    return call<WaSegment>(http.put(`${BASE}/whatsapp/segments/${id}`, body))
  },
  deleteWaSegment(id: string) {
    return call<{ deleted: boolean }>(http.delete(`${BASE}/whatsapp/segments/${id}`))
  },
  searchWaStores(q: string) {
    return call<{ id: string; name: string; slug: string; isPublished: boolean }[]>(
      http.get(`${BASE}/whatsapp/stores/search`, params({ q })),
    )
  },

  // WhatsApp campaigns
  listWaCampaigns(query: Params) {
    return callList<WaCampaignRow>(http.get(`${BASE}/whatsapp/campaigns`, params(query)))
  },
  getWaCampaign(id: string) {
    return call<WaCampaign>(http.get(`${BASE}/whatsapp/campaigns/${id}`))
  },
  previewWaCampaign(body: WaCampaignDraft) {
    return call<WaCampaignPreview>(http.post(`${BASE}/whatsapp/campaigns/preview`, body))
  },
  testWaCampaign(body: WaCampaignDraft & { to: string }) {
    return call<{ usedValuesOf: string }>(http.post(`${BASE}/whatsapp/campaigns/test`, body))
  },
  createWaCampaign(body: WaCampaignDraft) {
    return call<{ campaignId: string; eligible: number; skipped: number }>(
      http.post(`${BASE}/whatsapp/campaigns`, body),
    )
  },
  controlWaCampaign(id: string, action: 'pause' | 'resume' | 'cancel') {
    return call<WaCampaign>(http.post(`${BASE}/whatsapp/campaigns/${id}/control`, { action }))
  },
  listWaRecipients(id: string, query: Params) {
    return callList<WaRecipient>(
      http.get(`${BASE}/whatsapp/campaigns/${id}/recipients`, params(query)),
    )
  },
  /** The recipients CSV as a Blob (the request carries the admin session). */
  async exportWaRecipients(id: string): Promise<Blob> {
    const response = await http.get(`${BASE}/whatsapp/campaigns/${id}/recipients.csv`, {
      responseType: 'blob',
    })
    return response.data as Blob
  },

  // WhatsApp automations
  listWaAutomations() {
    return call<WaAutomation[]>(http.get(`${BASE}/whatsapp/automations`))
  },
  updateWaAutomation(
    key: string,
    body: {
      enabled: boolean
      templateName: string | null
      languageCode: string | null
      mapping: WaMapping
      config: Record<string, unknown>
    },
  ) {
    return call<WaAutomation>(http.put(`${BASE}/whatsapp/automations/${key}`, body))
  },
  listWaAutomationRuns(key: string, query: Params) {
    return callList<WaAutomationRun>(
      http.get(`${BASE}/whatsapp/automations/${key}/runs`, params(query)),
    )
  },
  getSellerReminders(storeId: string) {
    return call<SellerReminders>(http.get(`${BASE}/whatsapp/stores/${storeId}/reminders`))
  },
  /** Answers with the refreshed reminder state (new "last sent", cooldown). */
  sendSellerReminder(storeId: string, key: SellerReminderKey) {
    return call<SellerReminders>(http.post(`${BASE}/whatsapp/stores/${storeId}/reminders`, { key }))
  },

  // Broadcast (the feed itself lives in notificationsApi)
  broadcast(body: {
    audience: 'ADMINS' | 'CUSTOMERS' | 'SELLERS'
    title: string
    body: string
    url?: string | null
  }) {
    return call<{ recipients: number }>(http.post(`${BASE}/notifications/broadcast`, body))
  },
}
