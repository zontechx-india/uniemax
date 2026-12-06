import type { FastifyPluginAsync } from "fastify";
import * as controller from "./discovery.controller.js";

/**
 * Marketplace discovery — anonymous, read-only, platform-wide.
 * Mounted at /api/v1/public (alongside /public/stores).
 */
export const publicDiscoveryRoutes: FastifyPluginAsync = async (app) => {
  app.get("/search", controller.search);
  app.get("/search/products", controller.searchProducts);
  app.get("/products", controller.newProducts);
  // Homepage category rows — one product row per category, shops take turns.
  app.get("/home-rows", controller.homeRows);
  app.get("/categories", controller.popularCategories);
  app.get("/stats", controller.stats);
  // Global category landing pages (`/c/{slug}`) — the taxonomy-wide browse
  // surface. `/browse` (the browsable set) is static and so cannot be
  // swallowed by `/browse/:slug`.
  app.get("/browse", controller.browsableCategories);
  app.get("/browse/:slug", controller.browseCategory);
};
