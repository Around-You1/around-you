import type { Metadata } from "next";
import Link from "next/link";
import { fetchListings, discoverAreas, CATEGORY_LABELS, CATEGORY_ORDER } from "@/lib/seo";
import SeoFunnel from "@/components/SeoFunnel";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Find Restaurants, Takeaways, Markets & Things to Do Near You",
  description:
    "Discover local restaurants, takeaways, shops, markets, attractions and services near you in South Africa — with exclusive local-only deals on the Around You app.",
  alternates: { canonical: "/discover" },
};

export default async function DiscoverIndex() {
  const items = await fetchListings();
  const areas = discoverAreas(items);
  const cats = CATEGORY_ORDER.filter((c) => items.some((i) => i.category === c));
  return (
    <main className="min-h-screen bg-white text-gray-900">
      <div className="mx-auto max-w-4xl px-4 py-8">
        <h1 className="text-3xl font-bold">Discover local places around you</h1>
        <p className="mt-2 text-gray-600">
          Browse restaurants, takeaways, markets, attractions, shops, services and places to stay near you —
          everything local, on the Around You app.
        </p>
        <SeoFunnel />
        <h2 className="mt-6 text-xl font-semibold">Browse by area</h2>
        {areas.length === 0 ? (
          <p className="mt-2 text-gray-600">Listings are loading — please check back shortly.</p>
        ) : (
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {areas.map((a) => (
              <li key={a.slug}>
                <Link
                  href={`/discover/${a.slug}`}
                  className="block rounded-lg border border-gray-200 px-4 py-3 hover:bg-gray-50"
                >
                  <span className="font-medium">{a.area}</span>
                  <span className="ml-2 text-sm text-gray-500">
                    {a.count > 0 ? `${a.count} place${a.count === 1 ? "" : "s"}` : "St Helena Bay area"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <h2 className="mt-8 text-xl font-semibold">What you&apos;ll find</h2>
        <p className="mt-2 text-gray-700">{cats.map((c) => CATEGORY_LABELS[c]).join(" · ")}</p>
      </div>
    </main>
  );
}
