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

// --- Area-name normalisation -------------------------------------------------
// Partners/reps type an area many ways ("Saint Helena Bay", "St Helena bay",
// "SHB"). normKey folds casing, punctuation and Saint/St so those already
// collapse; AREA_ABBREV expands known nicknames/abbreviations to the full name.
function normKey(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\bsaint\b/g, "st")
    .replace(/\s+/g, " ")
    .trim();
}
const AREA_ABBREV: Record<string, string> = {
  "shb": "st helena bay",
  "s h b": "st helena bay",
  "st helena": "st helena bay",
  "helena bay": "st helena bay",
  "britania bay": "britannia bay",
  "brittania bay": "britannia bay",
  "shelly point": "shelley point",
  "stompneusbaai": "stompneus bay",
  "stompneus baai": "stompneus bay",
  "steenberg s cove": "steenbergs cove",
  "steenbergscove": "steenbergs cove",
};
// Display overrides where plain title-case would be wrong (add as needed).
const AREA_DISPLAY: Record<string, string> = {};
function titleCase(k: string): string {
  return k.split(" ").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
// Every spelling/casing/abbreviation of an area folds into one canonical name,
// so all variants share a single /discover/<area> page (concentrating SEO).
export function canonicalArea(raw: string): string {
  let k = normKey(raw);
  if (!k) return (raw || "").trim();
  if (AREA_ABBREV[k]) k = AREA_ABBREV[k];
  return AREA_DISPLAY[k] || titleCase(k);
}

const BACKEND = (process.env.NEXT_PUBLIC_BACKEND_URL || "").replace(/\/+$/, "");

// Server-side fetch of the public SEO listings, revalidated hourly.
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
  const m = new Map<string, { area: string; slug: string; count: number }>();
  for (const it of items) {
    const name = canonicalArea(it.area);
    if (!name) continue;
    const slug = slugify(name);
    const cur = m.get(slug) || { area: name, slug, count: 0 };
    cur.count++;
    m.set(slug, cur);
  }
  return Array.from(m.values()).sort((a, b) => b.count - a.count || a.area.localeCompare(b.area));
}

// --- Greater St Helena Bay region --------------------------------------------
// The bay is a cluster of sub-areas. Each of these gets its own /discover page
// even before it has dedicated listings, so a search like "restaurants in
// Shelley Point" can surface Around You; each sub-area page also shows the wider
// St Helena Bay catalogue (see areaListings) so it is useful, never empty.
// Names here MUST equal what canonicalArea() returns.
export const SHB_HUB = "St Helena Bay";
export const SHB_SUBAREAS = [
  "Shelley Point", "Stompneus Bay", "Britannia Bay", "Laingville",
  "Golden Mile", "Sandy Point", "Steenbergs Cove", "Da Gama Bay",
];
export function isShbArea(name: string): boolean {
  return name === SHB_HUB || SHB_SUBAREAS.includes(name);
}

export type AreaEntry = { area: string; slug: string; count: number };

// Areas to list on /discover and in the sitemap: every area that actually has
// listings, PLUS the full St Helena Bay region (hub + sub-areas) even at zero
// listings — so those pages exist for search engines regardless of the backend.
export function discoverAreas(items: SeoItem[]): AreaEntry[] {
  const bySlug = new Map<string, AreaEntry>();
  for (const a of areasFrom(items)) bySlug.set(a.slug, a);
  for (const name of [SHB_HUB, ...SHB_SUBAREAS]) {
    const slug = slugify(name);
    if (!bySlug.has(slug)) bySlug.set(slug, { area: name, slug, count: 0 });
  }
  return Array.from(bySlug.values()).sort((a, b) => b.count - a.count || a.area.localeCompare(b.area));
}

// Listings for an area page: the area's own listings (direct), plus — for any
// St Helena Bay sub-area or the hub — the rest of the St Helena Bay region as
// "nearby", so a sub-area page is never thin.
export function areaListings(items: SeoItem[], areaSlug: string): { direct: SeoItem[]; nearby: SeoItem[] } {
  const direct = items.filter((i) => slugify(canonicalArea(i.area)) === areaSlug);
  const entry = discoverAreas(items).find((a) => a.slug === areaSlug);
  let nearby: SeoItem[] = [];
  if (entry && isShbArea(entry.area)) {
    const directSet = new Set(direct);
    nearby = items.filter((i) => isShbArea(canonicalArea(i.area)) && !directSet.has(i));
  }
  return { direct, nearby };
}
