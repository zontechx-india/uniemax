import { getSections } from "../marketHome/marketHome.service.js";
import { CATEGORY_ROWS_KEY } from "../marketHome/marketHome.schema.js";
import {
  categoryRowProducts,
  listBrowsableCategories,
  type BrowsableCategory,
} from "./browse.service.js";
import { pickAutoRows, ROW_SIZE } from "./homeRows.rules.js";

/**
 * **Category rows** — the homepage's main product feed (`GET
 * /public/home-rows`): one row per category, each from every shop.
 *
 * ## Which categories (automatic mode)
 *
 * The most specific category that has enough products. Walking down from
 * each top-level category: if any child has `ROW_MIN_PRODUCTS` or more, the
 * children that do replace the parent (and the walk goes on below them);
 * otherwise the category itself is the row. So "Fashion" never becomes one
 * row mixing men's and women's clothes while "Men" and "Women" each have
 * enough for their own. "Other" categories are never a row: they are not a
 * kind of product anyone shops for. The biggest `AUTO_ROWS` win.
 *
 * ## Admin mode
 *
 * When the admin has picked categories (Homepage sections → Category rows),
 * those rows are shown in that order instead. A picked category with nothing
 * in it today is skipped; if all of them are, the automatic rows are used.
 *
 * ## Inside a row
 *
 * Newest first, shops taking turns (`takeTurns`).
 */

/** The answer is the same for every visitor; it changes slowly. */
const CACHE_TTL_MS = 60_000;
let cache: { key: string; data: HomeRow[]; expiresAt: number } | null = null;

export interface HomeRow {
  name: string;
  slug: string;
  /** The parent category's name ("Fashion" above "Women"); `null` for a top-level one. */
  parentName: string | null;
  productCount: number;
  products: NonNullable<Awaited<ReturnType<typeof categoryRowProducts>>>;
}

export async function listHomeRows(): Promise<HomeRow[]> {
  const sections = await getSections();
  const chosen = sections.find((s) => s.key === CATEGORY_ROWS_KEY)?.categories ?? [];

  const key = chosen.join(",");
  const now = Date.now();
  if (cache && cache.key === key && cache.expiresAt > now) return cache.data;

  const all = await listBrowsableCategories();
  const bySlug = new Map(all.map((category) => [category.slug, category]));

  const fromAdmin = chosen
    .map((slug) => bySlug.get(slug))
    .filter((category): category is BrowsableCategory => category !== undefined);
  const categories = fromAdmin.length > 0 ? fromAdmin : pickAutoRows(all);

  const rows = await Promise.all(
    categories.map(async (category): Promise<HomeRow | null> => {
      const products = await categoryRowProducts(category.slug, ROW_SIZE);
      if (!products || products.length === 0) return null;
      return {
        name: category.name,
        slug: category.slug,
        parentName: category.parentSlug
          ? (bySlug.get(category.parentSlug)?.name ?? null)
          : null,
        productCount: category.productCount,
        products,
      };
    }),
  );

  const data = rows.filter((row): row is HomeRow => row !== null);
  cache = { key, data, expiresAt: now + CACHE_TTL_MS };
  return data;
}
