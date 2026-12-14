"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HelpCircle, ChevronDown, Search } from "lucide-react";

type Audience = "local" | "guest";
interface HelpItem { q: string; a: string; audience?: Audience }
interface HelpSection { title: string; items: HelpItem[] }

// Scripted, no-AI help content. Answers reference the app's real labels so they
// stay accurate. Items with an `audience` show only for Locals or only for
// Holiday Guests; the rest show for both.
const SECTIONS: HelpSection[] = [
  {
    title: "Finding places near you",
    items: [
      {
        q: "How do I find restaurants, shops or things to do near me?",
        a: "Tap the green category tabs — Restaurants/Takeaways, Business/Services, Attractions/Activities, Retail/Shops, Markets/Events and more. Each one lists places around you. Tap More info on any card to see photos, full details and contact options.",
      },
      {
        q: "What do the different tabs mean?",
        a: "Each tab is a category: food (Restaurants/Takeaways), businesses and services, attractions and activities, shops (Retail/Shops), Real Estate, Markets/Events, and NPO/PBO charities. Tap a tab to browse that category.",
      },
      {
        q: "How do I change how far out I am looking?",
        a: "Use the radius slider (Local Partners). As a Local you can search from 10 km up to 50 km around you; Holiday Guests can go up to 150 km. Slide it wider to see places further away.",
      },
      {
        q: "What is in the Markets / Events tab?",
        a: "Local markets, fairs, fun runs, shows and events happening near you. Each one shows the date, time, place and who to contact — and a listing disappears automatically once the event is over.",
      },
      {
        q: "What is the NPO / PBO tab?",
        a: "Registered non-profit and public-benefit organisations (charities) in your area, so you can find and support local good causes.",
      },
    ],
  },
  {
    title: "Searching",
    items: [
      {
        q: "How do I search for something specific?",
        a: "Type in the Search bar at the top. You can search by name, cuisine, category or description — for example a dish or product like crayfish, Eisbein, laundry or pizza will bring up places that offer it, even if it is not in their name.",
      },
      {
        q: "Can I sort the results?",
        a: "Yes — use the Sort option near the search bar to order places, for example alphabetically.",
      },
    ],
  },
  {
    title: "Bookings and pre-orders",
    items: [
      {
        q: "How do I book or pre-order?",
        a: "Open a place with More info. If it offers bookings or pre-orders you will see the option inside. To see what you have already booked, tap Bookings / Pre-Orders I have made.",
      },
    ],
  },
  {
    title: "Stamp cards and deals",
    items: [
      {
        q: "What is a stamp card?",
        a: "Some places reward repeat visits with a digital stamp card. Tap My Stamp Cards to see yours and track your progress toward a reward.",
      },
      {
        q: "Where do I find deals?",
        a: "Look for discount tags on the listing cards, and turn on Alerts so you are first to hear about new deals and lucky-draw wins.",
      },
      {
        q: "How do I claim a deal or discount?",
        a: "Open a place that offers one and tap Redeem discount. You will get a discount code — show that code to the staff to claim your deal. Once you have redeemed, you can rate your visit.",
      },
      {
        q: "What is the lucky draw?",
        a: "From time to time we plan to run a lucky draw for Locals as a thank-you. Keep your alerts on so you are the first to know about it — and if you have won.",
      },
    ],
  },
  {
    title: "Messages and Alerts",
    items: [
      {
        q: "What is Messages and Alerts?",
        a: "It is your inbox for news, new deals, markets and lucky-draw wins from around you. Tap Messages & Alerts to read them. When something new arrives, the button blinks until you have read it.",
      },
      {
        q: "How do I turn on alerts?",
        a: "Look for the Turn on alerts prompt on your home screen. On an iPhone you first add Around You to your Home Screen (tap the Share button, then Add to Home Screen), then open it from there and tap Turn on alerts.",
      },
    ],
  },
  {
    title: "Emergency",
    items: [
      {
        q: "Where are the emergency numbers?",
        a: "Tap the red Emergency button at the top of your screen. When it opens, your location shows at the top, then the numbers — Ambulance is open first, and you tap any heading (Police, Fire, NSRI Sea Rescue, Vet) to open the others. It works even with no signal, and you can save your own contacts under My Numbers.",
      },
      {
        q: "How do I tell the ambulance exactly where I am?",
        a: "When you open Emergency, your location appears at the top as a Plus Code — a short code like 4FRVWXVQ+86 that pinpoints you to about 14 metres. Read it out to the operator, or tap Copy or WhatsApp to send it. A Plus Code works straight in Google Maps, so they can find you fast. Turn on your phone's location (GPS) for it to show, and allow location when Around You asks.",
      },
    ],
  },
  {
    title: "Directions and reviews",
    items: [
      {
        q: "How do I get directions to a place?",
        a: "Open the place with More info and open the Directions section to get a map link straight to it.",
      },
      {
        q: "How do I rate a place?",
        a: "Open a place and tap the stars to leave a rating for others to see.",
      },
      {
        q: "Can I change my rating?",
        a: "Yes — tap the stars again any time and your latest tap replaces your previous one. Each person's vote counts once.",
      },
      {
        q: "What is the My Suggestions strip?",
        a: "When you open a place, the My Suggestions strip near the top shows other nearby places that business recommends — a local tip from them to you.",
      },
    ],
  },
  {
    title: "Property",
    items: [
      {
        q: "Can I browse property for sale or to rent?",
        a: "Yes — tap the Real Estate tab to see estate agencies, agents and their property listings in the area.",
      },
    ],
  },
  {
    title: "Your stay",
    items: [
      {
        q: "How do I see my accommodation details?",
        a: "You signed in with your accommodation Access Code, so your home screen shows your stay. Scroll your accommodation card for Wi-Fi, check-in and check-out, house rules, amenities and directions.",
        audience: "guest",
      },
    ],
  },
  {
    title: "Add Around You to your phone",
    items: [
      {
        q: "How do I install the app?",
        a: "Use the install option on your home screen. On an iPhone, tap the Share button in Safari, then Add to Home Screen. Installing lets you open Around You like a normal app and see the alert badge on the icon.",
      },
      {
        q: "What is the difference between Local and Holiday Guest?",
        a: "Locals are residents exploring their own area. Holiday Guests are visitors, usually staying at an accommodation. Both can browse everything around them; Guests also get their accommodation details.",
      },
    ],
  },
  {
    title: "Signing in and out",
    items: [
      {
        q: "How do I sign out, or switch to Holiday Guest?",
        a: "Scroll to the bottom and tap Sign out. That takes you back to the start screen, where you can choose Holiday Guest, Local or Partner again.",
      },
    ],
  },
];

