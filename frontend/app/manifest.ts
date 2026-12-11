import type { MetadataRoute } from "next";

// Next.js serves this at /manifest.webmanifest automatically.
// display: "standalone" makes Android install Around You as a real app (a
// WebAPK), which is REQUIRED for the app-icon notification badge
// (navigator.setAppBadge) to show when an alert arrives. Trade-off: on some
// devices Google Play Protect may warn during install; if that becomes a
// problem, the fallback is display: "browser" (plain shortcut, no badge).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Around You",
    short_name: "Around You",
    description:
      "Everything local, Around You — deals, markets, events, restaurants and more near you.",
    start_url: "/?pwa=1",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#000000",
    theme_color: "#0e2638",
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      {
        name: "Emergency Numbers",
        short_name: "Emergency",
        description: "St Helena Bay emergency numbers — works offline",
        url: "/emergency.html",
        icons: [{ src: "/app-icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
