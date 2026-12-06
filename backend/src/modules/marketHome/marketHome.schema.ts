import { z } from "zod";

/**
 * The marketplace homepage (`/`) as a list of sections the platform team can
 * reorder and switch on or off from the admin console — the platform's twin of
 * a seller's Store Builder (`stores.schema.ts` → `HOMEPAGE_SECTION_KEYS`).
 *
 * The header and the footer are not sections: they are always at the top and
 * the bottom, so they are not in this list at all.
 *
 * Order here is the platform default — what `/` shows before an admin has
 * saved anything. Keep it in step with `MARKET_HOME_SECTIONS` in the
 * frontend's `features/discovery/marketHomeSections.ts`.
 */
export const MARKET_HOME_SECTION_KEYS = [
  "banners",
  "intro",
  "popularCategories",
  "continueShopping",
  "topStores",
  "shopByCategory",
  "moreToExplore",
  "freshFinds",
  "recentlyViewed",
  "myStores",
  "becomeSeller",
] as const;

export type MarketHomeSectionKey = (typeof MARKET_HOME_SECTION_KEYS)[number];

/**
 * Sections that can move but never be switched off. `intro` holds the page's
 * only `<h1>` — hiding it would cost the homepage its main heading.
 */
export const ALWAYS_ON_SECTIONS: readonly MarketHomeSectionKey[] = ["intro"];

/**
 * Sections that start switched off — in the default list, and when a saved
 * list predates them. `popularCategories` was split out of the welcome bar
 * (its two chip rows cost too much of a phone screen) and stays hidden until
 * it gets a new design; an admin can still turn it on.
 */
export const DEFAULT_OFF_SECTIONS: readonly MarketHomeSectionKey[] = [
  "popularCategories",
];

/**
 * Sections an admin can draw in more than one way, and the designs each
 * offers — the first is the default. Keep in step with
 * `MARKET_HOME_SECTION_DESIGNS` in the frontend.
 */
export const SECTION_DESIGNS: Partial<
  Record<MarketHomeSectionKey, readonly string[]>
> = {
  topStores: ["list", "cards", "grid", "story"],
  shopByCategory: ["tiles", "circles", "chips"],
};

/**
 * `moreToExplore` is the **category rows** section (the key predates the
 * name): one product row per category. It alone carries `categories` — the
 * global-category slugs the admin picked, in row order. Empty or missing =
 * automatic (see `discovery/homeRows.service.ts`).
 */
export const CATEGORY_ROWS_KEY = "moreToExplore" satisfies MarketHomeSectionKey;

/** Most rows an admin can pick. Automatic mode shows fewer (`AUTO_ROWS`). */
export const CATEGORY_ROWS_MAX = 12;

export interface MarketHomeSection {
  key: MarketHomeSectionKey;
  enabled: boolean;
  /** Only on sections listed in `SECTION_DESIGNS`. */
  design?: string;
  /** Only on `CATEGORY_ROWS_KEY`: picked category slugs, in order. */
  categories?: string[];
}

/**
 * Version of the stored list. A stored list without it was saved before
 * category rows existed: on read it is upgraded once by moving the rows
 * directly under Shop by category (`upgradeStoredSections`). The next admin
 * save writes this version, and from then on the admin's order is kept.
 */
export const MARKET_HOME_SETTING_VERSION = 2;

/** `PlatformSetting.key` the list is stored under. */
export const MARKET_HOME_SETTING_KEY = "marketHomeSections";

/**
 * PUT body: the FULL ordered list — every key exactly once. A reorder and a
 * toggle are the same write (replace the list), as in the Store Builder.
 */
export const marketHomeSectionsSchema = z
  .object({
    sections: z
      .array(
        z.object({
          key: z.enum(MARKET_HOME_SECTION_KEYS),
          enabled: z.boolean(),
          design: z.string().max(32).optional(),
          categories: z
            .array(z.string().trim().min(1).max(120))
            .max(CATEGORY_ROWS_MAX)
            .optional(),
        }),
      )
      .length(MARKET_HOME_SECTION_KEYS.length),
  })
  .superRefine((val, ctx) => {
    const keys = new Set(val.sections.map((s) => s.key));
    if (keys.size !== val.sections.length) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: "A section is listed more than once",
      });
    }
    val.sections.forEach((s, i) => {
      if (s.categories !== undefined) {
        if (s.key !== CATEGORY_ROWS_KEY) {
          ctx.addIssue({
            code: "custom",
            path: ["sections", i, "categories"],
            message: "Only category rows take a category list",
          });
        } else if (new Set(s.categories).size !== s.categories.length) {
          ctx.addIssue({
            code: "custom",
            path: ["sections", i, "categories"],
            message: "A category is picked more than once",
          });
        }
      }
      if (s.design === undefined) return;
      if (!SECTION_DESIGNS[s.key]?.includes(s.design)) {
        ctx.addIssue({
          code: "custom",
          path: ["sections", i, "design"],
          message: `"${s.design}" is not a design for this section`,
        });
      }
    });
  });

