import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/discover", "/how-it-works", "/terms"],
        disallow: [
          "/admin", "/admin-dashboard", "/admin-analytics", "/admin-login",
          "/local-dashboard", "/guest-dashboard", "/partner-dashboard",
          "/acc-dashboard", "/acc-login", "/rep-login", "/rep-onboarding",
          "/portal", "/onboarding", "/estate", "/estate-preview", "/apply",
          "/councillor", "/view", "/access", "/dashboard",
        ],
      },
    ],
    sitemap: "https://aroundyou.co.za/sitemap.xml",
  };
}
