export type SeoItem = {
  name: string;
  area: string;
  province?: string;
  category: string;
  blurb: string;
  tags?: string[];
};

export const CATEGORY_LABELS: Record<string, string> = {
  restaurants: "Restaurants & Takeaways",
  marketsevents: "Markets & Events",
  attractions: "Attractions & Activities",
  retail: "Retail & Shops",
  services: "Business & Services",
  accommodation: "Accommodation & Caravan Parks",
  nonprofit: "NPOs & Charities",
};
export const CATEGORY_ORDER = [
  "restaurants", "marketsevents", "attractions", "retail", "services", "accommodation", "nonprofit",
];

export function slugify(s: string): string {
  return (s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "area";
}

const BACKEND = (process.env.NEXT_PUBLIC_BACKEND_URL || "").replace(/\/+$/, "");

// Server-side fetch of the public SEO listings, cached/revalidated hourly so the
// pages stay crawlable and fast without hammering the backend.
export async function fetchListings(): Promise<SeoItem[]> {
  if (!BACKEND) return [];
  try {
    const res = await fetch(`${BACKEND}/public/seo/listings`, { next: { revalidate: 3600 } });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.items || []) as SeoItem[];
  } catch {
    return [];
  }
}

export function areasFrom(items: SeoItem[]): { area: string; slug: string; count: number }[] {
  const m = new Map<string, number>();
  for (const it of items) {
    const a = (it.area || "").trim();
    if (!a) continue;
    m.set(a, (m.get(a) || 0) + 1);
  }
  return Array.from(m.entries())
    .map(([area, count]) => ({ area, slug: slugify(area), count }))
    .sort((a, b) => b.count - a.count || a.area.localeCompare(b.area));
}
