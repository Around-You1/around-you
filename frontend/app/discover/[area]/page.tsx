import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { fetchListings, areasFrom, slugify, canonicalArea, CATEGORY_LABELS, CATEGORY_ORDER, type SeoItem } from "@/lib/seo";
import SeoFunnel from "@/components/SeoFunnel";

export const revalidate = 3600;

async function load(areaSlug: string) {
  const items = await fetchListings();
  const areas = areasFrom(items);
  const match = areas.find((a) => a.slug === areaSlug);
  const areaName = match?.area || "";
  const inArea = items.filter((i) => slugify(canonicalArea(i.area)) === areaSlug);
  return { areaName, inArea };
}

export async function generateMetadata({ params }: { params: { area: string } }): Promise<Metadata> {
  const { areaName, inArea } = await load(params.area);
  if (!areaName) return { title: "Area not found" };
  const cats = CATEGORY_ORDER.filter((c) => inArea.some((i) => i.category === c)).map((c) => CATEGORY_LABELS[c]);
  return {
    title: `Restaurants, Takeaways, Markets & Things to Do in ${areaName}`,
    description: `Find ${cats.slice(0, 4).join(", ").toLowerCase()} and more in ${areaName} on Around You — ${inArea.length} local places with exclusive deals.`,
    alternates: { canonical: `/discover/${params.area}` },
  };
}

export default async function AreaPage({ params }: { params: { area: string } }) {
  const { areaName, inArea } = await load(params.area);
  if (!areaName) notFound();
  const byCat: Record<string, SeoItem[]> = {};
  for (const it of inArea) (byCat[it.category] ||= []).push(it);
  const cats = CATEGORY_ORDER.filter((c) => byCat[c]?.length);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `Local places in ${areaName}`,
    itemListElement: inArea.slice(0, 100).map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name })),
  };

  return (
    <main className="min-h-screen bg-white text-gray-900">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-sm">
          <Link href="/discover" className="text-green-700 hover:underline">← All areas</Link>
        </p>
        <h1 className="mt-2 text-3xl font-bold">{areaName}: restaurants, takeaways, markets &amp; more</h1>
        <p className="mt-2 text-gray-600">
          Everything local in {areaName} — {cats.map((c) => CATEGORY_LABELS[c].toLowerCase()).join(", ")}.
          See full details and local-only deals in the Around You app.
        </p>
        <SeoFunnel area={areaName} label={`area:${areaName}`} />
        {cats.map((c) => (
          <section key={c} className="mt-8">
            <h2 className="text-2xl font-semibold">{CATEGORY_LABELS[c]} in {areaName}</h2>
            <div className="mt-3 space-y-4">
              {byCat[c].map((it, idx) => (
                <article key={it.name + idx} className="rounded-lg border border-gray-200 p-4">
                  <h3 className="text-lg font-semibold">{it.name}</h3>
                  {it.blurb && <p className="mt-1 text-gray-700">{it.blurb}</p>}
                  {it.tags && it.tags.length > 0 && (
                    <p className="mt-2 text-sm text-gray-500">{it.tags.join(" · ")}</p>
                  )}
                </article>
              ))}
            </div>
          </section>
        ))}
        <SeoFunnel area={areaName} label={`area-bottom:${areaName}`} />
      </div>
    </main>
  );
}
