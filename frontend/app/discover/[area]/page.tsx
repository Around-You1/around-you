import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  fetchListings, discoverAreas, areaListings, isShbArea, SHB_HUB,
  CATEGORY_LABELS, CATEGORY_ORDER, type SeoItem,
} from "@/lib/seo";
import SeoFunnel from "@/components/SeoFunnel";

export const revalidate = 3600;

async function load(areaSlug: string) {
  const items = await fetchListings();
  const match = discoverAreas(items).find((a) => a.slug === areaSlug);
  const areaName = match?.area || "";
  const { direct, nearby } = areaListings(items, areaSlug);
  return { areaName, direct, nearby };
}

export async function generateMetadata({ params }: { params: { area: string } }): Promise<Metadata> {
  const { areaName, direct, nearby } = await load(params.area);
  if (!areaName) return { title: "Area not found" };
  const shown = [...direct, ...nearby];
  const cats = CATEGORY_ORDER.filter((c) => shown.some((i) => i.category === c)).map((c) => CATEGORY_LABELS[c]);
  const catText = cats.length
    ? cats.slice(0, 4).join(", ").toLowerCase()
    : "restaurants, takeaways, markets and things to do";
  return {
    title: `Restaurants, Takeaways, Markets & Things to Do in ${areaName}`,
    description: `Find ${catText} and more in ${areaName} on Around You — local places with exclusive deals.`,
    alternates: { canonical: `/discover/${params.area}` },
  };
}

function Listings({ items, suffix }: { items: SeoItem[]; suffix: string }) {
  const byCat: Record<string, SeoItem[]> = {};
  for (const it of items) (byCat[it.category] ||= []).push(it);
  const cats = CATEGORY_ORDER.filter((c) => byCat[c]?.length);
  return (
    <>
      {cats.map((c) => (
        <section key={c} className="mt-8">
          <h2 className="text-2xl font-semibold">{CATEGORY_LABELS[c]} {suffix}</h2>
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
    </>
  );
}

export default async function AreaPage({ params }: { params: { area: string } }) {
  const { areaName, direct, nearby } = await load(params.area);
  if (!areaName) notFound();
  const shown = [...direct, ...nearby];
  const isSub = isShbArea(areaName) && areaName !== SHB_HUB;
  const directCats = CATEGORY_ORDER
    .filter((c) => direct.some((i) => i.category === c))
    .map((c) => CATEGORY_LABELS[c].toLowerCase());

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `Local places in ${areaName}`,
    itemListElement: shown.slice(0, 100).map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name })),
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
          {isSub ? `${areaName} is part of the St Helena Bay area on South Africa's Cape West Coast. ` : ""}
          {direct.length > 0
            ? `Everything local in ${areaName} — ${directCats.join(", ")}. `
            : `Discover local places in and around ${areaName}. `}
          See full details and local-only deals in the Around You app.
        </p>
        <SeoFunnel area={areaName} label={`area:${areaName}`} />

        {direct.length > 0 && <Listings items={direct} suffix={`in ${areaName}`} />}

        {nearby.length > 0 && (
          <>
            <h2 className="mt-10 text-xl font-semibold">More places around St Helena Bay</h2>
            <p className="mt-1 text-gray-600">Nearby spots across the St Helena Bay area.</p>
            <Listings items={nearby} suffix="nearby" />
          </>
        )}

        <SeoFunnel area={areaName} label={`area-bottom:${areaName}`} />
      </div>
    </main>
  );
}