export type MarketHomeSectionsInput = z.infer<typeof marketHomeSectionsSchema>;

/**
 * Normalise the stored JSON into a complete, ordered list:
 *   - null / garbage → default order, all on except `DEFAULT_OFF_SECTIONS`
 *   - unknown keys (a retired section) are dropped
 *   - a key missing from the stored list (a section added since the last
 *     save) is inserted where the default order puts it, switched on unless
 *     it is in `DEFAULT_OFF_SECTIONS`
 *   - an always-on section is on whatever the stored flag says
 *   - a section with designs always carries one (an unknown or missing
 *     design falls back to its default); other sections carry none
 */
export function resolveMarketHome(raw: unknown): MarketHomeSection[] {
  const stored =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as { sections?: unknown }).sections
      : undefined;

  const seen = new Set<MarketHomeSectionKey>();
  // `design` stays raw here; the final pass keeps it only when it is valid.
  const out: {
    key: MarketHomeSectionKey;
    enabled: boolean;
    design?: unknown;
    categories?: unknown;
  }[] = [];
  if (Array.isArray(stored)) {
    for (const item of stored) {
      const key = (item as { key?: unknown } | null)?.key;
      if (
        typeof key !== "string" ||
        !(MARKET_HOME_SECTION_KEYS as readonly string[]).includes(key) ||
        seen.has(key as MarketHomeSectionKey)
      ) {
        continue;
      }
      seen.add(key as MarketHomeSectionKey);
      out.push({
        key: key as MarketHomeSectionKey,
        enabled: (item as { enabled?: unknown }).enabled !== false,
        design: (item as { design?: unknown }).design,
        categories: (item as { categories?: unknown }).categories,
      });
    }
  }

  for (const key of MARKET_HOME_SECTION_KEYS) {
    if (seen.has(key)) continue;
    const canonical = MARKET_HOME_SECTION_KEYS.indexOf(key);
    const at = out.findIndex(
      (s) => MARKET_HOME_SECTION_KEYS.indexOf(s.key) > canonical,
    );
    const entry = { key, enabled: !DEFAULT_OFF_SECTIONS.includes(key) };
    if (at === -1) out.push(entry);
    else out.splice(at, 0, entry);
  }

  return out.map(({ key, enabled, design, categories }) => {
    const section: MarketHomeSection = {
      key,
      enabled: enabled || ALWAYS_ON_SECTIONS.includes(key),
    };
    const designs = SECTION_DESIGNS[key];
    const fallback = designs?.[0];
    if (designs && fallback) {
      section.design =
        typeof design === "string" && designs.includes(design) ? design : fallback;
    }
    if (key === CATEGORY_ROWS_KEY) section.categories = cleanSlugs(categories);
    return section;
  });
}

/** A stored slug list, cleaned: strings only, no repeats, at most the max. */
function cleanSlugs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !item.trim() || out.includes(item)) continue;
    out.push(item);
    if (out.length === CATEGORY_ROWS_MAX) break;
  }
  return out;
}

/**
 * One-time upgrade of a list saved before `MARKET_HOME_SETTING_VERSION` 2:
 * the category rows move to directly under Shop by category, so a visitor
 * meets products sorted by kind before anything else. Everything else keeps
 * the admin's order. Run on READ only — never on an admin's save, or the
 * admin could not move the rows anywhere else.
 */
export function upgradeStoredSections(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const value = raw as { v?: unknown; sections?: unknown };
  if (value.v === MARKET_HOME_SETTING_VERSION || !Array.isArray(value.sections)) {
    return raw;
  }
  const keyOf = (item: unknown) => (item as { key?: unknown } | null)?.key;
  const sections = [...value.sections];
  const rowsAt = sections.findIndex((item) => keyOf(item) === CATEGORY_ROWS_KEY);
  if (rowsAt === -1) return raw;
  const [rows] = sections.splice(rowsAt, 1);
  const shopAt = sections.findIndex((item) => keyOf(item) === "shopByCategory");
  sections.splice(shopAt === -1 ? rowsAt : shopAt + 1, 0, rows);
  return { ...value, sections };
}
