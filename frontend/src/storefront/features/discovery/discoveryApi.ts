import { call, callEnvelope, callList, http } from '../../../shared/auth/http'
import type { ListMeta } from '../../../shared/auth/http'
import type { MarketHomeSection } from './marketHomeSections'

/**
 * Marketplace discovery — the anonymous, platform-wide surface behind the
 * homepage (`/`): global search, the "Top Stores" rail and the trust stats.
 * Backed by `/api/v1/public/*` (see docs/API.md).
 */

const PUBLIC = '/api/v1/public'

/** A store as a marketplace card needs it — branding + a taste of catalog. */
export interface MarketStore {
  id: string
  name: string
  slug: string
  logoUrl: string | null
  /** An admin checked the store's GSTIN by hand — the card's Verified badge. */
  isVerified: boolean
  /** Stamped on first publish; drives the card's "New" chip. */
  publishedAt: string | null
  /** Publicly visible products in the store. */
  productCount: number
  /**
   * Names of the store's first couple of **top-level** shelves — what the card
   * says the shop sells. Empty for a store with no active categories.
   */
  categories: string[]
  /** Cover images of the newest visible products (max 4) — the card strip. */
  previewImages: string[]
}

/** One homepage category row (`GET /public/home-rows`). */
export interface HomeRow {
  name: string
  slug: string
  /** The parent category ("Fashion" above "Women"); `null` for a top-level one. */
  parentName: string | null
  productCount: number
  products: MarketProduct[]
}

/** A product on the platform-wide "Fresh Finds" rail (same shape as search hits). */
export interface MarketProduct {
  id: string
  name: string
  slug: string
  /** "From" price (cheapest sellable variant). Decimal on the wire. */
  price: string | null
  /** That variant's MRP when above its price — "Sale"; null = no sale. */
  compareAtPrice: string | null
  stockQuantity: number
  categoryName: string
  store: { name: string; slug: string }
  image: { url: string | null; altText: string | null } | null
}

export interface SearchStoreHit {
  id: string
  name: string
  slug: string
  logoUrl: string | null
}

/** Categories exist only inside a store, so a hit carries its owner. */
export interface SearchCategoryHit {
  id: string
  name: string
  slug: string
  parentName: string | null
  store: { name: string; slug: string }
}

export interface SearchProductHit {
  id: string
  name: string
  slug: string
  /** "From" price (cheapest sellable variant). Decimal on the wire. */
  price: string | null
  /** That variant's MRP when above its price — "Sale"; null = no sale. */
  compareAtPrice: string | null
  stockQuantity: number
  categoryName: string
  store: { name: string; slug: string }
  image: { url: string | null; altText: string | null } | null
}

/** Always grouped — stores, categories and products are never interleaved. */
export interface SearchResults {
  stores: SearchStoreHit[]
  categories: SearchCategoryHit[]
  products: SearchProductHit[]
}

/** A "Shop by Category" chip — aggregated category name across stores. */
export interface PopularCategory {
  name: string
  count: number
}

export interface PlatformStats {
  stores: number
  products: number
  /** Orders placed platform-wide (cancelled excluded). */
  orders: number
  /** Registered (not blocked) customer accounts. */
  users: number
}

/** One marketplace banner as a shopper sees it — active only, link resolved. */
export interface MarketBanner {
  id: string
  title: string | null
  imageUrl: string | null
  /** Null renders the banner as a plain image rather than a dead link. */
  href: string | null
  /** True only for an off-site link. */
  external: boolean
}


/**
 * A node on the GLOBAL taxonomy that has something to sell — a `/c/{slug}`
 * landing page. Unlike `PopularCategory` (which aggregates category *names*
 * typed per store), this is a real taxonomy node with a stable slug, so it
 * can be linked, crawled and ranked.
 */
export interface BrowsableCategory {
  name: string
  slug: string
  /** `null` for a top-level node. */
  parentSlug: string | null
  /** Products at or beneath this node, across every published store. */
  productCount: number
  /** Cover of the newest photographed product in the branch, if any. */
  imageUrl: string | null
}

/** One `/c/{slug}` landing page. */
export interface BrowseCategoryPage {
  category: {
    id: string
    name: string
    slug: string
    /** Root first, this node LAST — the breadcrumb. */
    path: { name: string; slug: string }[]
  }
  /** Direct children that have something in them, each with its own count. */
  children: { name: string; slug: string; productCount: number }[]
  products: MarketProduct[]
  meta: ListMeta
  /** Distinct stores across the whole branch (every page) — the head's "from N shops". */
  storeCount: number
}

export type BrowseSort = 'newest' | 'priceAsc' | 'priceDesc'

/** One fetch per page load for the browsable set — several homepage sections read it. */
let browsableOnce: Promise<BrowsableCategory[]> | null = null

