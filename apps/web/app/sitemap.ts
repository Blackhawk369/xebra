import type { MetadataRoute } from "next";
import { getDocs } from "../lib/seo/live";
import { isIndexedRoute } from "../lib/seo/routes";
import { CONTENT_UPDATED, absoluteUrl } from "../lib/site";

/** Every page offered to search engines. Re-read hourly, as a Stellar route can go live between deploys. */
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const docs = await getDocs();
  // Pages with their own screens rather than a written document.
  const screens: MetadataRoute.Sitemap = ["/near-intents", "/sui", "/transfers"].map((path) => ({
    url: absoluteUrl(path),
    lastModified: CONTENT_UPDATED,
    changeFrequency: "weekly",
    priority: 0.6,
  }));
  // The terms and privacy pages: rarely changed, rarely the page anyone searches for.
  const legal: MetadataRoute.Sitemap = ["/terms", "/privacy"].map((path) => ({
    url: absoluteUrl(path),
    lastModified: "2026-12-14",
    changeFrequency: "yearly",
    priority: 0.2,
  }));
  const indexed = docs.filter((d) => !d.route || isIndexedRoute(d.route));
  const written: MetadataRoute.Sitemap = indexed.map((d) => ({
    url: absoluteUrl(d.path),
    lastModified: CONTENT_UPDATED,
    changeFrequency: d.section === "routes" ? "weekly" : "monthly",
    priority: d.path === "/" ? 1 : d.section === "routes" ? 0.7 : 0.8,
  }));
  return [...written, ...screens, ...legal];
}
