import { prisma } from "../../config/prisma.js";
import { mediaUrl } from "../../package/storage/index.js";
import { buildListMeta } from "../../utils/response.js";
import { SELLER_VISIBLE } from "../orders/orders.service.js";
import { PAYMENT_WINDOW_MS } from "../payments/payments.jobs.js";
import { decimalToPaise, paiseToAmount } from "../payouts/payouts.rules.js";
import { PUBLIC_PRODUCT_VISIBILITY } from "../stores/publicStore.service.js";
import {
  CART_MAX_AGE_MS,
  canContact,
  groupCartLeads,
  inRange,
  leadRange,
  paymentLeadState,
  pickPaymentLeads,
  showsCartContact,
  type CartLead,
  type LeadRange,
} from "./leads.rules.js";
import type { LeadListQuery } from "./leads.schema.js";

/**
 * Leads (docs/API.md → Seller leads): people who nearly bought from a store.
 * Read-only. "In cart now" leads carry the shopper's name, phone and email;
 * "Left in cart" stays anonymous — see leads.rules.ts.
 *
 * Volumes per store are small (unpaid checkouts in the chosen dates — at most
 * a year — and a month of carts), so both kinds are read whole (capped) and
 * paginated in memory after the grouping and de-duplication that SQL can't
 * express simply.
 *
 * The date filter (`from` / `to`) applies to the chosen kind only. The other
 * kinds' counts keep their default windows, so a tab's badge matches what
 * that tab shows when the seller opens it (the filter resets on switch).
 */

/** Hard caps on what one request reads — far above a real store's volume. */
const MAX_CART_LINES = 3000;
const MAX_ORDERS = 2000;

// ---------------------------------------------------------------------------
// Payment not completed
// ---------------------------------------------------------------------------

async function paymentLeads(storeId: string, range: LeadRange, now: Date) {
  const since = range.from;
  const [unpaid, later] = await Promise.all([
    prisma.order.findMany({
      where: {
        storeId,
        paymentMethod: "ONLINE",
        paymentStatus: { in: ["PENDING", "FAILED"] },
        placedAt: { gte: since, ...(range.to ? { lte: range.to } : {}) },
        // The shopper cancelled it themselves — they changed their mind.
        cancelledByCustomer: false,
      },
      orderBy: { placedAt: "desc" },
      take: MAX_ORDERS,
      select: {
        id: true,
        orderNumber: true,
        placedAt: true,
        status: true,
        paymentStatus: true,
        customerId: true,
        customerName: true,
        customerPhone: true,
        total: true,
        items: { select: { productName: true, variantName: true, quantity: true, imageKey: true } },
      },
    }),
    // Real orders since — a shopper who came back and bought is not a lead.
    // No upper bound: buying after the chosen dates still counts.
    prisma.order.findMany({
      where: { storeId, ...SELLER_VISIBLE, placedAt: { gte: since } },
      take: MAX_ORDERS,
      select: { placedAt: true, customerId: true, customerPhone: true },
    }),
  ]);
  return pickPaymentLeads(unpaid, later).map((order) => ({
    kind: "PAYMENT_PENDING" as const,
    id: order.id,
    orderNumber: order.orderNumber,
    at: order.placedAt,
    /** PAYING (window still open) · FAILED · EXPIRED (window closed). */
    state: paymentLeadState(order),
    /**
     * When the payment window closes — the shopper can still pay this order
     * until then (payments.jobs.ts closes it on its next run after). Null
     * once the order is closed.
     */
    closesAt:
      order.status === "AWAITING_PAYMENT"
        ? new Date(order.placedAt.getTime() + PAYMENT_WINDOW_MS)
        : null,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    /** Call / WhatsApp offered — only in the first 7 days (CONTACT_WINDOW_MS). */
    canContact: canContact(order.placedAt, now),
    amount: order.total.toFixed(2),
    quantity: order.items.reduce((acc, item) => acc + item.quantity, 0),
    items: order.items.map((item) => ({
      name: item.productName,
      variantName: item.variantName,
      quantity: item.quantity,
      imageUrl: mediaUrl("media", item.imageKey),
    })),
  }));
}

// ---------------------------------------------------------------------------
// Carts
// ---------------------------------------------------------------------------

/** A cart owner's contact details, as the seller may see them. */
export interface CartContact {
  name: string | null;
  phone: string | null;
  email: string | null;
}

/**
 * May this store see who has its items in their cart? Every store today.
 * When subscriptions land, check the store's plan here — the one place the
 * contact details are let out.
 */
async function canSeeCartContacts(_storeId: string): Promise<boolean> {
  return true;
}