export const discoveryApi = {
  /**
   * Active marketplace banners, in admin order (homepage carousel). Managed
   * in the admin console; empty until the platform team uploads one, and the
   * homepage simply renders nothing then.
   */
  async listBanners(): Promise<MarketBanner[]> {
    return call<MarketBanner[]>(http.get(`${PUBLIC}/banners`))
  },

  /** Homepage section order + on/off flags, as set in the admin console. */
  async homeSections(): Promise<MarketHomeSection[]> {
    return call<MarketHomeSection[]>(http.get(`${PUBLIC}/home-sections`))
  },

  /** Listed stores, best first (homepage "Top Stores"). */
  async listStores(
    query: { page?: number; pageSize?: number } = {},
  ): Promise<{ items: MarketStore[]; meta: ListMeta }> {
    const params = new URLSearchParams()
    if (query.page) params.set('page', String(query.page))
    if (query.pageSize) params.set('pageSize', String(query.pageSize))
    const qs = params.toString()
    return callList<MarketStore>(
      http.get(`${PUBLIC}/stores${qs ? `?${qs}` : ''}`),
    )
  },

  /** Grouped global search; `q` needs 2+ characters. */
  async search(q: string, limit = 5): Promise<SearchResults> {
    const params = new URLSearchParams({ q, limit: String(limit) })
    return call<SearchResults>(http.get(`${PUBLIC}/search?${params}`))
  },

  /**
   * One page of products matching `q` (name or shelf name) — the `/search`
   * page's main list. `q` needs 2+ characters.
   */
  async searchProducts(
    q: string,
    query: { page?: number; pageSize?: number; sort?: BrowseSort } = {},
  ): Promise<{ items: MarketProduct[]; meta: ListMeta }> {
    const params = new URLSearchParams({ q })
    if (query.page) params.set('page', String(query.page))
    if (query.pageSize) params.set('pageSize', String(query.pageSize))
    if (query.sort) params.set('sort', query.sort)
    return callList<MarketProduct>(http.get(`${PUBLIC}/search/products?${params}`))
  },

  /**
   * Newest discoverable products platform-wide (homepage "Fresh Finds"), with
   * shops taking turns so one shop's upload burst cannot fill the row.
   */
  async listNewProducts(pageSize = 12): Promise<MarketProduct[]> {
    const { items } = await callList<MarketProduct>(
      http.get(`${PUBLIC}/products?pageSize=${pageSize}&mix=shops`),
    )
    return items
  },

  /**
   * The homepage category rows: one row per category (the admin's picks,
   * else the automatic ones), each up to 12 products, shops taking turns.
   */
  async homeRows(): Promise<HomeRow[]> {
    return call<HomeRow[]>(http.get(`${PUBLIC}/home-rows`))
  },

  /** One page of the same newest-first list — the `/new` listing page. */
  async newProductsPage(
    query: { page?: number; pageSize?: number } = {},
  ): Promise<{ items: MarketProduct[]; meta: ListMeta }> {
    const params = new URLSearchParams()
    if (query.page) params.set('page', String(query.page))
    if (query.pageSize) params.set('pageSize', String(query.pageSize))
    const qs = params.toString()
    return callList<MarketProduct>(
      http.get(`${PUBLIC}/products${qs ? `?${qs}` : ''}`),
    )
  },

  /** Most common category names across published stores (homepage chips). */
  async popularCategories(): Promise<PopularCategory[]> {
    return call<PopularCategory[]>(http.get(`${PUBLIC}/categories`))
  },

  /** Marketplace trust counters. */
  async stats(): Promise<PlatformStats> {
    return call<PlatformStats>(http.get(`${PUBLIC}/stats`))
  },

  /**
   * Every global-taxonomy node with something in it, biggest first — the
   * homepage category links and the set of `/c/{slug}` pages that exist.
   */
  async browsableCategories(): Promise<BrowsableCategory[]> {
    return call<BrowsableCategory[]>(http.get(`${PUBLIC}/browse`))
  },

  /** `browsableCategories`, shared — a failure is not cached, so a retry refetches. */
  browsableCategoriesShared(): Promise<BrowsableCategory[]> {
    browsableOnce ??= discoveryApi.browsableCategories().catch((error: unknown) => {
      browsableOnce = null
      throw error
    })
    return browsableOnce
  },

  /**
   * One `/c/{slug}` landing page. Throws (404) for an unknown or empty-branch
   * slug, which the page turns into a "category not found" view.
   *
   * The envelope carries `category` and `children` alongside the usual
   * `data` / `meta`, so one request renders the whole page — heading,
   * breadcrumb, child links and the product grid.
   */
  async browseCategory(
    slug: string,
    query: { page?: number; pageSize?: number; sort?: BrowseSort } = {},
  ): Promise<BrowseCategoryPage> {
    const params = new URLSearchParams()
    if (query.page) params.set('page', String(query.page))
    if (query.pageSize) params.set('pageSize', String(query.pageSize))
    if (query.sort) params.set('sort', query.sort)
    const qs = params.toString()
    const envelope = await callEnvelope<{
      data: MarketProduct[]
      meta: ListMeta
      category: BrowseCategoryPage['category']
      children: BrowseCategoryPage['children']
      storeCount: number
    }>(
      http.get(`${PUBLIC}/browse/${encodeURIComponent(slug)}${qs ? `?${qs}` : ''}`),
    )
    return {
      category: envelope.category,
      children: envelope.children,
      products: envelope.data,
      meta: envelope.meta,
      storeCount: envelope.storeCount,
    }
  },
}
