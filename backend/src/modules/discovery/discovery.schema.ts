import { z } from "zod";
import { paginationQuery } from "../../utils/zodHelpers.js";

/**
 * Marketplace discovery surface (`/api/v1/public/search`, `/public/products`,
 * `/public/stats`) — platform-wide, anonymous, read-only.
 */

/**
 * Global search. `q` needs 2+ characters (the UI starts searching there too),
 * `limit` caps EACH result group, not the union — results are always grouped
 * (stores / categories / products), never interleaved.
 */
export const searchQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
  limit: z.coerce.number().int().min(1).max(10).default(5),
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;

/**
 * Full product results (`GET /public/search/products`) — the `/search` page.
 * Paged and sortable like a category page; same 2-character minimum as the
 * grouped search above.
 */
export const searchProductsQuerySchema = paginationQuery.extend({
  q: z.string().trim().min(2).max(120),
  sort: z.enum(["newest", "priceAsc", "priceDesc"]).default("newest"),
});

export type SearchProductsQuery = z.infer<typeof searchProductsQuerySchema>;

/**
 * Platform-wide product rail (`GET /public/products`) — newest visible
 * products across all published stores (the homepage "Fresh Finds" row).
 * Recency-only by design: no popularity/analytics sort exists yet, so the
 * only order is newest-first.
 *
 * `mix=shops` (the homepage row) lets shops take turns instead of pure
 * newest-first, so one shop's upload burst cannot fill the row. It applies
 * to page 1 only; the `/new` page leaves it off and stays strictly newest.
 */
export const newProductsQuerySchema = paginationQuery.extend({
  mix: z.enum(["shops"]).optional(),
});

export type NewProductsQuery = z.infer<typeof newProductsQuerySchema>;

/**
 * Global category browsing (`GET /public/browse/:slug`) — the `/c/{slug}`
 * landing pages.
 *
 * Sorting is limited to what the denormalised columns can answer without a
 * join (`createdAt`, `priceMin`). There is deliberately no "relevance" or
 * "popularity": neither exists as data yet, and an option that silently falls
 * back to newest is worse than no option.
 */
export const browseQuerySchema = paginationQuery.extend({
  sort: z.enum(["newest", "priceAsc", "priceDesc"]).default("newest"),
});

export type BrowseQuery = z.infer<typeof browseQuerySchema>;