async function cartLeads(
  storeId: string,
  now: Date,
): Promise<{ leads: CartLead[]; contacts: Map<string, CartContact> }> {
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { ownerId: true } });
  const lines = await prisma.cartLine.findMany({
    where: {
      storeId,
      status: "ACTIVE",
      updatedAt: { gte: new Date(now.getTime() - CART_MAX_AGE_MS) },
      cart: {
        customer: { blockedAt: null },
        // The seller's own account trying out their shop is not a lead.
        ...(store ? { customerId: { not: store.ownerId } } : {}),
      },
    },
    orderBy: { updatedAt: "desc" },
    take: MAX_CART_LINES,
    select: {
      cartId: true,
      cart: { select: { customer: { select: { name: true, phone: true, email: true } } } },
      quantity: true,
      createdAt: true,
      updatedAt: true,
      product: {
        select: {
          id: true,
          name: true,
          media: {
            where: { type: "IMAGE" },
            orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }],
            take: 1,
            select: { key: true },
          },
        },
      },
      variant: {
        select: { name: true, isDefault: true, isActive: true, stockQuantity: true, price: true, media: { select: { key: true } } },
      },
    },
  });
  // Value counts what the shopper could buy now, at today's price — the
  // cart's own rule (money is never read from the cart table).
  const visible = new Set(
    lines.length > 0
      ? (
          await prisma.storeProduct.findMany({
            where: { id: { in: [...new Set(lines.map((l) => l.product.id))] }, ...PUBLIC_PRODUCT_VISIBILITY },
            select: { id: true },
          })
        ).map((p) => p.id)
      : [],
  );
  const contacts = new Map<string, CartContact>();
  for (const line of lines) {
    if (!contacts.has(line.cartId)) contacts.set(line.cartId, line.cart.customer);
  }
  const leads = groupCartLeads(
    lines.map((line) => {
      const buyable = visible.has(line.product.id) && line.variant.isActive && line.variant.stockQuantity > 0;
      return {
        cartId: line.cartId,
        quantity: line.quantity,
        createdAt: line.createdAt,
        updatedAt: line.updatedAt,
        productName: line.product.name,
        variantName: line.variant.isDefault ? null : line.variant.name,
        imageKey: line.variant.media?.key ?? line.product.media[0]?.key ?? null,
        unitPricePaise: buyable && line.variant.price ? decimalToPaise(line.variant.price) : null,
      };
    }),
    now,
  );
  return { leads, contacts };
}

function shapeCartLead(lead: CartLead, contact: CartContact | null) {
  return {
    kind: lead.kind,
    /** The cart's id — opaque; never the customer's. */
    id: lead.cartId,
    /** The shopper's name / phone / email — ACTIVE only (showsCartContact), else null. */
    customer: contact,
    at: lead.lastActiveAt,
    addedAt: lead.addedAt,
    value: paiseToAmount(lead.valuePaise),
    quantity: lead.quantity,
    items: lead.lines.map((line) => ({
      name: line.productName,
      variantName: line.variantName,
      quantity: line.quantity,
      imageUrl: mediaUrl("media", line.imageKey),
      /** False when it can't be bought now (hidden, switched off, sold out). */
      available: line.unitPricePaise !== null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

/** One kind of lead, one page, plus the count of every kind (the tab badges). */
export async function listLeads(storeId: string, query: LeadListQuery, now = new Date()) {
  // The filter for the chosen kind; the default window for the others.
  const rangeFor = (kind: "PAYMENT_PENDING" | "ABANDONED") =>
    leadRange(kind, query.kind === kind ? query : {}, now)!;
  const paymentRange = rangeFor("PAYMENT_PENDING");
  const cartRange = rangeFor("ABANDONED");
  const [payments, { leads: carts, contacts }, contactsAllowed] = await Promise.all([
    paymentLeads(storeId, paymentRange, now),
    cartLeads(storeId, now),
    canSeeCartContacts(storeId),
  ]);
  const shapeCart = (lead: CartLead) =>
    shapeCartLead(
      lead,
      showsCartContact(lead.kind, contactsAllowed) ? (contacts.get(lead.cartId) ?? null) : null,
    );
  const active = carts.filter((lead) => lead.kind === "ACTIVE");
  // Filtered by last activity — "when they left it".
  const abandoned = carts.filter(
    (lead) => lead.kind === "ABANDONED" && inRange(lead.lastActiveAt, cartRange),
  );
  const all =
    query.kind === "PAYMENT_PENDING"
      ? payments
      : (query.kind === "ACTIVE" ? active : abandoned).map(shapeCart);
  const start = (query.page - 1) * query.pageSize;
  return {
    counts: { PAYMENT_PENDING: payments.length, ACTIVE: active.length, ABANDONED: abandoned.length },
    rows: all.slice(start, start + query.pageSize),
    meta: buildListMeta(all.length, query.page, query.pageSize),
    /** The dates this list covers, after the server's caps; null for ACTIVE. */
    range:
      query.kind === "PAYMENT_PENDING" ? paymentRange : query.kind === "ABANDONED" ? cartRange : null,
  };
}
