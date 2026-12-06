// Homepage category rows (docs/FRONTEND_CONTEXT.md → marketplace homepage):
// which categories get an automatic row, how shops take turns inside a row,
// and the one-time move of the rows under Shop by category.
// Pure logic: `npm run test:unit`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickAutoRows } from "../../src/modules/discovery/homeRows.rules.js";
import { takeTurns } from "../../src/modules/discovery/takeTurns.js";
import {
  marketHomeSectionsSchema,
  resolveMarketHome,
  upgradeStoredSections,
  MARKET_HOME_SECTION_KEYS,
  MARKET_HOME_SETTING_VERSION,
} from "../../src/modules/marketHome/marketHome.schema.js";

const node = (name: string, slug: string, parentSlug: string | null, productCount: number) => ({
  name,
  slug,
  parentSlug,
  productCount,
  imageUrl: null,
});

// The live taxonomy counts on 6 Dec 2026 (GET /public/browse), trimmed.
const LIVE = [
  node("Books & Stationery", "books-stationery", null, 347),
  node("Books", "books", "books-stationery", 345),
  node("Fashion", "fashion", null, 312),
  node("Women", "fashion-women", "fashion", 118),
  node("Men", "fashion-men", "fashion", 87),
  node("Western", "western", "fashion", 57),
  node("Bridal & Party Wear", "bridal-party-wear", "fashion", 33),
  node("Fashion Accessories", "fashion-accessories", "fashion", 3),
  node("Electronics", "electronics", null, 28),
  node("Accessories", "electronics-accessories", "electronics", 22),
  node("Mobiles", "electronics-mobiles", "electronics", 4),
  node("Grocery & Food", "grocery-food", null, 20),
  node("Packaged Food", "grocery-food-packaged-food", "grocery-food", 12),
  node("Other", "other", null, 16),
  node("Other Products", "other-products", "other", 14),
  node("Home & Kitchen", "home-kitchen", null, 12),
  node("Kitchen", "kitchen", "home-kitchen", 6),
  node("Beauty & Personal Care", "beauty-personal-care", null, 5),
];

test("automatic rows: most specific category with 6+ products, biggest six", () => {
  assert.deepEqual(
    pickAutoRows(LIVE).map((c) => c.slug),
    [
      "books",
      "fashion-women",
      "fashion-men",
      "western",
      "bridal-party-wear",
      "electronics-accessories",
    ],
  );
});

test("a parent is never a row when a child has its own", () => {
  const slugs = pickAutoRows(LIVE).map((c) => c.slug);
  assert.ok(!slugs.includes("fashion"));
  assert.ok(!slugs.includes("books-stationery"));
});

test("Other is never a row, however big", () => {
  const big = [node("Other", "other", null, 900), node("Others", "others-2", null, 800)];
  assert.deepEqual(pickAutoRows([...LIVE, ...big]).filter((c) => /other/i.test(c.name)), []);
});

test("a parent with no big child is the row itself", () => {
  const rows = pickAutoRows([node("Toys", "toys", null, 9), node("Dolls", "dolls", "toys", 3)]);
  assert.deepEqual(rows.map((c) => c.slug), ["toys"]);
});

test("too few products → no row", () => {
  assert.deepEqual(pickAutoRows([node("Toys", "toys", null, 5)]), []);
});

const p = (id: string, shop: string) => ({ id, store: { slug: shop } });

test("shops take turns: one shop's burst cannot fill the row", () => {
  const newest = [p("1", "a"), p("2", "a"), p("3", "a"), p("4", "b"), p("5", "a"), p("6", "c")];
  assert.deepEqual(
    takeTurns(newest, 4).map((x) => x.id),
    ["1", "4", "6", "2"],
  );
});

test("with one or two shops the row is still full", () => {
  const newest = [p("1", "a"), p("2", "a"), p("3", "b"), p("4", "a"), p("5", "a")];
  assert.deepEqual(takeTurns(newest, 5).map((x) => x.id), ["1", "3", "2", "4", "5"]);
  assert.equal(takeTurns(newest, 10).length, 5);
});

test("old saved list: category rows move under Shop by category, once", () => {
  const prod = {
    sections: [
      { key: "banners", enabled: true },
      { key: "intro", enabled: true },
      { key: "popularCategories", enabled: false },
      { key: "continueShopping", enabled: true },
      { key: "shopByCategory", enabled: true, design: "tiles" },
      { key: "topStores", enabled: true, design: "story" },
      { key: "freshFinds", enabled: true },
      { key: "moreToExplore", enabled: true },
      { key: "recentlyViewed", enabled: true },
      { key: "myStores", enabled: true },
      { key: "becomeSeller", enabled: true },
    ],
  };
  const keys = resolveMarketHome(upgradeStoredSections(prod)).map((s) => s.key);
  assert.deepEqual(keys.slice(4, 8), ["shopByCategory", "moreToExplore", "topStores", "freshFinds"]);

  // Saved after the upgrade: the admin's order is kept as is.
  const saved = { ...prod, v: MARKET_HOME_SETTING_VERSION };
  const kept = resolveMarketHome(upgradeStoredSections(saved)).map((s) => s.key);
  assert.equal(kept.at(-4), "moreToExplore");
});

test("only category rows carry a category list, cleaned", () => {
  const sections = resolveMarketHome({
    sections: [
      { key: "moreToExplore", enabled: true, categories: ["books", "books", 7, "fashion-men"] },
      { key: "freshFinds", enabled: true, categories: ["books"] },
    ],
  });
  assert.deepEqual(sections.find((s) => s.key === "moreToExplore")?.categories, ["books", "fashion-men"]);
  assert.equal(sections.find((s) => s.key === "freshFinds")?.categories, undefined);

  const all = MARKET_HOME_SECTION_KEYS.map((key) => ({ key, enabled: true }));
  const bad = all.map((s) => (s.key === "freshFinds" ? { ...s, categories: ["books"] } : s));
  assert.equal(marketHomeSectionsSchema.safeParse({ sections: bad }).success, false);
  const twice = all.map((s) => (s.key === "moreToExplore" ? { ...s, categories: ["a", "a"] } : s));
  assert.equal(marketHomeSectionsSchema.safeParse({ sections: twice }).success, false);
  const good = all.map((s) => (s.key === "moreToExplore" ? { ...s, categories: ["a", "b"] } : s));
  assert.equal(marketHomeSectionsSchema.safeParse({ sections: good }).success, true);
});
