"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HelpCircle, Send, X } from "lucide-react";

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

type ChatMsg = { from: "bot" | "user"; text: string };

const HELP_WELCOME =
  "Hi! \u{1F44B} I’m the Around You helper. Tap a question below, or type a word like \"stamps\", \"deals\" or \"alerts\" and I’ll find the answer.";

export default function HelpAssistant({ isLocal }: { isLocal: boolean }) {
  const audience: Audience = isLocal ? "local" : "guest";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Flatten the scripted FAQ for this audience.
  const items = useMemo(() => {
    const out: { q: string; a: string; section: string }[] = [];
    for (const s of SECTIONS)
      for (const it of s.items)
        if (!it.audience || it.audience === audience) out.push({ q: it.q, a: it.a, section: s.title });
    return out;
  }, [audience]);

  // Quick-reply chips: matches while typing (forgiving: plurals + section titles),
  // otherwise one question per topic as a starter menu.
  const chips = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const seen = new Set<string>();
      const menu: typeof items = [];
      for (const it of items) if (!seen.has(it.section)) { seen.add(it.section); menu.push(it); }
      return menu;
    }
    const words = q.split(/\s+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
    const matches = (hay: string) => words.every((w) => hay.includes(w));
    return items.filter((it) => matches((it.section + " " + it.q + " " + it.a).toLowerCase())).slice(0, 8);
  }, [query, items]);

  useEffect(() => {
    if (open) { setMessages([{ from: "bot", text: HELP_WELCOME }]); setQuery(""); }
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const ask = (it: { q: string; a: string }) => {
    setMessages((m) => [...m, { from: "user", text: it.q }, { from: "bot", text: it.a }]);
    setQuery("");
  };
  const send = () => {
    const q = query.trim();
    if (!q) return;
    if (chips.length >= 1) { ask(chips[0]); return; }
    setMessages((m) => [
      ...m,
      { from: "user", text: q },
      { from: "bot", text: "Sorry, I don’t have that one yet. Try a word like \"deals\", \"stamps\" or \"alerts\" — or tap the red Emergency button for urgent help." },
    ]);
    setQuery("");
  };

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
        <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" onClick={() => setOpen(false)}>
          <div
            className="flex h-[88vh] sm:h-[600px] w-full sm:max-w-md flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-background shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 bg-brand px-4 py-3 text-brand-foreground">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20">
                  <HelpCircle className="h-5 w-5" />
                </div>
                <div className="leading-tight">
                  <p className="text-sm font-bold">Around You Helper</p>
                  <p className="text-[11px] opacity-90">Here to help &middot; tap a question</p>
                </div>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-1">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-2">
              {messages.map((m, i) => (
                <div key={i} className={`flex ${m.from === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${
                      m.from === "user"
                        ? "rounded-br-sm bg-brand text-brand-foreground"
                        : "rounded-bl-sm bg-black/5 text-foreground dark:bg-white/10"
                    }`}
                  >
                    {m.text}
                  </div>
                </div>
              ))}

              {!query.trim() && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {chips.map((it) => (
                    <button
                      key={it.q}
                      type="button"
                      onClick={() => ask(it)}
                      className="rounded-xl border border-brand/40 bg-brand/5 px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-brand/15"
                    >
                      {it.q}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Live suggestions directly above the input while typing */}
            {query.trim() && (
              <div className="max-h-44 overflow-y-auto border-t p-2">
                {chips.length === 0 ? (
                  <p className="px-1 py-2 text-xs text-muted-foreground">
                    No match for &ldquo;{query.trim()}&rdquo; &mdash; try another word, or tap send.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {chips.map((it) => (
                      <button
                        key={it.q}
                        type="button"
                        onClick={() => ask(it)}
                        className="block w-full rounded-lg px-3 py-2 text-left text-sm text-foreground hover:bg-brand/10"
                      >
                        {it.q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="border-t p-2">
              <div className="relative">
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") send(); }}
                  placeholder="Type a word, e.g. stamps, deals, alerts…"
                  className="pr-11"
                />
                <button
                  type="button"
                  onClick={send}
                  aria-label="Send"
                  disabled={!query.trim()}
                  className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-brand text-brand-foreground disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
