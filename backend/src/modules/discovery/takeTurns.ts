/**
 * **Shops take turns** — the order the homepage product rows use.
 *
 * A row sorted only by "newest" belongs to whichever shop uploaded last: one
 * seller adding forty listings in an afternoon fills every slot, and every
 * other shop in the category disappears from the homepage. So a row is
 * filled in rounds: the newest product of each shop first (shops in the
 * order their newest product appeared), then the second newest of each shop,
 * and so on, until the row is full.
 *
 * There is no hard per-shop cap: a category with one or two shops (Books
 * today) still gets a full row; it just repeats those shops.
 *
 * `products` must already be newest first. Pure function — no I/O.
 */
export function takeTurns<T extends { store: { slug: string } }>(
  products: readonly T[],
  limit: number,
): T[] {
  const byShop = new Map<string, T[]>();
  for (const product of products) {
    const queue = byShop.get(product.store.slug);
    if (queue) queue.push(product);
    else byShop.set(product.store.slug, [product]);
  }

  const queues = [...byShop.values()];
  const out: T[] = [];
  for (let round = 0; out.length < limit; round += 1) {
    let added = false;
    for (const queue of queues) {
      const next = queue[round];
      if (!next) continue;
      out.push(next);
      added = true;
      if (out.length === limit) break;
    }
    if (!added) break;
  }
  return out;
}

/**
 * How many newest products to read before taking turns. Enough that a row of
 * 12 reaches past one shop's upload burst, small enough to stay one cheap
 * indexed query.
 */
export const TURNS_POOL = 60;