export default function HelpAssistant({ isLocal }: { isLocal: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);

  const audience: Audience = isLocal ? "local" : "guest";

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Forgiving match: split into words, drop a trailing "s" so plurals match
    // (e.g. "stamps" finds "stamp card"), and search the section title + Q + A.
    const words = q.split(/\s+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
    const matches = (hay: string) => words.every((w) => hay.includes(w));
    return SECTIONS.map((s) => ({
      title: s.title,
      items: s.items.filter(
        (it) => (!it.audience || it.audience === audience) && (!q || matches((s.title + " " + it.q + " " + it.a).toLowerCase())),
      ),
    })).filter((s) => s.items.length > 0);
  }, [query, audience]);

  return (
    <>
      <Button
        variant="outline"
        className="w-full gap-2 border-brand font-semibold text-red-600 hover:bg-brand/10"
        onClick={() => setOpen(true)}
      >
        <HelpCircle className="h-4 w-4" /> How can I help?
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setOpen(false)}>
          <div
            className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg bg-background shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b p-4">
              <h3 className="flex items-center gap-2 text-base font-bold">
                <HelpCircle className="h-5 w-5 text-brand" /> How can I help?
              </h3>
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setOpen(false)} aria-label="Close">✕</Button>
            </div>

            <div className="border-b p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search help, e.g. alerts, bookings, directions"
                  className="pl-9"
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">Tap a question to see the answer.</p>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {sections.length === 0 ? (
                <p className="p-4 text-center text-sm text-muted-foreground">
                  No help topics match that. Try another word, or use the Emergency Numbers button for urgent help.
                </p>
              ) : (
                sections.map((s) => (
                  <div key={s.title} className="mb-4">
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{s.title}</p>
                    <div className="space-y-1">
                      {s.items.map((it) => {
                        const isOpen = expanded === it.q;
                        return (
                          <div key={it.q} className="rounded-md border border-border/60">
                            <button
                              type="button"
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium"
                              onClick={() => setExpanded(isOpen ? null : it.q)}
                            >
                              <span>{it.q}</span>
                              <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`} />
                            </button>
                            {isOpen && <p className="px-3 pb-3 text-sm text-muted-foreground">{it.a}</p>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
