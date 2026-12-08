import type { MetadataRoute } from "next";
import { fetchListings, discoverAreas } from "@/lib/seo";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = "https://aroundyou.co.za";
  const now = new Date();
  const urls: MetadataRoute.Sitemap = [
    { url: `${base}/`, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/discover`, lastModified: now, changeFrequency: "daily", priority: 0.9 },
    { url: `${base}/how-it-works`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
  ];
  try {
    const areas = discoverAreas(await fetchListings());
    for (const a of areas) {
      urls.push({ url: `${base}/discover/${a.slug}`, lastModified: now, changeFrequency: "daily", priority: 0.8 });
    }
  } catch {
    /* sitemap still returns the static URLs */
  }
  return urls;
}
