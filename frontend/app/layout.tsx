import type { Metadata, Viewport } from "next";
import "./globals.css";
import "@/lib/mobile.css";
import { Providers } from "./providers";
import ThemeToggle from "@/components/ThemeToggle";

export const metadata: Metadata = {
  metadataBase: new URL("https://aroundyou.co.za"),
  title: {
    default: "Around You — Find Restaurants, Takeaways, Markets & Things to Do Near You",
    template: "%s | Around You",
  },
  description:
    "Discover local restaurants, takeaways, shops, markets, attractions and services near you in South Africa — with exclusive local-only deals on the Around You app.",
  applicationName: "Around You",
  verification: { google: "NsaP4MukRh1h7QmdQeMekYiFaAijbvSDF5YAtLHxEd4" },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Around You" },
  icons: {
    icon: "/app-icon-512.png",
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0e2638",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "(function(){try{var t=localStorage.getItem('theme')||'dark';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;if(d){r.classList.add('dark')}else{r.classList.remove('dark')}}catch(e){document.documentElement.classList.add('dark')}})();" }} />
        <script dangerouslySetInnerHTML={{ __html: "if('serviceWorker' in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})}" }} />
        {/* Atkinson Hyperlegible — a high-legibility typeface (Braille Institute)
            used for the Emergency Plus Code so older / low-vision users can read it. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:wght@400&display=swap" />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <Providers>{children}</Providers>
        <div className="fixed bottom-4 right-4 z-[9998]">
          <ThemeToggle className="shadow-md bg-background/80 backdrop-blur" />
        </div>
      </body>
    </html>
  );
}
