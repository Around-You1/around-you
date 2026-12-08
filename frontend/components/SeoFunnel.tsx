"use client";
import { useEffect } from "react";

function track(eventType: string, entityType?: string, searchTerm?: string) {
  try {
    const base = (process.env.NEXT_PUBLIC_BACKEND_URL || "").replace(/\/+$/, "");
    if (!base) return;
    fetch(`${base}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventType, entityType: entityType || "", searchTerm: searchTerm || "" }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* best-effort */
  }
}

// Client funnel: records the SEO page view, and the click-through into the app,
// so Local acquisition from Google is tracked. Renders the app call-to-action.
export default function SeoFunnel({ area, label }: { area?: string; label?: string }) {
  useEffect(() => {
    track("seo_page_view", area || "index", label || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = () => {
    track("seo_cta_click", area || "index", label || "");
    window.location.href = "/";
  };
  return (
    <div className="my-6 rounded-xl border-2 border-green-600 bg-green-50 p-5 text-center">
      <p className="text-lg font-semibold text-gray-900">
        See full details, contact info and exclusive local deals in the Around You app
      </p>
      <p className="mt-1 text-sm text-gray-600">Free to use — sign in as a Local with your postal code, no account needed.</p>
      <button
        type="button"
        onClick={go}
        className="mt-3 inline-block rounded-lg bg-green-600 px-6 py-3 font-semibold text-white hover:bg-green-700"
      >
        Open the Around You app
      </button>
    </div>
  );
}
