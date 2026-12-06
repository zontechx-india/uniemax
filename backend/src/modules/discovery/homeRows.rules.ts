import type { BrowsableCategory } from "./browse.service.js";

/**
 * Which categories get an automatic homepage row — pure logic, no I/O, so it
 * is unit-tested without a database. The why is in `homeRows.service.ts`.
 */

/** Rows the automatic mode shows. */
export const AUTO_ROWS = 6;
/** Fewest products a category needs to get an automatic row. */
export const ROW_MIN_PRODUCTS = 6;
/** Products per row. */
export const ROW_SIZE = 12;

/** "Other", "Other Products", "Others" — catch-all buckets, never a row. */
function isCatchAll(category: BrowsableCategory): boolean {
  return /^others?\b/i.test(category.name.trim());
}

/** Automatic mode: the most specific categories with enough products, biggest first. */
export function pickAutoRows(all: readonly BrowsableCategory[]): BrowsableCategory[] {
  const children = new Map<string, BrowsableCategory[]>();
  for (const category of all) {
    if (category.parentSlug === null) continue;
    const list = children.get(category.parentSlug);
    if (list) list.push(category);
    else children.set(category.parentSlug, [category]);
  }

  const picked: BrowsableCategory[] = [];
  const walk = (node: BrowsableCategory, depth: number) => {
    if (isCatchAll(node) || node.productCount < ROW_MIN_PRODUCTS) return;
    const big = (children.get(node.slug) ?? []).filter(
      (child) => !isCatchAll(child) && child.productCount >= ROW_MIN_PRODUCTS,
    );
    // The depth guard only protects against a cycle in bad data.
    if (big.length > 0 && depth < 8) big.forEach((child) => walk(child, depth + 1));
    else picked.push(node);
  };
  all.filter((category) => category.parentSlug === null).forEach((root) => walk(root, 0));

  return picked
    .sort((a, b) => b.productCount - a.productCount || a.name.localeCompare(b.name))
    .slice(0, AUTO_ROWS);
}
