import { useState, useEffect, useRef, Children, isValidElement } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Slider } from "@/components/ui/slider";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Phone, ExternalLink, Tag, ChevronDown, ChevronLeft, ChevronRight, Search, Mic, Eye, EyeOff, MapPin, Navigation, Globe, Instagram, Twitter, Youtube, Music, Star, Bell } from "lucide-react";
import AddressDropdown from "../components/AddressDropdown";
import DirectionsDropdown from "../components/DirectionsDropdown";
import AddressDirectionsButton from "../components/AddressDirectionsButton";
import WhatsAppButton from "../components/WhatsAppButton";
import { getAuthenticatedBackend } from "../lib/backend";
import { enablePushNotifications, isPushEnabled, getPushContext, type PushContext } from "../lib/push";
import { ToastAction } from "@/components/ui/toast";
import { signOut } from "../lib/auth";
import { getCurrentPosition } from "../lib/geolocation";
import { useToast } from "@/components/ui/use-toast";
import { useSwipe } from "../lib/useSwipe";
import ImageCarousel from "../components/ImageCarousel";
import BrandLoading from "./BrandLoading";
import RestaurantPreOrder from "../components/RestaurantPreOrder";
import { BOOKINGS_ENABLED, bookingsEnabledFor, BOOKINGS_ANY_ENABLED } from "../lib/features";
import { useTutorial } from "../components/tutorial/TutorialProvider";
import WifiConnect from "../components/WifiConnect";
import SupportBadge from "../components/SupportBadge";
import { EstateAgenciesBrowse } from "../components/EstatePublic";
import SwipeIndicator from "../components/SwipeIndicator";
import type { Accommodation } from "~backend/accommodation/types";
import type { Restaurant } from "~backend/restaurant/types";
import type { ServiceData } from "~backend/service/types";
import type { AttractionData } from "~backend/attraction/types";
import AppLogo from "../components/AppLogo";
import AppInstallButtons from "../components/AppInstallButtons";
import AccommodationForm from "../components/AccommodationForm";
import SuggestionsBanner from "../components/SuggestionsBanner";
import EmergencyButton from "../components/EmergencyButton";
import { clearUnreadAlert } from "@/lib/alertFlag";
import HelpAssistant from "../components/HelpAssistant";
import SuggestionsManager from "../components/SuggestionsManager";

const FALLBACK = "The company has opted not to make this information visible.";

// SHOW_OPTED_OUT is a standby switch. When false (default), a section the partner
// left empty is HIDDEN entirely on the Guest/Local pages (no dropdown). Flip it to
// true to bring back the "opted not to make this information visible" message on
// those empty sections instead of hiding them.
const SHOW_OPTED_OUT = false;

// Temporarily hide the "Accommodation/Caravan Parks" category on the Locals page
// (not in use for now). Flip to true to reinstate the tab and its listings.
const SHOW_LOCAL_ACCOMMODATION_TAB = false;

// Temporarily hidden: the "Bookings / Pre-Orders I have made" button on the
// Local + Guest dashboards. Flip to true to reinstate it.
const SHOW_MY_BOOKINGS_BUTTON = false;

function OptedOut() {
  return <span className="text-sm text-muted-foreground italic">{FALLBACK}</span>;
}

// Wraps one collapsible section. If its content is only the OptedOut placeholder
// (the partner provided nothing), the whole dropdown is hidden — unless
// SHOW_OPTED_OUT is on.
function HideWhenOptedOut({ children }: { children: any }) {
  if (SHOW_OPTED_OUT) return children;
  try {
    const arr = Children.toArray(children);
    const col: any = arr.find((k: any) => k && k.type === Collapsible) || arr[0];
    const content: any = Children.toArray(col.props.children).find((k: any) => k && k.type === CollapsibleContent);
    const body = content && content.props ? content.props.children : undefined;
    if (isValidElement(body) && (body as any).type === OptedOut) return null;
  } catch {
    /* on anything unexpected, render the section normally */
  }
  return children;
}

// Visibility is fully open: every profile is treated as the old "Both" audience
// + "Premium" tier, so all content (Address, Directions, etc.) shows to both
// Guests and Locals regardless of the partner's stored audience/tier.
const tierOf = (_accessLevel?: string) => 4;

// Mirrors backend/app/rating/types.go Summary. myRating is 0/absent until
// this guest has voted; averageRating/ratingCount cover everyone's votes.
interface RatingSummary {
  entityType: string;
  entityId: number;
  averageRating: number;
  ratingCount: number;
  myRating?: number;
}

type RatableType = "restaurant" | "service" | "attraction" | "retail" | "nonprofit" | "marketsevents";
type BookItem = { name: string; price: number; duration: number };

const ratingKey = (entityType: string, entityId: number | string) =>
  `${entityType}:${Number(entityId)}`;

type NotifItem = { id: number; title: string; body: string; url: string; createdAt: string; images?: string[] };

// Shared AudioContext so the in-app chime still plays on later poll ticks.
// Browsers start it suspended until a user gesture, so we resume it on each play
// (works once the user has tapped anything this session) and never close it.
let _alertAC: AudioContext | null = null;
function playAlertSound() {
  try {
    const AC = (window.AudioContext || (window as any).webkitAudioContext);
    if (!AC) return;
    if (!_alertAC) _alertAC = new AC();
    const ctx = _alertAC;
    if (ctx.state === "suspended") { ctx.resume().catch(() => {}); }
    const now = ctx.currentTime;
    const beep = (freq: number, start: number, dur: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, now + start);
      g.gain.exponentialRampToValueAtTime(0.25, now + start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      o.start(now + start);
      o.stop(now + start + dur + 0.03);
    };
    beep(880, 0, 0.18);
    beep(1175, 0.16, 0.30);
  } catch { /* ignore */ }
}

// Extract a category tab (e.g. "marketsevents") from a notification's deep-link
// url, so tapping an in-app message can jump straight to that category.
function notifTab(n: { url?: string }): string {
  try { return new URL(n.url || "", "https://a.invalid").searchParams.get("tab") || ""; } catch { return ""; }
}

function notifFocus(n: { url?: string }): number {
  try { return Number(new URL(n.url || "", "https://a.invalid").searchParams.get("focus")) || 0; } catch { return 0; }
}

function notifTimeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (isNaN(t)) return "";
  const mins = Math.floor((Date.now() - t) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return mins + "m ago";
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + "h ago";
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return days + "d ago";
  return new Date(t).toLocaleDateString();
}

export default function GuestDashboard() {
  const [accommodation, setAccommodation] = useState<Accommodation | null>(null);
  // Accommodations that opted in to being shown to Locals (info-only cards).
  const [localAccommodations, setLocalAccommodations] = useState<Accommodation[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [services, setServices] = useState<ServiceData[]>([]);
  const [attractions, setAttractions] = useState<AttractionData[]>([]);
  const [filteredRestaurants, setFilteredRestaurants] = useState<Restaurant[]>([]);
  const [filteredServices, setFilteredServices] = useState<ServiceData[]>([]);
  const [filteredAttractions, setFilteredAttractions] = useState<AttractionData[]>([]);
  const [retail, setRetail] = useState<ServiceData[]>([]);
  const [nonprofits, setNonprofits] = useState<ServiceData[]>([]);
  const [filteredRetail, setFilteredRetail] = useState<ServiceData[]>([]);
  const [filteredNpo, setFilteredNpo] = useState<ServiceData[]>([]);
  const [marketsEvents, setMarketsEvents] = useState<ServiceData[]>([]);
  const [filteredMarketsEvents, setFilteredMarketsEvents] = useState<ServiceData[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const recognitionRef = useRef<any>(null);
  useEffect(() => {
    const SR = typeof window !== "undefined" ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition) : null;
    setVoiceSupported(Boolean(SR));
  }, []);
  const startVoiceSearch = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    if (voiceListening && recognitionRef.current) { try { recognitionRef.current.stop(); } catch { /* ignore */ } return; }
    try {
      const rec = new SR();
      recognitionRef.current = rec;
      rec.lang = "en-ZA";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e: any) => {
        const transcript = e?.results?.[0]?.[0]?.transcript || "";
        if (transcript) setSearchQuery(transcript);
      };
      rec.onerror = () => setVoiceListening(false);
      rec.onend = () => setVoiceListening(false);
      setVoiceListening(true);
      rec.start();
    } catch {
      setVoiceListening(false);
    }
  };
  const [minRating, setMinRating] = useState(0); // 0 = Any; else 3 / 4 / 4.5
  const [sortBy, setSortBy] = useState<"alphabetical" | "discounts" | "stampcards">("alphabetical");
  const [radiusKm, setRadiusKm] = useState([10]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<string>("restaurants");
  // Scroll target: on selecting a category we bring the Sign out button to the
  // top so the results sit right under it.
  const signOutAnchorRef = useRef<HTMLDivElement>(null);
  // Push notifications opt-in (deals & lucky-draw alerts).
  const [pushOn, setPushOn] = useState(false);
  useEffect(() => {
    isPushEnabled().then((on) => {
      setPushOn(on);
      // Self-heal: if this device already granted alerts, silently re-validate
      // and re-send the subscription to the backend. This recovers a device that
      // shows as "subscribed" locally but has stopped receiving pushes — e.g. the
      // server lost its subscription, or the VAPID key was set/rotated after the
      // user first subscribed (enablePushNotifications drops a stale-key
      // subscription and re-subscribes under the current key). It never prompts
      // when permission is already granted, so it is safe to run on load.
      if (on && typeof Notification !== "undefined" && Notification.permission === "granted") {
        enablePushNotifications().catch(() => {});
      }
    });
  }, []);

  // In-app notifications inbox (opened from a tapped push, or the Messages button).
  const searchParams = useSearchParams();
  const [showNotifs, setShowNotifs] = useState(false);
  const [notifItems, setNotifItems] = useState<NotifItem[]>([]);
  // Real Estate tab total (agencies), excluding any test-named agency (e.g.
  // "Test Real Estate"). Loaded for both Guest and Local — not location-based.
  const [realEstateCount, setRealEstateCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    getAuthenticatedBackend().estate.publicAgencies()
      .then((r: any) => {
        if (cancelled) return;
        const list = (r?.agencies || []) as any[];
        setRealEstateCount(list.filter((a) => !/^\s*test(?![a-z])/i.test(a?.name || "")).length);
      })
      .catch(() => { if (!cancelled) setRealEstateCount(0); });
    return () => { cancelled = true; };
  }, []);
  const [notifLoading, setNotifLoading] = useState(false);
  // Unread-alert badge + notification sound (while the app is open).
  const [hasUnreadNotif, setHasUnreadNotif] = useState(false);
  // Highest notification id the viewer had already seen BEFORE opening the inbox
  // this time — anything newer is badged "New" for this viewing.
  const [newBaseline, setNewBaseline] = useState(0);
  // Event the user jumped to from a tapped alert (brief highlight ring + scroll target).
  const [focusedEventId, setFocusedEventId] = useState<number>(0);
  const autoOpenedRef = useRef(false);
  const lastSeenNotifRef = useRef<number>(0);
  const knownLatestNotifRef = useRef<number>(-1);
  // Postal code of the current viewer, so ward-scoped councillor alerts only
  // reach residents/partners in that ward. Locals read it from their saved
  // profile; accommodation guests/owners get it from the loaded accommodation.
  const viewerPostalRef = useRef<string>("");
  const viewerPostal = () => {
    try {
      const u = JSON.parse(localStorage.getItem("user") || "{}");
      if (u && u.postalCode) return String(u.postalCode);
    } catch { /* ignore */ }
    return viewerPostalRef.current || "";
  };

  // Poll for new broadcasts: light up the button (green + bell) and chime when a
  // new one arrives. First pass just sets the baseline (no sound for old ones).
  useEffect(() => {
    try { lastSeenNotifRef.current = parseInt(localStorage.getItem("aroundYouLastSeenNotif") || "0", 10) || 0; } catch { /* ignore */ }
    let cancelled = false;
    const check = async () => {
      try {
        const res: any = await getAuthenticatedBackend().notifications.recent({ postalCode: viewerPostal() });
        if (cancelled) return;
        const items = res?.notifications || [];
        const maxId = items.length ? Math.max(...items.map((n: any) => Number(n.id) || 0)) : 0;
        if (!autoOpenedRef.current) {
          autoOpenedRef.current = true;
          // Opening the app (icon tap) while an alert is unread -> jump straight to the message.
          if (maxId > lastSeenNotifRef.current) setShowNotifs(true);
        }
        if (maxId > lastSeenNotifRef.current) {
          setHasUnreadNotif(true);
          try { (navigator as any).setAppBadge?.(1); } catch { /* ignore */ }
          if (knownLatestNotifRef.current >= 0 && maxId > knownLatestNotifRef.current) playAlertSound();
        } else {
          // Nothing unread (seen already, or the alert's end date/time has passed):
          // stop the blink and clear any lingering app-icon badge.
          setHasUnreadNotif(false);
          try { (navigator as any).clearAppBadge?.(); } catch { /* ignore */ }
          clearUnreadAlert();
        }
        if (maxId > 0) knownLatestNotifRef.current = Math.max(knownLatestNotifRef.current, maxId);
      } catch { /* ignore */ }
    };
    check();
    const t = setInterval(check, 45000);
    return () => { cancelled = true; clearInterval(t); };
  }, []);
  // A tapped push lands on /local-dashboard?notifications=1. The Local page
  // auto-signs the device in (that is the counted sign-in), so here we only
  // open the inbox to show the message.
  useEffect(() => {
    const fromPush = searchParams.get("from") === "push";
    // A tapped phone alert / app icon opens the inbox straight away so the user
    // lands on the actual message - no need to tap "Messages & Alerts".
    if (searchParams.get("notifications") === "1" || fromPush) setShowNotifs(true);
    const t = searchParams.get("tab");
    if (t && !fromPush) {
      setActiveTab(t);
      // Landing on a category via a tapped alert / deep-link counts as a category click.
      try { getAuthenticatedBackend().events.record({ eventType: "category_view", entityType: t, entityId: 0 }); } catch { /* ignore */ }
    }
    if (fromPush) {
      try { getAuthenticatedBackend().events.record({ eventType: "push_open", entityType: t || "notification", entityId: 0 }); } catch { /* ignore */ }
    }
    try { (navigator as any).clearAppBadge?.(); } catch { /* ignore */ }
    clearUnreadAlert();
  }, [searchParams]);

  // Load recent broadcasts whenever the inbox opens, and mark them all as seen
  // (clears the green/bell alert state).
  useEffect(() => {
    if (!showNotifs) return;
    setNewBaseline(lastSeenNotifRef.current); // freeze the "already seen" line before this open marks all seen
    let cancelled = false;
    setNotifLoading(true);
    getAuthenticatedBackend().notifications
      .recent({ postalCode: viewerPostal() })
      .then((res: any) => {
        if (cancelled) return;
        const items = (res?.notifications || []) as NotifItem[];
        setNotifItems(items);
        try {
          const ids = items.map((n) => Number(n.id)).filter((x) => x > 0);
          if (ids.length) getAuthenticatedBackend().notifications.seen({ ids }).catch(() => {});
        } catch { /* ignore */ }
        const maxId = items.length ? Math.max(...items.map((n) => Number(n.id) || 0)) : 0;
        if (maxId > 0) {
          try { localStorage.setItem("aroundYouLastSeenNotif", String(maxId)); } catch { /* ignore */ }
          lastSeenNotifRef.current = maxId;
          knownLatestNotifRef.current = Math.max(knownLatestNotifRef.current, maxId);
        }
        setHasUnreadNotif(false);
        try { (navigator as any).clearAppBadge?.(); } catch { /* ignore */ }
        clearUnreadAlert();
      })
      .catch(() => { if (!cancelled) setNotifItems([]); })
      .finally(() => { if (!cancelled) setNotifLoading(false); });
    return () => { cancelled = true; };
  }, [showNotifs]);

  const [visiblePasswords, setVisiblePasswords] = useState<Set<number>>(new Set());
  const [selectedContact, setSelectedContact] = useState<string>("");
  // Star ratings, keyed "<entityType>:<entityId>" so all three tabs share one map.
  const [ratings, setRatings] = useState<Record<string, RatingSummary>>({});
  const [bookingFor, setBookingFor] = useState<
    { entityType: RatableType; entityId: number; entityName: string; items: BookItem[] } | null
  >(null);
  const [redeemFor, setRedeemFor] = useState<
    { entityType: RatableType; entityId: number; entityName: string; discount?: string; discountCode?: string } | null
  >(null);
  const [showMyBookings, setShowMyBookings] = useState(false);
  const [showMyStamps, setShowMyStamps] = useState(false);
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());
  const [showAccInfo, setShowAccInfo] = useState(false);
  // Accommodation owner self-service edit (unlocked with the Edit Code).
  const [showEditGate, setShowEditGate] = useState(false);
  const [ownerEditCode, setOwnerEditCode] = useState("");
  const [verifyingOwner, setVerifyingOwner] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [verifiedOwnerCode, setVerifiedOwnerCode] = useState("");
  const fireEvent = (eventType: string, extra?: { entityType?: string; entityId?: number; searchTerm?: string }) => {
    try {
      getAuthenticatedBackend()
        .events.record({ eventType, entityType: extra?.entityType, entityId: extra?.entityId, searchTerm: extra?.searchTerm })
        .catch(() => {});
    } catch {
      // analytics is best-effort — never disrupt the UI
    }
  };

  // Tapping an in-app message that carries a category (e.g. a new market/event)
  // jumps straight to that category tab and records it as a category click, so
  // the user sees the full listing without hunting for the tab.
  const openNotif = (n: NotifItem) => {
    const tab = notifTab(n);
    if (!tab) return;
    const fid = notifFocus(n);
    setShowNotifs(false);
    setActiveTab(tab);
    fireEvent("category_view", { entityType: tab });
    setFocusedEventId(fid);
    // Jump straight to the event the alert is about, not the top of the list.
    setTimeout(() => {
      try {
        const el = fid ? document.getElementById("me-" + fid) : null;
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
        else signOutAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch { /* ignore */ }
    }, 160);
  };
  // Clear the jump-to highlight ring a few seconds after it lands.
  useEffect(() => {
    if (!focusedEventId) return;
    const h = setTimeout(() => setFocusedEventId(0), 3500);
    return () => clearTimeout(h);
  }, [focusedEventId]);
  const toggleCard = (key: string) => {
    if (!expandedCards.has(key)) {
      const [entityType, id] = key.split(":");
      fireEvent("listing_view", { entityType, entityId: Number(id) });
    }
    setExpandedCards((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const { toast } = useToast();
  const [pushCtx, setPushCtx] = useState<PushContext | null>(null);
  useEffect(() => { setPushCtx(getPushContext()); }, []);
  const repromptedRef = useRef(false);
  const turnOnAlerts = async () => {
    const r = await enablePushNotifications();
    if (r === "ok") { setPushOn(true); toast({ title: "Alerts on 🔔", description: "You'll be first to hear about new deals, draws and what's happening Around You." }); }
    else if (r === "denied") toast({ title: "Notifications blocked", description: "Allow notifications for this site in your browser settings, then try again.", variant: "destructive" });
    else if (r === "unsupported") toast({ title: "Add to Home Screen first", description: "On iPhone, add Around You to your Home Screen, open it, then turn on alerts.", variant: "destructive" });
    else toast({ title: "Couldn't turn on alerts", description: "Please try again.", variant: "destructive" });
  };
  // One gentle re-prompt per session, at a high-intent moment (e.g. after
  // grabbing a deal). Shows the right CTA for the device.
  const maybeRepromptAlerts = () => {
    if (pushOn || repromptedRef.current || !pushCtx) return;
    repromptedRef.current = true;
    if (pushCtx.supported) {
      toast({
        title: "Want first dibs on deals like this?",
        description: "Turn on alerts to catch new deals and lucky-draw wins first — no spam, no tracking.",
        action: <ToastAction altText="Turn on alerts" onClick={turnOnAlerts}>Turn on</ToastAction>,
      });
    } else if (pushCtx.needsInstall) {
      toast({
        title: "Get deal alerts on your iPhone",
        description: "Add Around You to your Home Screen (Share → Add to Home Screen), then open it and turn on alerts.",
      });
    }
  };

  const user = JSON.parse(localStorage.getItem("user") || "{}");
  const isLocalMode = user.role === "LocalGuest";
  // The accommodation owner signs in via the Partner panel (role "Partner");
  // holiday guests are role "Guest". Only the owner may edit the profile.
  const isAccPartner = user.role === "Partner";
  // Guided tutorial: Holiday Guests hear VO4 on arrival (not Local guests).
  const tutorial = useTutorial();
  useEffect(() => {
    if (tutorial && !isLocalMode) tutorial.play("VO4");
  }, [tutorial, isLocalMode]);
  const localPostal: string = user.postalCode || "";
  // Keep the viewer-postal ref current for the notification inbox: a Local's own
  // postal code, or the accommodation's once it loads.
  useEffect(() => {
    viewerPostalRef.current = (isLocalMode ? localPostal : accommodation?.postalCode) || localPostal || "";
  }, [isLocalMode, localPostal, accommodation]);

  // "Test" partner isolation: a partner (or the guesthouse) is a test entity when
  // its name starts with the word "Test" (e.g. "Test Guesthouse", "Test Spa").
  // A guest who signed in with the Test Guesthouse access code sees ONLY test
  // partners; every other guest and every local sees everything EXCEPT test
  // partners. This keeps test data invisible to real users.
  const isTestName = (name?: string) => /^\s*test(?![a-z])/i.test(name || "");
  // Non-generic (returns any[]) so the filtered arrays stay assignable to the
  // Restaurant[] / ServiceData[] / AttractionData[] state setters.
  const filterTestVisibility = (items: any[], showOnlyTest: boolean): any[] =>
    (items || []).filter((x) => (showOnlyTest ? isTestName(x?.name) : !isTestName(x?.name)));

  const tabOrder = isLocalMode
    ? ["restaurants", "services", "attractions", "accommodation"]
    : ["restaurants", "services", "attractions"];
  // Category buttons: grey with a black (foreground) border; the selected one
  // gets a green (brand) border instead.
  const GREEN_TAB =
    "w-full min-h-[44px] justify-center whitespace-nowrap touch-manipulation text-sm px-3 font-medium bg-muted text-foreground dark:text-foreground hover:bg-muted/80 border-2 border-foreground data-[state=active]:bg-muted dark:data-[state=active]:bg-muted data-[state=active]:text-brand dark:data-[state=active]:text-brand data-[state=active]:border-brand dark:data-[state=active]:border-brand";

  const handleSwipeLeft = () => {
    const currentIndex = tabOrder.indexOf(activeTab);
    if (currentIndex < tabOrder.length - 1) { const next = tabOrder[currentIndex + 1]; setActiveTab(next); fireEvent("category_view", { entityType: next }); }
  };

  const handleSwipeRight = () => {
    const currentIndex = tabOrder.indexOf(activeTab);
    if (currentIndex > 0) { const prev = tabOrder[currentIndex - 1]; setActiveTab(prev); fireEvent("category_view", { entityType: prev }); }
  };

  const swipeHandlers = useSwipe({
    onSwipedLeft: handleSwipeLeft,
    onSwipedRight: handleSwipeRight,
    minSwipeDistance: 50,
  });

  // Clear the search box whenever the Partner Category changes (tab click or
  // swipe), so a search typed for one category doesn't carry into the next.
  useEffect(() => {
    setSearchQuery("");
  }, [activeTab]);

  // --- Phone / browser Back button --------------------------------------------
  // The whole guest/local experience is one page, so without this the hardware
  // Back button jumps straight out to the sign-in screen (on iPhone that meant
  // having to sign in again). Instead we trap Back: it closes whatever detail or
  // modal is open and otherwise keeps the user on the category selection — it
  // never signs them out. A ref lets one stable listener always see the latest
  // open state without re-subscribing on every render.
  const closeTopOverlayRef = useRef<() => boolean>(() => false);
  closeTopOverlayRef.current = () => {
    if (showNotifs) { setShowNotifs(false); return true; }
    if (editingProfile) { setEditingProfile(false); return true; }
    if (showEditGate) { setShowEditGate(false); return true; }
    if (bookingFor) { setBookingFor(null); return true; }
    if (redeemFor) { setRedeemFor(null); return true; }
    if (showMyBookings) { setShowMyBookings(false); return true; }
    if (showMyStamps) { setShowMyStamps(false); return true; }
    if (showAccInfo) { setShowAccInfo(false); return true; }
    if (expandedCards.size > 0) { setExpandedCards(new Set()); return true; }
    return false; // nothing open
  };
  useEffect(() => {
    // Arm one history entry so a Back press that only needs to close an open
    // detail/modal can do so without leaving the page. When nothing is open,
    // Back is allowed through to the previous page instead of trapping the user.
    try { window.history.pushState({ auGuard: true }, ""); } catch { /* ignore */ }
    const onPop = () => {
      let closed = false;
      try { closed = closeTopOverlayRef.current(); } catch { /* ignore */ }
      if (closed) {
        // Consumed this Back to close an overlay — re-arm so we stay on the page.
        try { window.history.pushState({ auGuard: true }, ""); } catch { /* ignore */ }
      } else {
        // Nothing open — let Back go to the previous page (e.g. the landing).
        window.removeEventListener("popstate", onPop);
        try { window.history.back(); } catch { /* ignore */ }
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!isLocalMode) loadAccommodationDetails();
  }, []);

  // Re-load whenever the radius slider moves. Locals search from their own GPS /
  // postal code; guests search around their accommodation (once it has loaded).
  useEffect(() => {
    if (isLocalMode) loadPartnersByArea();
    else if (accommodation) loadNearbyPartners();
  }, [radiusKm, accommodation]);

  const matchesSearch = (query: string, fields: (string | undefined | null)[]): boolean => {
    const haystack = fields
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    const trimmedQuery = query.toLowerCase().trim();
    if (haystack.includes(trimmedQuery)) return true;
    return trimmedQuery.split(/\s+/).every((kw) => haystack.includes(kw));
  };

  // Turn a partner's boolean service options + discount into searchable words,
  // so queries like "delivery", "wheelchair" or "discount" find them even
  // though those aren't categories. Fields absent on an entity are just falsy.
  const optionKeywords = (e: any): string[] => {
    const kw: string[] = [];
    if (e.serviceDineIn) kw.push("dine-in", "eat in", "sit down");
    if (e.serviceTakeaway) kw.push("takeaway", "take away", "takeout");
    if (e.serviceDelivery) kw.push("delivery", "deliver");
    if (e.wheelchairAccess) kw.push("wheelchair", "accessible");
    if (e.parkingAvailability) kw.push("parking");
    if (discOffered(e).trim()) {
      kw.push("discount", "special", "offer", discOffered(e));
    }
    return kw;
  };

  // Guests see discountOffered/discountCode; Locals see the local_* variants.
  // A discount only appears when the partner has ticked the enable-checkbox for
  // that audience (discountEnabled / localDiscountEnabled). Older API responses
  // that predate the flag are treated as enabled so nothing silently vanishes.
  const discEnabled = (e: any): boolean => {
    const flag = isLocalMode ? e.localDiscountEnabled : e.discountEnabled;
    return flag === undefined || flag === null ? true : Boolean(flag);
  };
  const discOffered = (e: any): string => (discEnabled(e) ? String((isLocalMode ? e.localDiscountOffered : e.discountOffered) || "") : "");
  const discCode = (e: any): string => (discEnabled(e) ? String((isLocalMode ? e.localDiscountCode : e.discountCode) || "") : "");

  const hasDiscount = (e: any): boolean => !!discOffered(e).trim();

  // For the "Sort by" dropdown: whether a partner has a discount or a stamp card
  // visible to THIS audience (Guest page: guest+both; Local page: local+both).
  // Discounts come from the classic discount fields (non-retail) or a retail
  // "discount" special; stamp cards come from a retail "stampcard" special.
  const audienceVisible = (a: string) => a === "both" || (isLocalMode ? a === "local" : a === "guest");
  const retailHasType = (e: any, kind: "discount" | "stampcard"): boolean =>
    ((((e as any).specials) || []) as any[]).some((sp) => sp && sp.enabled && sp.line1 && sp.type === kind && audienceVisible(sp.audience));
  const entityHasDiscount = (e: any): boolean => hasDiscount(e) || retailHasType(e, "discount");
  const entityHasStampCard = (e: any): boolean => retailHasType(e, "stampcard");

  // Rating gate for the "3★ & above" filter. Unrated partners (no votes yet)
  // are kept — per the chosen behaviour they show BELOW rated ones rather than
  // being hidden. Only partners rated *below* the threshold are removed.
  const passesRating = (entityType: string, id: number | string): boolean => {
    if (minRating <= 0) return true;
    const summary = ratings[ratingKey(entityType, id)];
    const count = summary?.ratingCount || 0;
    if (count === 0) return true; // unrated — kept, sorted to the bottom
    return (summary?.averageRating || 0) >= minRating;
  };

  useEffect(() => {
    const trimmed = searchQuery.trim();
    const applyAll = <T extends { id: number | string; name?: string; description?: string; area?: string; province?: string }>(
      entityType: string,
      list: T[],
      categories: (e: T) => string[]
    ): T[] => {
      const filtered = list.filter((e) => {
        const searchOk =
          !trimmed ||
          matchesSearch(trimmed, [e.name, e.description, ...categories(e), e.area, e.province, ...optionKeywords(e)]);
        const ratingOk = passesRating(entityType, e.id);
        // "Discounts" / "My Stamp Cards" now FILTER the list: only partners who
        // offer that (for this audience) are shown; everyone else is excluded.
        const categoryOk =
          sortBy === "discounts" ? entityHasDiscount(e)
          : sortBy === "stampcards" ? entityHasStampCard(e)
          : true;
        return searchOk && ratingOk && categoryOk;
      });
      const byName = (a: T, b: T) => (a.name || "").localeCompare(b.name || "");
      return [...filtered].sort(byName);
    };
    setFilteredRestaurants(applyAll("restaurant", restaurants, (r) => [...(r.cuisineTypes || []), ...(r.restaurantType || [])]));
    setFilteredServices(applyAll("service", services, (s) => s.serviceCategories || []));
    setFilteredAttractions(applyAll("attraction", attractions, (a) => a.attractionType || []));
    setFilteredRetail(applyAll("retail", retail, (s) => s.serviceCategories || []));
    setFilteredNpo(applyAll("nonprofit", nonprofits, (s) => s.serviceCategories || []));
    setFilteredMarketsEvents(applyAll("marketsevents", marketsEvents, (s) => s.serviceCategories || []));
  }, [searchQuery, restaurants, services, attractions, retail, nonprofits, marketsEvents, ratings, minRating, sortBy, isLocalMode]);

  // Best-effort search analytics: fire a (debounced) search event when the user
  // searches, distinguishing zero-result searches. Query text is not sent.
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) return;
    const t = setTimeout(() => {
      const results = filteredRestaurants.length + filteredServices.length + filteredAttractions.length;
      fireEvent(results === 0 ? "search_zero_result" : "search", { searchTerm: q });
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, filteredRestaurants, filteredServices, filteredAttractions]);

  // Fetches every rating summary for the three lists in three round trips
  // (one per entity type) rather than one per card. Deliberately silent on
  // failure: a ratings outage must not blank out the whole dashboard.
  const loadRatings = async (
    restaurantList: Restaurant[],
    serviceList: ServiceData[],
    attractionList: AttractionData[]
  ) => {
    try {
      const backend = getAuthenticatedBackend();
      const empty = { summaries: [] as RatingSummary[] };
      const [restaurantRes, serviceRes, attractionRes] = await Promise.all([
        restaurantList.length
          ? backend.rating.listSummaries({ entityType: "restaurant", entityIds: restaurantList.map((x) => Number(x.id)) })
          : Promise.resolve(empty),
        serviceList.length
          ? backend.rating.listSummaries({ entityType: "service", entityIds: serviceList.map((x) => Number(x.id)) })
          : Promise.resolve(empty),
        attractionList.length
          ? backend.rating.listSummaries({ entityType: "attraction", entityIds: attractionList.map((x) => Number(x.id)) })
          : Promise.resolve(empty),
      ]);

      const map: Record<string, RatingSummary> = {};
      [
        ...((restaurantRes as { summaries?: RatingSummary[] }).summaries || []),
        ...((serviceRes as { summaries?: RatingSummary[] }).summaries || []),
        ...((attractionRes as { summaries?: RatingSummary[] }).summaries || []),
      ].forEach((summary) => {
        map[ratingKey(summary.entityType, summary.entityId)] = summary;
      });
      setRatings(map);
    } catch (error) {
      console.error("Failed to load ratings:", error);
    }
  };

  // Called by each card's StarRating after a successful vote, so the average
  // and the guest's own star count update without a full reload.
  const applyRatingSummary = (summary: RatingSummary) => {
    setRatings((prev) => ({ ...prev, [ratingKey(summary.entityType, summary.entityId)]: summary }));
  };

  const loadAccommodationDetails = async () => {
    try {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      if (!user.accommodationId) { setLoading(false); return; }
      const backend = getAuthenticatedBackend();
      const data = await backend.accommodation!.get({ id: user.accommodationId });
      setAccommodation(data);
    } catch (error) {
      console.error("Failed to load accommodation:", error);
      toast({ title: "Error", description: "Failed to load accommodation details", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  // Locals see every partner within the radius they choose on the slider
  // (10 km default, up to 50 km). We centre the search on the browser's GPS
  // position. Mobile partners (who work from the client's address and have no
  // coordinates) are matched to the local's own postal code. If GPS is
  // unavailable, the backend falls back to a postal-code match for everyone.
  const loadPartnersByArea = async () => {
    const backend = getAuthenticatedBackend();
    const apply = (r: any, s: any, a: any, ret: any, npo: any, me: any) => {
      // Locals never have a test guesthouse, so they never see test partners.
      const rr = filterTestVisibility(r.restaurants, false);
      const ss = filterTestVisibility(s.services, false);
      const aa = filterTestVisibility(a.attractions, false);
      const retl = filterTestVisibility(ret.services, false);
      const npol = filterTestVisibility(npo.services, false);
      const mel = filterTestVisibility(me.services, false);
      setMarketsEvents(mel);
      setFilteredMarketsEvents(mel);
      setRestaurants(rr);
      setServices(ss);
      setAttractions(aa);
      setRetail(retl);
      setNonprofits(npol);
      setFilteredRestaurants(rr);
      setFilteredServices(ss);
      setFilteredAttractions(aa);
      setFilteredRetail(retl);
      setFilteredNpo(npol);
      void loadRatings(rr, ss, aa);
    };
    try {
      let coords: { latitude: number; longitude: number } | null = null;
      try {
        coords = await getCurrentPosition();
      } catch {
        coords = null;
      }
      // Fall back to the location the local saved at registration ("Use my
      // location") when live GPS is unavailable or was declined this time.
      if (!coords) {
        try {
          const gi = JSON.parse(localStorage.getItem("localGuestInfo") || "{}");
          if (typeof gi.latitude === "number" && typeof gi.longitude === "number") {
            coords = { latitude: gi.latitude, longitude: gi.longitude };
          }
        } catch { /* best-effort */ }
      }
      const lat = coords ? coords.latitude : 0;
      const lng = coords ? coords.longitude : 0;
      const [r, s, ret, npo, a, me] = await Promise.all([
        backend.restaurant.listNearby({ latitude: lat, longitude: lng, radiusKm: radiusKm[0], postalCode: localPostal }),
        backend.service.listNearby({ latitude: lat, longitude: lng, radiusKm: radiusKm[0], postalCode: localPostal, nonProfit: false }),
        backend.retail.listNearby({ latitude: lat, longitude: lng, radiusKm: radiusKm[0], postalCode: localPostal }),
        backend.nonprofit.listNearby({ latitude: lat, longitude: lng, radiusKm: radiusKm[0], postalCode: localPostal }),
        backend.attraction.listNearby({ latitude: lat, longitude: lng, radiusKm: radiusKm[0], postalCode: localPostal }),
        backend.marketsevents.listNearby({ latitude: lat, longitude: lng, radiusKm: radiusKm[0], postalCode: localPostal }),
      ]);
      apply(r, s, a, ret, npo, me);
      // Accommodations that ticked "Also Show Accommodation to Locals".
      try {
        const acc = await backend.accommodation.nearbyForLocals({ latitude: lat, longitude: lng, radiusKm: radiusKm[0], postalCode: localPostal });
        setLocalAccommodations(filterTestVisibility((acc as any).accommodations || [], false));
      } catch (accErr) {
        console.error("Failed to load local accommodations:", accErr);
        setLocalAccommodations([]);
      }
    } catch (error) {
      console.error("Failed to load local partners:", error);
      toast({ title: "Error", description: "Failed to load local partners", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const loadNearbyPartners = async () => {
    if (!accommodation) return;
    if (accommodation!.latitude == null || accommodation!.longitude == null) return;
    try {
      const backend = getAuthenticatedBackend();
      const [restaurantData, serviceData, retailData, npoData, attractionData, marketsEventsData] = await Promise.all([
        backend.restaurant.listNearby({ latitude: accommodation!.latitude, longitude: accommodation!.longitude, radiusKm: radiusKm[0], postalCode: accommodation!.postalCode || "" }),
        backend.service.listNearby({ latitude: accommodation!.latitude, longitude: accommodation!.longitude, radiusKm: radiusKm[0], postalCode: accommodation!.postalCode || "", nonProfit: false }),
        backend.retail.listNearby({ latitude: accommodation!.latitude, longitude: accommodation!.longitude, radiusKm: radiusKm[0], postalCode: accommodation!.postalCode || "" }),
        backend.nonprofit.listNearby({ latitude: accommodation!.latitude, longitude: accommodation!.longitude, radiusKm: radiusKm[0], postalCode: accommodation!.postalCode || "" }),
        backend.attraction.listNearby({ latitude: accommodation!.latitude, longitude: accommodation!.longitude, radiusKm: radiusKm[0], postalCode: accommodation!.postalCode || "" }),
        backend.marketsevents.listNearby({ latitude: accommodation!.latitude, longitude: accommodation!.longitude, radiusKm: radiusKm[0], postalCode: accommodation!.postalCode || "" }),
      ]);
      // Only the Test Guesthouse sees test partners; everyone else never does.
      const showOnlyTest = isTestName(accommodation!.name);
      const rr = filterTestVisibility(restaurantData.restaurants, showOnlyTest);
      const ss = filterTestVisibility((serviceData as any).services || [], showOnlyTest);
      const retl = filterTestVisibility((retailData as any).services || [], showOnlyTest);
      const npol = filterTestVisibility((npoData as any).services || [], showOnlyTest);
      const mel = filterTestVisibility((marketsEventsData as any).services || [], showOnlyTest);
      setMarketsEvents(mel);
      setFilteredMarketsEvents(mel);
      const aa = filterTestVisibility(attractionData.attractions, showOnlyTest);
      setRestaurants(rr);
      setServices(ss);
      setAttractions(aa);
      setRetail(retl);
      setNonprofits(npol);
      setFilteredRestaurants(rr);
      setFilteredServices(ss);
      setFilteredAttractions(aa);
      setFilteredRetail(retl);
      setFilteredNpo(npol);
      void loadRatings(rr, ss, aa);
    } catch (error) {
      console.error("Failed to load nearby partners:", error);
      toast({ title: "Error", description: "Failed to load nearby partners", variant: "destructive" });
    }
  };

  // Live refresh: re-fetch listings when a push arrives (the service worker
  // nudges open tabs), when the tab regains focus, and on a gentle interval -
  // so new markets/events and alerts appear without reopening the app.
  useEffect(() => {
    const refresh = () => {
      if (isLocalMode) loadPartnersByArea();
      else if (accommodation) loadNearbyPartners();
    };
    const onVis = () => { if (document.visibilityState === "visible") refresh(); };
    const onMsg = (e: MessageEvent) => { if (e && e.data && e.data.type === "around-you-refresh") refresh(); };
    document.addEventListener("visibilitychange", onVis);
    if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", onMsg);
    const id = window.setInterval(refresh, 60000);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      if ("serviceWorker" in navigator) navigator.serviceWorker.removeEventListener("message", onMsg);
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLocalMode, accommodation]);

  // Verify the owner's Edit Code server-side, then reveal the editable profile
  // form. Any accommodation session can see the gate; only the owner holds the
  // code, so only they can unlock it.
  const verifyOwnerAndEdit = async () => {
    if (!accommodation) return;
    if (!ownerEditCode.trim()) {
      toast({ title: "Enter your edit code", variant: "destructive" });
      return;
    }
    setVerifyingOwner(true);
    try {
      const b = getAuthenticatedBackend();
      const res = await b.editCode.verify({ entityType: "accommodation", entityId: accommodation.id, code: ownerEditCode.trim() });
      if ((res as { valid?: boolean }).valid) {
        setVerifiedOwnerCode(ownerEditCode.trim());
        setOwnerEditCode("");
        setShowEditGate(false);
        setEditingProfile(true);
      } else {
        toast({ title: "Incorrect code", description: "That edit code doesn't match. Check with the Around You team if unsure.", variant: "destructive" });
      }
    } catch (error: any) {
      toast({ title: "Couldn't verify", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setVerifyingOwner(false);
    }
  };

  if (loading) {
    return <BrandLoading />;
  }

  if (!isLocalMode && !accommodation) {
    // Only a genuine Holiday Guest (role "Guest") whose access code has no
    // accommodation attached should ever see an accommodation message. A Local
    // has nothing to do with accommodations, so if a local session ever reaches
    // here without its role, send them back to sign in instead.
    const isGuest = user.role === "Guest";
    return (
      <div className="min-h-screen bg-gradient-to-br from-brand/10 to-background flex items-center justify-center p-6">
        <Card>
          <CardContent className="p-8 text-center space-y-4">
            <p>{isGuest ? "No accommodation assigned" : "Your session has ended. Please sign in again."}</p>
            {!isGuest && (
              <Button
                className="bg-brand hover:bg-brand/90 text-brand-foreground font-semibold"
                onClick={() => { window.location.href = "/portal"; }}
              >
                Sign In
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // Owner editing their own accommodation profile (Edit Code verified above).
  if (editingProfile && accommodation) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-brand/10 to-background p-6">
        <div className="max-w-4xl mx-auto py-8">
          <AccommodationForm
            accommodation={accommodation}
            partnerEdit
            editCode={verifiedOwnerCode}
            onClose={() => {
              setEditingProfile(false);
              loadAccommodationDetails();
            }}
          />
          <div className="mt-6">
            <SuggestionsManager ownerType="accommodation" ownerId={accommodation.id} editCode={verifiedOwnerCode} />
          </div>
        </div>
      </div>
    );
  }

  const triggerClass = "flex items-center gap-2 text-sm font-medium hover:text-foreground transition-colors w-full text-left";
  const contentClass = "pl-6 pt-2";
  const fallbackSpan = <OptedOut />;

  // NPO / PBO businesses are services flagged is_nonprofit; split them out of
  // Business/​Services into their own tab, sharing one card renderer.
  const bizServices = filteredServices;
  const retailServices = filteredRetail;
  const npoServices = filteredNpo;
  const marketsEventsServices = filteredMarketsEvents;
  const renderServiceCard = (service: ServiceData, entityType: "service" | "retail" | "nonprofit" | "marketsevents" = "service") => {
    const isNpo = entityType === "nonprofit";
    const isRetail = entityType === "retail";
    const isMarketsEvents = entityType === "marketsevents";
    // Retail "Discount / My Stamp Card" specials visible to THIS audience
    // (Guest page: guest+both; Local page: local+both), enabled, with text.
    const audienceOk = (a: string) => a === "both" || (isLocalMode ? a === "local" : a === "guest");
    const retailSpecials: Array<{ type: string; audience: string; enabled: boolean; line1: string; line2: string }> =
      isRetail ? ((((service as any).specials) || []) as any[]).filter((sp) => sp && sp.enabled && sp.line1 && audienceOk(sp.audience)) : [];
    return (
    <Card key={service.id} id={entityType === "marketsevents" ? ("me-" + service.id) : undefined} className={`border-l-4 border-l-brand dark:bg-[#0e2638] dark:border-y-[#1e4a6b] dark:border-r-[#1e4a6b] hover:shadow-md transition-shadow active:scale-[0.98] transition-transform${entityType === "marketsevents" && focusedEventId === service.id ? " ring-2 ring-yellow-400 ring-offset-2" : ""}`}>
                      <CardContent className="px-3 py-1">
                        <div className="flex flex-col sm:flex-row gap-1.5">
                          <ImageCarousel
                            images={service.imageUrls && service.imageUrls.length > 0 ? service.imageUrls : (service.imageUrl ? [service.imageUrl] : [])}
                            alt={service.name}
                            className="w-full sm:w-20 h-32 sm:h-20 object-cover rounded flex-shrink-0"
                            placeholderClassName="w-full sm:w-20 h-32 sm:h-20 rounded flex-shrink-0"
                            intervalMs={3000}
                            firstIntervalMs={isRetail ? 6000 : undefined}
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-lg font-bold text-brand truncate">{service.name}</h4>
                              <SupportBadge orgName={service.supportOrgName} />
                            </div>
                            {isNpo && (((service as any).npoNumber || (service as any).pboNumber)) && (
                              <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3">
                                {(service as any).npoNumber && <span>NPO: {(service as any).npoNumber}</span>}
                                {(service as any).pboNumber && <span>PBO: {(service as any).pboNumber}</span>}
                              </div>
                            )}

                            {false && (
                            <StarRating
                              entityType={entityType}
                              entityId={Number(service.id)}
                              summary={ratings[ratingKey(entityType, service.id)]}
                              onRated={applyRatingSummary}
                              readOnly={service.accessLevel === "Booking"}
                            />
                            )}
                            {bookingsEnabledFor(service.name) && !isNpo && !isRetail && (service.offersBookings || service.accessLevel === "Booking") && (service.bookingItems?.length ?? 0) > 0 && (
                              <Button
                                size="sm"
                                className="bg-brand hover:bg-brand/90 text-brand-foreground w-full sm:w-auto"
                                onClick={() => setBookingFor({ entityType: entityType, entityId: Number(service.id), entityName: service.name, items: (service.bookingItems || []) as BookItem[] })}
                              >
                                Click here to book at this establishment.
                              </Button>
                            )}
                            {BOOKINGS_ENABLED && !isNpo && !isRetail && !isMarketsEvents && <RestaurantPreOrder entity={service as any} entityType={entityType as "restaurant" | "service" | "attraction"} />}
                            {discOffered(service) && (
                              <Button
                                size="sm"
                                className="w-full sm:w-auto bg-brand hover:bg-brand/90 text-brand-foreground font-semibold"
                                onClick={() => setRedeemFor({ entityType: entityType, entityId: Number(service.id), entityName: service.name, discount: discOffered(service), discountCode: discCode(service) })}
                              >
                                Redeem discount
                              </Button>
                            )}
                            {isRetail && retailSpecials.length > 0 && (
                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={retailSpecials.length > 0 ? `${triggerClass} bg-brand hover:bg-brand/90 text-brand-foreground font-semibold rounded-lg px-3 py-2` : triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Redeem Discount/My Stamp Card
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm`}>
                                {retailSpecials.length > 0 ? (
                                  <div className="space-y-2">
                                    {retailSpecials.map((sp, i) => (
                                      <div key={i} className="px-3 py-2 bg-brand/10 border border-brand rounded-lg">
                                        <div className="flex items-center gap-1.5 text-foreground">
                                          <Tag className="h-4 w-4 shrink-0" />
                                          <span className="text-xs font-semibold uppercase tracking-wide">
                                            {sp.type === "stampcard" ? "My Stamp Card" : "Discount"}
                                          </span>
                                        </div>
                                        {(sp as any).imageUrl && (
                                          <ImageCarousel
                                            images={[(sp as any).imageUrl]}
                                            alt={sp.line1 || "Product"}
                                            className="mt-2 w-full max-w-[220px] h-40 rounded-md border border-brand/40"
                                            placeholderClassName="mt-2 w-full max-w-[220px] h-40 rounded-md"
                                          />
                                        )}
                                        <p className="text-sm text-foreground mt-1">{sp.line1}</p>
                                        {sp.type === "stampcard" && sp.line2 && (
                                          <p className="text-sm text-foreground/80 mt-1">{sp.line2}</p>
                                        )}
                                        {sp.type === "stampcard" && (
                                          <Button
                                            size="sm"
                                            className="mt-2 bg-brand hover:bg-brand/90 text-brand-foreground font-semibold"
                                            onClick={() => setShowMyStamps(true)}
                                          >
                                            Get Stamps
                                          </Button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>
                            )}

                            <Button variant="outline" size="sm" className="w-full sm:w-auto border-brand dark:border-input" onClick={() => toggleCard(entityType + ":" + service.id)}>
                              {expandedCards.has(entityType + ":" + service.id) ? "Less info" : "More info"}
                            </Button>
                            {expandedCards.has(entityType + ":" + service.id) && (
                              <>
                            <SuggestionsBanner ownerType={entityType} ownerId={Number(service.id)} backName={service.name} />

                            {tierOf(service.accessLevel) >= 2 && (
                              <DirectionsDropdown
                                latitude={service.latitude}
                                longitude={service.longitude}
                              />
                            )}

                            {!isRetail && (
                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={(discOffered(service) || discCode(service)) ? `${triggerClass} bg-brand hover:bg-brand/90 text-brand-foreground font-semibold rounded-lg px-3 py-2` : triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Discount and Discount Code
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm`}>
                                {discOffered(service) || discCode(service) ? (
                                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-1 px-3 py-2 bg-brand/10 border border-brand rounded-lg">
                                    {discOffered(service) && (
                                      <div className="flex items-center gap-1.5 text-foreground min-w-0">
                                        <Tag className="h-4 w-4 shrink-0 mt-0.5" />
                                        <span className="font-semibold text-sm break-words min-w-0">{discOffered(service)}</span>
                                      </div>
                                    )}
                                    {discCode(service) && (
                                      <div className="flex items-center gap-1">
                                        <span className="text-xs text-muted-foreground">Code:</span>
                                        <span className="px-2 py-0.5 bg-brand text-brand-foreground rounded font-mono text-xs font-bold">
                                          {discCode(service)}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>
                            )}


                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Description
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {service.description || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Trading Hours
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground whitespace-pre-line`}>
                                {service.tradingHours || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Public Holidays
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground whitespace-pre-line`}>
                                {service.publicHolidays || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            {!isNpo && !isRetail && (
                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Business/Service Categories
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {service.serviceCategories && service.serviceCategories.length > 0 ? (
                                  <div className="flex flex-wrap gap-2">
                                    {service.serviceCategories.map((category) => (
                                      <span key={category} className="px-2 py-0.5 text-foreground rounded text-xs">
                                        {category}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            )}

                            {bookingsEnabledFor(service.name) && !isNpo && !isRetail && service.offersBookings && (
                              <div className="mt-1">
                                <span className="inline-block px-2 py-0.5 text-foreground rounded text-xs font-medium">Takes bookings</span>
                              </div>
                            )}

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Payment Options
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {service.paymentCard || service.paymentCash || service.paymentMobile || service.paymentEft || service.paymentIkhokha || service.paymentGpay || service.paymentSamsungpay || service.paymentSassa || service.paymentApplepay ? (
                                  <div className="flex flex-wrap gap-2">
                                    {service.paymentCard && <span className="px-2 py-0.5 text-foreground rounded text-xs">Card</span>}
                                    {service.paymentCash && <span className="px-2 py-0.5 text-foreground rounded text-xs">Cash</span>}
                                    {service.paymentMobile && <span className="px-2 py-0.5 text-foreground rounded text-xs">Mobile</span>}
                                    {service.paymentEft && <span className="px-2 py-0.5 text-foreground rounded text-xs">EFT — Please contact for more info</span>}
                                    {service.paymentIkhokha && <span className="px-2 py-0.5 text-foreground rounded text-xs">iKhokha</span>}
                                    {service.paymentGpay && <span className="px-2 py-0.5 text-foreground rounded text-xs">G Pay</span>}
                                    {service.paymentSamsungpay && <span className="px-2 py-0.5 text-foreground rounded text-xs">Samsung Pay</span>}
                                    {service.paymentSassa && <span className="px-2 py-0.5 text-foreground rounded text-xs">SASSA</span>}
                                    {service.paymentApplepay && <span className="px-2 py-0.5 text-foreground rounded text-xs">Apple Pay</span>}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Accessibility
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {service.wheelchairAccess || service.parkingAvailability ? (
                                  <div className="flex flex-wrap gap-2">
                                    {service.wheelchairAccess && <span className="px-2 py-0.5 text-foreground rounded text-xs">Wheelchair Access</span>}
                                    {service.parkingAvailability && <span className="px-2 py-0.5 text-foreground rounded text-xs">Parking Available</span>}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Child Friendly
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {service.littleExplorerApproved ? (
                                  <span className="px-2 py-0.5 text-foreground rounded text-xs">with pleasure</span>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                {isMarketsEvents ? "Contact the Organizer" : "Contact"}
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm space-y-1`}>
                                {isMarketsEvents ? (
                                  ((service as any).contactOrganizerName || (service as any).contactOrganizerNumber) ? (
                                    <>
                                      {(service as any).contactOrganizerName && (
                                        <div className="flex items-center justify-between">
                                          <span className="text-muted-foreground">Name:</span>
                                          <span className="text-foreground">{(service as any).contactOrganizerName}</span>
                                        </div>
                                      )}
                                      {(service as any).contactOrganizerNumber && (
                                        <>
                                          <div className="flex items-center justify-between">
                                            <span className="text-muted-foreground">Contact Number:</span>
                                            <a href={`tel:${(service as any).contactOrganizerNumber}`} className="text-foreground hover:underline flex items-center gap-1">
                                              <Phone className="h-3 w-3" />
                                              {(service as any).contactOrganizerNumber}
                                            </a>
                                          </div>
                                          <WhatsAppButton number={(service as any).contactOrganizerNumber} className="mt-2" />
                                        </>
                                      )}
                                    </>
                                  ) : (
                                    fallbackSpan
                                  )
                                ) : service.contactNumber ? (
                                  <>
                                    <div className="flex items-center justify-between">
                                      <span className="text-muted-foreground">Contact Number:</span>
                                      <a href={`tel:${service.contactNumber}`} className="text-foreground hover:underline flex items-center gap-1">
                                        <Phone className="h-3 w-3" />
                                        {service.contactNumber}
                                      </a>
                                    </div>
                                    <WhatsAppButton number={service.contactNumber} className="mt-2" />
                                  </>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>


                            {tierOf(service.accessLevel) >= 2 && (
                              <AddressDropdown
                                address={service.address}
                                province={service.province}
                                postalCode={service.postalCode}
                                country={service.country}
                                worksFromClientAddress={(service as any).worksFromClientAddress}
                              />
                            )}
                              </>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
    );
  };

  // Messages & Alerts button — rendered directly under the Emergency button in
  // both Local and Guest modes. Blinks while there is an unread (latest) message;
  // the blink stops once the inbox is opened and the newest message is seen.
  const messagesAlertsButton = (
    <div className="space-y-2">
      <Button
        variant="default"
        className={hasUnreadNotif ? "w-full bg-yellow-400 hover:bg-yellow-500 text-black font-semibold animate-ay-blink" : "w-full bg-yellow-400 hover:bg-yellow-500 text-black font-semibold"}
        onClick={() => setShowNotifs(true)}
      >
        {hasUnreadNotif && <Bell className="w-4 h-4 mr-2 text-black" />}Messages &amp; Alerts
      </Button>

      {/* Attached "turn on alerts" prompt — shows only while phone alerts are OFF,
          and disappears the moment the user turns them on (pushOn becomes true). */}
      {!pushOn && pushCtx && (
        pushCtx.needsInstall ? (
          <div className="rounded-lg border-2 border-red-500 bg-red-50 p-3 space-y-1">
            <p className="font-semibold text-red-700">🔔 Turn on Alerts so you never miss deals &amp; lucky-draw wins</p>
            <ol className="list-decimal space-y-0.5 pl-5 text-sm text-red-700/90">
              <li>Tap the <strong>Share</strong> button (<span aria-hidden="true">⬆️</span>) at the bottom of Safari.</li>
              <li>Choose <strong>Add to Home Screen</strong>.</li>
              <li>Open <strong>Around You</strong> from your Home Screen, then tap <strong>Turn on Alerts</strong>.</li>
            </ol>
          </div>
        ) : pushCtx.supported ? (
          <Button
            className="w-full animate-pulse bg-red-600 font-semibold text-white hover:bg-red-700"
            onClick={turnOnAlerts}
          >
            🔔 Turn on Alerts
          </Button>
        ) : null
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-brand/10 to-background px-6 pt-3 pb-6">
      <div className="max-w-7xl mx-auto space-y-3 pt-3 pb-6">
        {isLocalMode ? (
          <div className="space-y-3">
            <div className="text-center space-y-1">
              <div className="flex justify-center mb-1"><AppLogo src="/logo-dark.png" size={150} /></div>
              <h1 className="text-3xl font-bold text-foreground">Around You</h1>
              <p className="text-lg text-muted-foreground">Local Guest</p>
            </div>
            <EmergencyButton postalCode={localPostal} />
            {messagesAlertsButton}
            <HelpAssistant isLocal={isLocalMode} />
            <AppInstallButtons />
          </div>
        ) : (
          <>
            <div className="text-center space-y-1">
              <div className="flex justify-center mb-1"><AppLogo src="/logo-dark.png" size={150} /></div>
              <h1 className="text-3xl font-bold text-foreground">Welcome to</h1>
              <p className="text-lg text-muted-foreground">{accommodation!.name}</p>
            </div>
            <EmergencyButton postalCode={accommodation!.postalCode || ""} accommodationId={accommodation!.id} />
            {messagesAlertsButton}
            <HelpAssistant isLocal={isLocalMode} />
            <AppInstallButtons />
            <SuggestionsBanner ownerType="accommodation" ownerId={accommodation!.id} backName={accommodation!.name} />
            <Card>
              <CardContent className="px-3 py-1">
                <div className="mb-4 mx-auto w-full max-w-xl">
                  <ImageCarousel
                    images={[
                      ...(accommodation!.imageUrl ? [accommodation!.imageUrl] : []),
                      ...(accommodation!.imageUrls || []),
                    ]}
                    alt={accommodation!.name}
                    className="w-full aspect-[3/2] object-cover"
                    placeholderClassName="w-full aspect-[3/2]"
                    intervalMs={3000}
                  />
                </div>
                <h3 className="text-lg font-bold text-brand truncate">{accommodation!.name}</h3>

                <Button
                  variant="outline"
                  size="sm"
                  className="w-full mt-3 border-brand dark:border-input"
                  onClick={() => setShowAccInfo((v) => !v)}
                >
                  {showAccInfo ? "Less info" : "More info"}
                </Button>


                {showAccInfo && (
                <div className="mt-4 space-y-2">
                  <DirectionsDropdown
                    latitude={accommodation!.latitude}
                    longitude={accommodation!.longitude}
                  />
                  <AddressDropdown
                    address={accommodation!.address}
                    area={accommodation!.area}
                    province={accommodation!.province}
                    postalCode={accommodation!.postalCode}
                    country={accommodation!.country}
                  />

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Contact
                    </CollapsibleTrigger>
                    <CollapsibleContent className={contentClass}>
                      {accommodation!.primaryContact ? (
                        <div className="space-y-2">
                          <Label htmlFor="accommodation-contact" className="text-sm text-muted-foreground">Contact Number</Label>
                          <div className="flex gap-2 items-center">
                            <Select value={selectedContact || accommodation!.primaryContact} onValueChange={setSelectedContact}>
                              <SelectTrigger id="accommodation-contact" className="flex-1">
                                <SelectValue placeholder="Select contact method" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={accommodation!.primaryContact}>
                                  Primary: {accommodation!.primaryContact}
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            <Button
                              variant="default"
                              size="default"
                              className="bg-brand hover:bg-brand/90 text-brand-foreground"
                              onClick={() => (window.location.href = `tel:${selectedContact || accommodation!.primaryContact}`)}
                            >
                              <Phone className="h-4 w-4 mr-2" />
                              Call
                            </Button>
                          </div>
                          <WhatsAppButton number={selectedContact || accommodation!.primaryContact} />
                        </div>
                      ) : (
                        fallbackSpan
                      )}
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      WiFi Credentials
                    </CollapsibleTrigger>
                    <CollapsibleContent className={`${contentClass} text-sm space-y-1`}>
                      {accommodation!.wifiName ? (
                        <WifiConnect name={accommodation!.wifiName} password={accommodation!.wifiPassword} />
                      ) : (
                        fallbackSpan
                      )}
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Check-in Instructions
                    </CollapsibleTrigger>
                    <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                      {accommodation!.checkInInstructions || fallbackSpan}
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Amenities
                    </CollapsibleTrigger>
                    <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                      {accommodation!.amenities || fallbackSpan}
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Guidelines
                    </CollapsibleTrigger>
                    <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                      {accommodation!.guidelines || fallbackSpan}
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Check-out Instructions
                    </CollapsibleTrigger>
                    <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                      {accommodation!.checkOutInstructions || fallbackSpan}
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Weather
                    </CollapsibleTrigger>
                    <CollapsibleContent className={`${contentClass} text-sm`}>
                      <a
                        href="https://www.weathersa.co.za"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-foreground hover:underline flex items-center gap-1"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Visit WeatherSA
                      </a>
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Tides
                    </CollapsibleTrigger>
                    <CollapsibleContent className={`${contentClass} text-sm`}>
                      <a
                        href="https://www.tides4fishing.com/za"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-foreground hover:underline flex items-center gap-1"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Visit Tides4Fishing
                      </a>
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Facilities
                    </CollapsibleTrigger>
                    <CollapsibleContent className={contentClass}>
                      {accommodation!.facilities && accommodation!.facilities.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {accommodation!.facilities.map((facility) => (
                            <span key={facility} className="px-2 py-0.5 text-foreground rounded text-xs">
                              {facility}
                            </span>
                          ))}
                        </div>
                      ) : (
                        fallbackSpan
                      )}
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                  <HideWhenOptedOut><Collapsible>
                    <CollapsibleTrigger className={triggerClass}>
                      <ChevronDown className="h-4 w-4" />
                      Emergency Numbers
                    </CollapsibleTrigger>
                    <CollapsibleContent className={`${contentClass} space-y-2 max-w-xl`}>
                      {accommodation!.primaryContact || accommodation!.policeContact || accommodation!.doctorContact || (accommodation!.doctors && accommodation!.doctors.length > 0) || accommodation!.ambulanceContact || accommodation!.privateAmbulanceContact || accommodation!.hospitalContact || accommodation!.fireDepartmentContact || accommodation!.snakeCatchersContact || accommodation!.nsriContact || accommodation!.vetContact || (accommodation!.vets && accommodation!.vets.length > 0) || accommodation!.communityWatchContact || accommodation!.localSecurityContact ? (
                        <>
                          {accommodation!.ambulanceContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Public Ambulance:</span>
                              <a href={`tel:${accommodation!.ambulanceContact}`} className="font-medium text-foreground hover:underline">
                                {accommodation!.ambulanceContact}
                              </a>
                            </div>
                          )}
                          {accommodation!.privateAmbulanceContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Private Ambulance:</span>
                              <a href={`tel:${accommodation!.privateAmbulanceContact}`} className="font-medium text-foreground hover:underline">
                                {accommodation!.privateAmbulanceContact}
                              </a>
                            </div>
                          )}
                          {accommodation!.policeContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Police Contact:</span>
                              <a href={`tel:${accommodation!.policeContact}`} className="font-medium text-foreground hover:underline">
                                {accommodation!.policeContact}
                              </a>
                            </div>
                          )}
                          {accommodation!.fireDepartmentContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Fire Department:</span>
                              <a href={`tel:${accommodation!.fireDepartmentContact}`} className="font-medium text-foreground hover:underline">
                                {accommodation!.fireDepartmentContact}
                              </a>
                            </div>
                          )}
                          {accommodation!.primaryContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Primary Contact:</span>
                              <a href={`tel:${accommodation!.primaryContact}`} className="font-medium text-foreground hover:underline">
                                {accommodation!.primaryContact}
                              </a>
                            </div>
                          )}
                          {accommodation!.doctors && accommodation!.doctors.length > 0
                            ? accommodation!.doctors.map((d, i) => (
                                <div key={`doc-${i}`} className="space-y-1 text-sm">
                                  <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground">{d.name ? `Doctor — ${d.name}:` : "Doctor:"}</span>
                                    {d.number && (
                                      <a href={`tel:${d.number}`} className="font-medium text-foreground hover:underline">
                                        {d.number}
                                      </a>
                                    )}
                                  </div>
                                  {d.address && (
                                    <div className="flex items-center justify-between pl-2">
                                      <span className="text-xs text-muted-foreground">{d.address}</span>
                                      <AddressDirectionsButton address={d.address} />
                                    </div>
                                  )}
                                </div>
                              ))
                            : accommodation!.doctorContact && (
                                <div className="flex items-center justify-between text-sm">
                                  <span className="text-muted-foreground">Doctor Contact:</span>
                                  <a href={`tel:${accommodation!.doctorContact}`} className="font-medium text-foreground hover:underline">
                                    {accommodation!.doctorContact}
                                  </a>
                                </div>
                              )}
                          {accommodation!.hospitalContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Hospital Contact:</span>
                              <a href={`tel:${accommodation!.hospitalContact}`} className="font-medium text-foreground hover:underline">
                                {accommodation!.hospitalContact}
                              </a>
                            </div>
                          )}
                          {accommodation!.hospitalAddress && (
                            <div className="flex items-center justify-between pl-2">
                              <span className="text-xs text-muted-foreground">{accommodation!.hospitalAddress}</span>
                              <AddressDirectionsButton address={accommodation!.hospitalAddress} />
                            </div>
                          )}
                          {accommodation!.snakeCatchersContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Snake Catchers:</span>
                              <a href={`tel:${accommodation!.snakeCatchersContact}`} className="font-medium text-foreground hover:underline">{accommodation!.snakeCatchersContact}</a>
                            </div>
                          )}
                          {accommodation!.nsriContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">NSRI:</span>
                              <a href={`tel:${accommodation!.nsriContact}`} className="font-medium text-foreground hover:underline">{accommodation!.nsriContact}</a>
                            </div>
                          )}
                          {accommodation!.vets && accommodation!.vets.length > 0
                            ? accommodation!.vets.map((v, i) => (
                                <div key={`vet-${i}`} className="space-y-1 text-sm">
                                  <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground">{v.name ? `Vet — ${v.name}:` : "Vet:"}</span>
                                    {v.number && (
                                      <a href={`tel:${v.number}`} className="font-medium text-foreground hover:underline">
                                        {v.number}
                                      </a>
                                    )}
                                  </div>
                                  {v.address && (
                                    <div className="flex items-center justify-between pl-2">
                                      <span className="text-xs text-muted-foreground">{v.address}</span>
                                      <AddressDirectionsButton address={v.address} />
                                    </div>
                                  )}
                                </div>
                              ))
                            : accommodation!.vetContact && (
                                <div className="flex items-center justify-between text-sm">
                                  <span className="text-muted-foreground">Vet:</span>
                                  <a href={`tel:${accommodation!.vetContact}`} className="font-medium text-foreground hover:underline">{accommodation!.vetContact}</a>
                                </div>
                              )}
                          {accommodation!.communityWatchContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Community Watch:</span>
                              <a href={`tel:${accommodation!.communityWatchContact}`} className="font-medium text-foreground hover:underline">{accommodation!.communityWatchContact}</a>
                            </div>
                          )}
                          {accommodation!.localSecurityContact && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">Local Security:</span>
                              <a href={`tel:${accommodation!.localSecurityContact}`} className="font-medium text-foreground hover:underline">{accommodation!.localSecurityContact}</a>
                            </div>
                          )}
                        </>
                      ) : (
                        fallbackSpan
                      )}
                    </CollapsibleContent>
                  </Collapsible></HideWhenOptedOut>

                </div>
                )}

                {isAccPartner && !editingProfile && (
                  <div className="mt-3 border-t pt-3">
                    {!showEditGate ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full"
                        onClick={() => setShowEditGate(true)}
                      >
                        Edit my profile
                      </Button>
                    ) : (
                      <div className="space-y-2">
                        <Label htmlFor="ownerEditCode" className="text-sm font-medium">Enter your Edit Code to edit this profile</Label>
                        <div className="flex gap-2">
                          <Input
                            id="ownerEditCode"
                            value={ownerEditCode}
                            onChange={(e) => setOwnerEditCode(e.target.value)}
                            placeholder="Edit Code"
                            autoComplete="off"
                            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void verifyOwnerAndEdit(); } }}
                            className="flex-1"
                          />
                          <Button
                            className="bg-brand hover:bg-brand/90 text-brand-foreground font-semibold"
                            onClick={() => void verifyOwnerAndEdit()}
                            disabled={verifyingOwner}
                          >
                            {verifyingOwner ? "Checking…" : "Unlock"}
                          </Button>
                        </div>
                        <Button variant="ghost" size="sm" className="w-full" onClick={() => { setShowEditGate(false); setOwnerEditCode(""); }}>Cancel</Button>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}

        <div className="space-y-3">
          {BOOKINGS_ANY_ENABLED && SHOW_MY_BOOKINGS_BUTTON && <Button className="w-full bg-brand hover:bg-brand/90 text-brand-foreground font-semibold" onClick={() => setShowMyBookings(true)}>Bookings / Pre-Orders I have made</Button>}
          <Button className="w-full bg-brand hover:bg-brand/90 text-brand-foreground font-semibold" onClick={() => setShowMyStamps(true)}>My Stamp Cards</Button>

          <Tabs value={activeTab} onValueChange={(v) => { setActiveTab(v); fireEvent("category_view", { entityType: v }); setTimeout(() => signOutAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }} className="w-full space-y-2">
            <TabsList className="flex flex-col w-full gap-2 bg-transparent p-0" style={{ height: "auto" }}>
              <TabsTrigger value="restaurants" className={GREEN_TAB}>Restaurants/​Takeaways ({filteredRestaurants.length})</TabsTrigger>
              <TabsTrigger value="attractions" className={GREEN_TAB}>Attractions/​Activities ({filteredAttractions.length})</TabsTrigger>
              <TabsTrigger value="marketsevents" className={GREEN_TAB}>Markets/​Events ({marketsEventsServices.length})</TabsTrigger>
              <TabsTrigger value="services" className={GREEN_TAB}>Business/​Services ({bizServices.length})</TabsTrigger>
              <TabsTrigger value="retail" className={GREEN_TAB}>Retail/​Shops ({retailServices.length})</TabsTrigger>
              <TabsTrigger value="realestate" className={GREEN_TAB}>Real Estate ({realEstateCount})</TabsTrigger>
              {isLocalMode && SHOW_LOCAL_ACCOMMODATION_TAB && (
                <TabsTrigger value="accommodation" className={GREEN_TAB}>Accommodation/​Caravan Parks ({localAccommodations.length})</TabsTrigger>
              )}
              <TabsTrigger value="nonprofit" className={GREEN_TAB}>NPO / PBO ({npoServices.length})</TabsTrigger>
            </TabsList>
            <div ref={signOutAnchorRef} className="scroll-mt-2">
              <Button variant="outline" className="w-full" onClick={async () => { await signOut(); window.location.href = "/"; }}>Sign out</Button>
            </div>
          {isLocalMode ? (
            <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-4">
              <Label className="text-lg font-medium">Local Partners</Label>
              <div className="w-full md:flex-1 md:max-w-md space-y-2">
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>Radius: {radiusKm[0]} km</span>
                </div>
                <Slider value={radiusKm} onValueChange={setRadiusKm} min={10} max={50} step={5} className="w-full" />
              </div>
            </div>
          ) : (
            <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-4">
              <Label className="text-lg font-medium">Nearby Partners</Label>
              <div className="w-full md:flex-1 md:max-w-md space-y-2">
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>Radius: {radiusKm[0]} km</span>
                </div>
                <Slider value={radiusKm} onValueChange={setRadiusKm} min={10} max={150} step={5} className="w-full" />
              </div>
            </div>
          )}

          <div className="space-y-1">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4" />
              <Input
                placeholder={voiceListening ? "Listening…" : "Search…"}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`pl-10 ${voiceSupported ? "pr-10" : ""} border-brand focus-visible:border-brand${searchQuery ? " text-brand" : ""}`}
              />
              {voiceSupported && (
                <button
                  type="button"
                  onClick={startVoiceSearch}
                  aria-label={voiceListening ? "Stop voice search" : "Search by voice"}
                  title={voiceListening ? "Stop" : "Search by voice"}
                  className={`absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center w-7 h-7 rounded-full transition-colors ${voiceListening ? "bg-brand text-brand-foreground animate-pulse" : "text-muted-foreground hover:text-brand"}`}
                >
                  <Mic className="w-4 h-4" />
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground leading-snug whitespace-normal break-words">
              Search restaurants, business/services and attractions by name, cuisine, category or description.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="sortBy" className="text-sm text-muted-foreground">Sort by</label>
            <select
              id="sortBy"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "alphabetical" | "discounts" | "stampcards")}
              className="h-9 rounded-md border bg-background px-2 text-sm"
            >
              <option value="alphabetical">Alphabetical</option>
              <option value="discounts">Discounts</option>
              <option value="stampcards">My Stamp Cards</option>
            </select>
            {(sortBy !== "alphabetical" || searchQuery.trim()) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-9"
                onClick={() => { setMinRating(0); setSortBy("alphabetical"); setSearchQuery(""); }}
              >
                Clear
              </Button>
            )}
          </div>

            {isLocalMode && SHOW_LOCAL_ACCOMMODATION_TAB && (
              <TabsContent value="accommodation" className="space-y-2 mt-3" {...swipeHandlers}>
                {localAccommodations.length === 0 ? (
                  <Card>
                    <CardContent className="p-8 text-center text-muted-foreground">
                      No accommodation or caravan parks found within 50km
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-2">
                    {localAccommodations.map((acc) => (
                      <Card key={acc.id} className="border-l-4 border-l-brand dark:bg-[#0e2638] dark:border-y-[#1e4a6b] dark:border-r-[#1e4a6b] hover:shadow-md transition-shadow">
                        <CardContent className="px-3 py-1">
                          <div className="flex flex-col sm:flex-row gap-1.5">
                            <ImageCarousel
                              images={acc.imageUrls && acc.imageUrls.length > 0 ? acc.imageUrls : (acc.imageUrl ? [acc.imageUrl] : [])}
                              alt={acc.name}
                              className="w-full sm:w-28 h-40 sm:h-28 object-cover rounded flex-shrink-0"
                              placeholderClassName="w-full sm:w-28 h-40 sm:h-28 rounded flex-shrink-0"
                              intervalMs={3000}
                            />
                            <div className="flex-1 min-w-0 space-y-1">
                              <h4 className="text-lg font-bold text-brand">{acc.name}</h4>
                              <div className="text-sm text-muted-foreground space-y-1">
                                {acc.area && <div><span className="font-medium text-foreground">Area:</span> {acc.area}</div>}
                                {acc.province && <div><span className="font-medium text-foreground">Province:</span> {acc.province}</div>}
                                {acc.country && <div><span className="font-medium text-foreground">Country:</span> {acc.country}</div>}
                                {acc.postalCode && <div><span className="font-medium text-foreground">Postal Code:</span> {acc.postalCode}</div>}
                                {acc.contact && <div><span className="font-medium text-foreground">Contact:</span> {acc.contact}</div>}
                              </div>
                              {acc.facilities && acc.facilities.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {acc.facilities.map((f, i) => (
                                    <span key={i} className="px-2 py-0.5 text-xs rounded bg-muted text-foreground">{f}</span>
                                  ))}
                                </div>
                              )}
                              {acc.description && <p className="text-sm whitespace-pre-wrap break-words">{acc.description}</p>}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </TabsContent>
            )}

            <TabsContent value="realestate" className="space-y-2 mt-3">
              <EstateAgenciesBrowse />
            </TabsContent>

            <TabsContent value="nonprofit" className="space-y-2 mt-3" {...swipeHandlers}>
              {npoServices.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center text-muted-foreground">
                    {searchQuery.trim() ? "No NPO / PBO listings match your search" : `No NPO / PBO listings found within ${radiusKm[0]}km`}
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {npoServices.map((s) => renderServiceCard(s, "nonprofit"))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="marketsevents" className="space-y-2 mt-3" {...swipeHandlers}>
              {marketsEventsServices.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center text-muted-foreground">
                    {searchQuery.trim() ? "No Markets / Events listings match your search" : "No Markets / Events listings yet"}
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {marketsEventsServices.map((s) => renderServiceCard(s, "marketsevents"))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="restaurants" className="space-y-2 mt-3" {...swipeHandlers}>
              {filteredRestaurants.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center text-muted-foreground">
                    {searchQuery.trim() ? "No restaurants match your search" : `No restaurants found within ${radiusKm[0]}km`}
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {filteredRestaurants.map((restaurant) => (
                    <Card key={restaurant.id} className="border-l-4 border-l-brand dark:bg-[#0e2638] dark:border-y-[#1e4a6b] dark:border-r-[#1e4a6b] hover:shadow-md transition-shadow active:scale-[0.98] transition-transform">
                      <CardContent className="px-3 py-1">
                        <div className="flex flex-col sm:flex-row gap-1.5">
                          <ImageCarousel
                            images={restaurant.imageUrls && restaurant.imageUrls.length > 0 ? restaurant.imageUrls : (restaurant.imageUrl ? [restaurant.imageUrl] : [])}
                            alt={restaurant.name}
                            className="w-full sm:w-20 h-32 sm:h-20 object-cover rounded flex-shrink-0"
                            placeholderClassName="w-full sm:w-20 h-32 sm:h-20 rounded flex-shrink-0"
                            intervalMs={3000}
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-lg font-bold text-brand truncate">{restaurant.name}</h4>
                              <SupportBadge orgName={restaurant.supportOrgName} />
                              {restaurant.littleExplorerApproved && <span title="Child Friendly">👶</span>}
                            </div>

                            {false && (
                            <StarRating
                              entityType="restaurant"
                              entityId={Number(restaurant.id)}
                              summary={ratings[ratingKey("restaurant", restaurant.id)]}
                              onRated={applyRatingSummary}
                              readOnly={restaurant.accessLevel === "Booking" && (restaurant.bookingItems?.length ?? 0) > 0}
                            />
                            )}
                            {BOOKINGS_ENABLED && (restaurant.offersBookings || restaurant.accessLevel === "Booking") && (restaurant.bookingItems?.length ?? 0) > 0 && (
                              <Button
                                size="sm"
                                className="bg-brand hover:bg-brand/90 text-brand-foreground w-full sm:w-auto"
                                onClick={() => setBookingFor({ entityType: "restaurant", entityId: Number(restaurant.id), entityName: restaurant.name, items: (restaurant.bookingItems || []) as BookItem[] })}
                              >
                                Click here to book at this establishment.
                              </Button>
                            )}
                            {BOOKINGS_ENABLED && <RestaurantPreOrder entity={restaurant as any} entityType="restaurant" />}
                            {discOffered(restaurant) && (
                              <Button
                                size="sm"
                                className="w-full sm:w-auto bg-brand hover:bg-brand/90 text-brand-foreground font-semibold"
                                onClick={() => setRedeemFor({ entityType: "restaurant", entityId: Number(restaurant.id), entityName: restaurant.name, discount: discOffered(restaurant), discountCode: discCode(restaurant) })}
                              >
                                Redeem discount
                              </Button>
                            )}
                            <Button variant="outline" size="sm" className="w-full sm:w-auto border-brand dark:border-input" onClick={() => toggleCard("restaurant:" + restaurant.id)}>
                              {expandedCards.has("restaurant:" + restaurant.id) ? "Less info" : "More info"}
                            </Button>
                            {expandedCards.has("restaurant:" + restaurant.id) && (
                              <>
                            <SuggestionsBanner ownerType="restaurant" ownerId={Number(restaurant.id)} backName={restaurant.name} />

                            {tierOf(restaurant.accessLevel) >= 2 && (
                              <DirectionsDropdown
                                latitude={restaurant.latitude}
                                longitude={restaurant.longitude}
                              />
                            )}

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={(discOffered(restaurant) || discCode(restaurant)) ? `${triggerClass} bg-brand hover:bg-brand/90 text-brand-foreground font-semibold rounded-lg px-3 py-2` : triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Discount and Discount Code
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm`}>
                                {discOffered(restaurant) || discCode(restaurant) ? (
                                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-1 px-3 py-2 bg-brand/10 border border-brand rounded-lg">
                                    {discOffered(restaurant) && (
                                      <div className="flex items-center gap-1.5 text-foreground min-w-0">
                                        <Tag className="h-4 w-4 shrink-0 mt-0.5" />
                                        <span className="font-semibold text-sm break-words min-w-0">{discOffered(restaurant)}</span>
                                      </div>
                                    )}
                                    {discCode(restaurant) && (
                                      <div className="flex items-center gap-1">
                                        <span className="text-xs text-muted-foreground">Code:</span>
                                        <span className="px-2 py-0.5 bg-brand text-brand-foreground rounded font-mono text-xs font-bold">
                                          {discCode(restaurant)}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Description
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {restaurant.description || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            {restaurant.serviceDelivery && (
                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Delivery
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground whitespace-pre-line`}>
                                {(restaurant as any).deliveryPrice || "Delivery available"}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>
                            )}

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Trading Hours
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground whitespace-pre-line`}>
                                {restaurant.tradingHours || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Public Holidays
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground whitespace-pre-line`}>
                                {restaurant.publicHolidays || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Cuisine Types
                              </CollapsibleTrigger>
                              <CollapsibleContent className={contentClass}>
                                {restaurant.cuisineTypes.length > 0 ? (
                                  <div className="flex flex-wrap gap-2">
                                    {restaurant.cuisineTypes.map((cuisine) => (
                                      <span key={cuisine} className="px-2 py-0.5 text-foreground rounded text-xs">
                                        {cuisine}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            {restaurant.atmosphere && restaurant.atmosphere.length > 0 && (
                              <HideWhenOptedOut><Collapsible>
                                <CollapsibleTrigger className={triggerClass}>
                                  <ChevronDown className="h-4 w-4" />
                                  Atmosphere / Vibe
                                </CollapsibleTrigger>
                                <CollapsibleContent className={contentClass}>
                                  <div className="flex flex-wrap gap-2">
                                    {restaurant.atmosphere.map((a: string) => (
                                      <span key={a} className="px-2 py-0.5 text-foreground rounded text-xs">{a}</span>
                                    ))}
                                  </div>
                                </CollapsibleContent>
                              </Collapsible></HideWhenOptedOut>
                            )}

                            {restaurant.features && restaurant.features.length > 0 && (
                              <HideWhenOptedOut><Collapsible>
                                <CollapsibleTrigger className={triggerClass}>
                                  <ChevronDown className="h-4 w-4" />
                                  Features
                                </CollapsibleTrigger>
                                <CollapsibleContent className={contentClass}>
                                  <div className="flex flex-wrap gap-2">
                                    {restaurant.features.map((f: string) => (
                                      <span key={f} className="px-2 py-0.5 text-foreground rounded text-xs">{f}</span>
                                    ))}
                                  </div>
                                </CollapsibleContent>
                              </Collapsible></HideWhenOptedOut>
                            )}

                            {restaurant.dietaryOptions && restaurant.dietaryOptions.length > 0 && (
                              <HideWhenOptedOut><Collapsible>
                                <CollapsibleTrigger className={triggerClass}>
                                  <ChevronDown className="h-4 w-4" />
                                  Dietary Options
                                </CollapsibleTrigger>
                                <CollapsibleContent className={contentClass}>
                                  <div className="flex flex-wrap gap-2">
                                    {restaurant.dietaryOptions.map((d: string) => (
                                      <span key={d} className="px-2 py-0.5 text-foreground rounded text-xs">{d}</span>
                                    ))}
                                  </div>
                                </CollapsibleContent>
                              </Collapsible></HideWhenOptedOut>
                            )}

                            {restaurant.chefRecommendation && (
                              <HideWhenOptedOut><Collapsible>
                                <CollapsibleTrigger className={triggerClass}>
                                  <ChevronDown className="h-4 w-4" />
                                  Chef&apos;s Recommendation
                                </CollapsibleTrigger>
                                <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground whitespace-pre-line`}>
                                  {restaurant.chefRecommendation}
                                </CollapsibleContent>
                              </Collapsible></HideWhenOptedOut>
                            )}

                            {BOOKINGS_ENABLED && restaurant.offersBookings && (
                              <div className="mt-1">
                                <span className="inline-block px-2 py-0.5 text-foreground rounded text-xs font-medium">Takes bookings</span>
                              </div>
                            )}

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Restaurant/Takeaway Type
                              </CollapsibleTrigger>
                              <CollapsibleContent className={contentClass}>
                                {restaurant.restaurantType && restaurant.restaurantType.length > 0 ? (
                                  <div className="flex flex-wrap gap-2">
                                    {restaurant.restaurantType.map((rt) => (
                                      <span key={rt} className="px-2 py-0.5 text-foreground rounded text-xs">
                                        {rt}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Menu Link
                              </CollapsibleTrigger>
                              <CollapsibleContent className={contentClass}>
                                {restaurant.menuLink ? (
                                  <a
                                    href={restaurant.menuLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-foreground hover:underline flex items-center gap-1 text-sm"
                                  >
                                    <ExternalLink className="h-3 w-3 flex-shrink-0" />
                                    <span className="break-all">{restaurant.menuLink}</span>
                                  </a>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Menu (PDF)
                              </CollapsibleTrigger>
                              <CollapsibleContent className={contentClass}>
                                {restaurant.menuPdfUrls && restaurant.menuPdfUrls.length > 0 ? (
                                  <div className="space-y-1">
                                    {restaurant.menuPdfUrls.map((url, i) => (
                                      <a
                                        key={url + i}
                                        href={url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-foreground hover:underline flex items-center gap-1 text-sm"
                                      >
                                        <ExternalLink className="h-3 w-3 flex-shrink-0" />
                                        <span>View menu — page {i + 1}</span>
                                      </a>
                                    ))}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Payment Options
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {restaurant.paymentCard || restaurant.paymentCash || restaurant.paymentMobile || restaurant.paymentEft || restaurant.paymentIkhokha || restaurant.paymentGpay || restaurant.paymentSamsungpay || restaurant.paymentSassa || restaurant.paymentApplepay ? (
                                  <div className="flex flex-wrap gap-2">
                                    {restaurant.paymentCard && <span className="px-2 py-0.5 text-foreground rounded text-xs">Card</span>}
                                    {restaurant.paymentCash && <span className="px-2 py-0.5 text-foreground rounded text-xs">Cash</span>}
                                    {restaurant.paymentMobile && <span className="px-2 py-0.5 text-foreground rounded text-xs">Mobile</span>}
                                    {restaurant.paymentEft && <span className="px-2 py-0.5 text-foreground rounded text-xs">EFT — Please contact for more info</span>}
                                    {restaurant.paymentIkhokha && <span className="px-2 py-0.5 text-foreground rounded text-xs">iKhokha</span>}
                                    {restaurant.paymentGpay && <span className="px-2 py-0.5 text-foreground rounded text-xs">G Pay</span>}
                                    {restaurant.paymentSamsungpay && <span className="px-2 py-0.5 text-foreground rounded text-xs">Samsung Pay</span>}
                                    {restaurant.paymentSassa && <span className="px-2 py-0.5 text-foreground rounded text-xs">SASSA</span>}
                                    {restaurant.paymentApplepay && <span className="px-2 py-0.5 text-foreground rounded text-xs">Apple Pay</span>}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Service Options
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {restaurant.serviceDineIn || restaurant.serviceTakeaway ? (
                                  <div className="flex flex-wrap gap-2">
                                    {restaurant.serviceDineIn && <span className="px-2 py-0.5 text-foreground rounded text-xs">Dine-in</span>}
                                    {restaurant.serviceTakeaway && <span className="px-2 py-0.5 text-foreground rounded text-xs">Takeaway</span>}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Accessibility
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {restaurant.wheelchairAccess || restaurant.parkingAvailability ? (
                                  <div className="flex flex-wrap gap-2">
                                    {restaurant.wheelchairAccess && <span className="px-2 py-0.5 text-foreground rounded text-xs">Wheelchair Access</span>}
                                    {restaurant.parkingAvailability && <span className="px-2 py-0.5 text-foreground rounded text-xs">Parking Available</span>}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Child Friendly
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {restaurant.littleExplorerApproved ? (
                                  <span className="px-2 py-0.5 text-foreground rounded text-xs">with pleasure</span>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                WiFi Credentials
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm space-y-1`}>
                                {restaurant.wifiNetwork ? (
                                  <WifiConnect name={restaurant.wifiNetwork} password={restaurant.wifiPassword} />
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Contact
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm space-y-1`}>
                                {restaurant.contactNumber ? (
                                  <>
                                    <div className="flex items-center justify-between">
                                      <span className="text-muted-foreground">Contact Number:</span>
                                      <a href={`tel:${restaurant.contactNumber}`} className="text-foreground hover:underline flex items-center gap-1">
                                        <Phone className="h-3 w-3" />
                                        {restaurant.contactNumber}
                                      </a>
                                    </div>
                                    <WhatsAppButton number={restaurant.contactNumber} className="mt-2" />
                                  </>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>


                            {tierOf(restaurant.accessLevel) >= 2 && (
                              <AddressDropdown
                                address={restaurant.address}
                                province={restaurant.province}
                                postalCode={restaurant.postalCode}
                                country={restaurant.country}
                                worksFromClientAddress={(restaurant as any).worksFromClientAddress}
                              />
                            )}


                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Social Media
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm space-y-2`}>
                                {restaurant.socialsWebsite || restaurant.socialsInstagram || restaurant.socialsTwitter || restaurant.socialsYoutube || restaurant.socialsTiktok ? (
                                  <>
                                    {restaurant.socialsWebsite && (
                                      <div className="flex items-center gap-2">
                                        <Globe className="h-3 w-3 flex-shrink-0" />
                                        <a href={restaurant.socialsWebsite} target="_blank" rel="noopener noreferrer" className="text-foreground hover:underline flex items-center gap-1 break-all">
                                          Website <ExternalLink className="h-3 w-3 flex-shrink-0" />
                                        </a>
                                      </div>
                                    )}
                                    {restaurant.socialsInstagram && (
                                      <div className="flex items-center gap-2">
                                        <Instagram className="h-3 w-3 flex-shrink-0" />
                                        <a href={restaurant.socialsInstagram} target="_blank" rel="noopener noreferrer" className="text-foreground hover:underline flex items-center gap-1 break-all">
                                          Instagram <ExternalLink className="h-3 w-3 flex-shrink-0" />
                                        </a>
                                      </div>
                                    )}
                                    {restaurant.socialsTwitter && (
                                      <div className="flex items-center gap-2">
                                        <Twitter className="h-3 w-3 flex-shrink-0" />
                                        <a href={restaurant.socialsTwitter} target="_blank" rel="noopener noreferrer" className="text-foreground hover:underline flex items-center gap-1 break-all">
                                          X (Twitter) <ExternalLink className="h-3 w-3 flex-shrink-0" />
                                        </a>
                                      </div>
                                    )}
                                    {restaurant.socialsYoutube && (
                                      <div className="flex items-center gap-2">
                                        <Youtube className="h-3 w-3 flex-shrink-0" />
                                        <a href={restaurant.socialsYoutube} target="_blank" rel="noopener noreferrer" className="text-foreground hover:underline flex items-center gap-1 break-all">
                                          YouTube <ExternalLink className="h-3 w-3 flex-shrink-0" />
                                        </a>
                                      </div>
                                    )}
                                    {restaurant.socialsTiktok && (
                                      <div className="flex items-center gap-2">
                                        <Music className="h-3 w-3 flex-shrink-0" />
                                        <a href={restaurant.socialsTiktok} target="_blank" rel="noopener noreferrer" className="text-foreground hover:underline flex items-center gap-1 break-all">
                                          TikTok <ExternalLink className="h-3 w-3 flex-shrink-0" />
                                        </a>
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>
                              </>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="services" className="space-y-2 mt-3" {...swipeHandlers}>
              {bizServices.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center text-muted-foreground">
                    {searchQuery.trim() ? "No business/services match your search" : `No business/services found within ${radiusKm[0]}km`}
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {bizServices.map((s) => renderServiceCard(s, "service"))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="retail" className="space-y-2 mt-3" {...swipeHandlers}>
              {retailServices.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center text-muted-foreground">
                    {searchQuery.trim() ? "No retail match your search" : `No retail found within ${radiusKm[0]}km`}
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {retailServices.map((s) => renderServiceCard(s, "retail"))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="attractions" className="space-y-2 mt-3" {...swipeHandlers}>
              {filteredAttractions.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center text-muted-foreground">
                    {searchQuery.trim() ? "No attractions match your search" : `No attractions found within ${radiusKm[0]}km`}
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {filteredAttractions.map((attraction) => (
                    <Card key={attraction.id} className="border-l-4 border-l-brand dark:bg-[#0e2638] dark:border-y-[#1e4a6b] dark:border-r-[#1e4a6b] hover:shadow-md transition-shadow active:scale-[0.98] transition-transform">
                      <CardContent className="px-3 py-1">
                        <div className="flex flex-col sm:flex-row gap-1.5">
                          <ImageCarousel
                            images={attraction.imageUrls && attraction.imageUrls.length > 0 ? attraction.imageUrls : (attraction.imageUrl ? [attraction.imageUrl] : [])}
                            alt={attraction.name}
                            className="w-full sm:w-20 h-32 sm:h-20 object-cover rounded flex-shrink-0"
                            placeholderClassName="w-full sm:w-20 h-32 sm:h-20 rounded flex-shrink-0"
                            intervalMs={3000}
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-lg font-bold text-brand truncate">{attraction.name}</h4>
                              <SupportBadge orgName={attraction.supportOrgName} />
                            </div>

                            {false && (
                            <StarRating
                              entityType="attraction"
                              entityId={Number(attraction.id)}
                              summary={ratings[ratingKey("attraction", attraction.id)]}
                              onRated={applyRatingSummary}
                              readOnly={attraction.accessLevel === "Booking"}
                            />
                            )}
                            {bookingsEnabledFor(attraction.name) && (attraction.offersBookings || attraction.accessLevel === "Booking") && (attraction.bookingItems?.length ?? 0) > 0 && (
                              <Button
                                size="sm"
                                className="bg-brand hover:bg-brand/90 text-brand-foreground w-full sm:w-auto"
                                onClick={() => setBookingFor({ entityType: "attraction", entityId: Number(attraction.id), entityName: attraction.name, items: (attraction.bookingItems || []) as BookItem[] })}
                              >
                                Click here to book at this establishment.
                              </Button>
                            )}
                            {bookingsEnabledFor(attraction.name) && <RestaurantPreOrder entity={attraction as any} entityType="attraction" />}
                            {discOffered(attraction) && (
                              <Button
                                size="sm"
                                className="w-full sm:w-auto bg-brand hover:bg-brand/90 text-brand-foreground font-semibold"
                                onClick={() => setRedeemFor({ entityType: "attraction", entityId: Number(attraction.id), entityName: attraction.name, discount: discOffered(attraction), discountCode: discCode(attraction) })}
                              >
                                Redeem discount
                              </Button>
                            )}
                            <Button variant="outline" size="sm" className="w-full sm:w-auto border-brand dark:border-input" onClick={() => toggleCard("attraction:" + attraction.id)}>
                              {expandedCards.has("attraction:" + attraction.id) ? "Less info" : "More info"}
                            </Button>
                            {expandedCards.has("attraction:" + attraction.id) && (
                              <>
                            <SuggestionsBanner ownerType="attraction" ownerId={Number(attraction.id)} backName={attraction.name} />

                            {tierOf(attraction.accessLevel) >= 2 && (
                              <DirectionsDropdown
                                latitude={attraction.latitude}
                                longitude={attraction.longitude}
                              />
                            )}

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={(discOffered(attraction) || discCode(attraction)) ? `${triggerClass} bg-brand hover:bg-brand/90 text-brand-foreground font-semibold rounded-lg px-3 py-2` : triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Discount and Discount Code
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm`}>
                                {discOffered(attraction) || discCode(attraction) ? (
                                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-1 px-3 py-2 bg-brand/10 border border-brand rounded-lg">
                                    {discOffered(attraction) && (
                                      <div className="flex items-center gap-1.5 text-foreground min-w-0">
                                        <Tag className="h-4 w-4 shrink-0 mt-0.5" />
                                        <span className="font-semibold text-sm break-words min-w-0">{discOffered(attraction)}</span>
                                      </div>
                                    )}
                                    {discCode(attraction) && (
                                      <div className="flex items-center gap-1">
                                        <span className="text-xs text-muted-foreground">Code:</span>
                                        <span className="px-2 py-0.5 bg-brand text-brand-foreground rounded font-mono text-xs font-bold">
                                          {discCode(attraction)}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Description
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {attraction.description || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Trading Hours
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground whitespace-pre-line`}>
                                {attraction.tradingHours || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Public Holidays
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground whitespace-pre-line`}>
                                {attraction.publicHolidays || fallbackSpan}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Attraction Categories
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {attraction.attractionType && attraction.attractionType.length > 0 ? (
                                  <div className="flex flex-wrap gap-2">
                                    {attraction.attractionType.map((type) => (
                                      <span key={type} className="px-2 py-0.5 text-foreground rounded text-xs">
                                        {type}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            {bookingsEnabledFor(attraction.name) && attraction.offersBookings && (
                              <div className="mt-1">
                                <span className="inline-block px-2 py-0.5 text-foreground rounded text-xs font-medium">Takes bookings</span>
                              </div>
                            )}

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Payment Options
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {attraction.paymentCard || attraction.paymentCash || attraction.paymentMobile || attraction.paymentEft || attraction.paymentIkhokha || attraction.paymentGpay || attraction.paymentSamsungpay || attraction.paymentSassa || attraction.paymentApplepay ? (
                                  <div className="flex flex-wrap gap-2">
                                    {attraction.paymentCard && <span className="px-2 py-0.5 text-foreground rounded text-xs">Card</span>}
                                    {attraction.paymentCash && <span className="px-2 py-0.5 text-foreground rounded text-xs">Cash</span>}
                                    {attraction.paymentMobile && <span className="px-2 py-0.5 text-foreground rounded text-xs">Mobile</span>}
                                    {attraction.paymentEft && <span className="px-2 py-0.5 text-foreground rounded text-xs">EFT — Please contact for more info</span>}
                                    {attraction.paymentIkhokha && <span className="px-2 py-0.5 text-foreground rounded text-xs">iKhokha</span>}
                                    {attraction.paymentGpay && <span className="px-2 py-0.5 text-foreground rounded text-xs">G Pay</span>}
                                    {attraction.paymentSamsungpay && <span className="px-2 py-0.5 text-foreground rounded text-xs">Samsung Pay</span>}
                                    {attraction.paymentSassa && <span className="px-2 py-0.5 text-foreground rounded text-xs">SASSA</span>}
                                    {attraction.paymentApplepay && <span className="px-2 py-0.5 text-foreground rounded text-xs">Apple Pay</span>}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Accessibility
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {attraction.wheelchairAccess || attraction.parkingAvailability ? (
                                  <div className="flex flex-wrap gap-2">
                                    {attraction.wheelchairAccess && <span className="px-2 py-0.5 text-foreground rounded text-xs">Wheelchair Access</span>}
                                    {attraction.parkingAvailability && <span className="px-2 py-0.5 text-foreground rounded text-xs">Parking Available</span>}
                                  </div>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Child Friendly
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm text-muted-foreground`}>
                                {attraction.littleExplorerApproved ? (
                                  <span className="px-2 py-0.5 text-foreground rounded text-xs">with pleasure</span>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>

                            <HideWhenOptedOut><Collapsible>
                              <CollapsibleTrigger className={triggerClass}>
                                <ChevronDown className="h-4 w-4" />
                                Contact
                              </CollapsibleTrigger>
                              <CollapsibleContent className={`${contentClass} text-sm space-y-1`}>
                                {attraction.contactNumber ? (
                                  <>
                                    <div className="flex items-center justify-between">
                                      <span className="text-muted-foreground">Contact Number:</span>
                                      <a href={`tel:${attraction.contactNumber}`} className="text-foreground hover:underline flex items-center gap-1">
                                        <Phone className="h-3 w-3" />
                                        {attraction.contactNumber}
                                      </a>
                                    </div>
                                    <WhatsAppButton number={attraction.contactNumber} className="mt-2" />
                                  </>
                                ) : (
                                  fallbackSpan
                                )}
                              </CollapsibleContent>
                            </Collapsible></HideWhenOptedOut>


                            {tierOf(attraction.accessLevel) >= 2 && (
                              <AddressDropdown
                                address={attraction.address}
                                province={attraction.province}
                                postalCode={attraction.postalCode}
                                country={attraction.country}
                                worksFromClientAddress={(attraction as any).worksFromClientAddress}
                              />
                            )}
                              </>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>
        </div>
        {bookingFor && (
          <BookingModal
            onClose={() => setBookingFor(null)}
            entityType={bookingFor.entityType}
            entityId={bookingFor.entityId}
            entityName={bookingFor.entityName}
            items={bookingFor.items}
          />
        )}
        {redeemFor && (
          <RedeemModal
            onClose={() => { setRedeemFor(null); maybeRepromptAlerts(); }}
            entityType={redeemFor.entityType}
            entityId={redeemFor.entityId}
            entityName={redeemFor.entityName}
            discount={redeemFor.discount}
            discountCode={redeemFor.discountCode}
          />
        )}
        {showMyBookings && <MyBookingsModal onClose={() => setShowMyBookings(false)} />}
        {showMyStamps && <MyStampCardsModal onClose={() => setShowMyStamps(false)} isLocal={isLocalMode} />}
{showNotifs && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setShowNotifs(false)}>
            <Card className="w-full max-w-md max-h-[85vh] overflow-y-auto border-t-8 border-t-yellow-400 rounded-2xl" onClick={(e) => e.stopPropagation()}>
              <CardContent className="p-5 space-y-4">
                <div className="relative flex flex-col items-center text-center gap-2">
                  <Button variant="ghost" size="sm" className="absolute right-0 top-0 h-8 w-8 p-0 text-lg" onClick={() => setShowNotifs(false)} aria-label="Close">✕</Button>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/around-you-logo.png" alt="Around You" className="h-14 w-auto" />
                  <h3 className="text-xl font-extrabold">📣 Messages &amp; Alerts</h3>
                </div>
                {notifLoading ? (
                  <p className="text-base text-center text-muted-foreground py-6">Loading…</p>
                ) : notifItems.length === 0 ? (
                  <p className="text-base text-center text-muted-foreground py-6">No messages yet.</p>
                ) : (
                  <div className="space-y-3">
                    {[...notifItems].sort((a, b) => {
                      const an = Number(a.id) > newBaseline, bn = Number(b.id) > newBaseline;
                      if (an !== bn) return an ? -1 : 1;            // unread pinned to the top
                      if (an) return Number(b.id) - Number(a.id);   // newest unread first
                      return Number(a.id) - Number(b.id);           // read: oldest -> newest (latest at the bottom)
                    }).map((n) => {
                      const tab = notifTab(n);
                      const isNew = Number(n.id) > newBaseline;
                      return (
                      <div
                        key={n.id}
                        onClick={() => { if (tab) openNotif(n); }}
                        className={`rounded-xl border border-border border-l-4 p-4 ${isNew ? "border-l-yellow-400 bg-yellow-50 dark:bg-yellow-400/10" : "border-l-muted-foreground/30 bg-muted/20 opacity-75"} ${tab ? "cursor-pointer hover:bg-muted/50 transition-colors" : ""}`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-lg font-bold text-foreground leading-snug flex items-center gap-2 flex-wrap">
                            {isNew && <span className="inline-block shrink-0 rounded bg-yellow-400 text-black text-[10px] font-extrabold uppercase tracking-wide px-1.5 py-0.5">New</span>}
                            <span>{n.title}</span>
                          </p>
                          <span className="text-xs shrink-0 text-muted-foreground">{notifTimeAgo(n.createdAt)}</span>
                        </div>
                        {n.body && <p className="text-base mt-1.5 text-foreground/90 whitespace-pre-wrap leading-relaxed">{n.body}</p>}
                        {Array.isArray(n.images) && n.images.length > 0 && (
                          <div className="flex gap-2 flex-wrap mt-2">
                            {n.images.map((src, i) => (
                              // eslint-disable-next-line @next/next/no-img-element
                              <a key={i} href={src} target="_blank" rel="noreferrer" className="block" onClick={(e) => e.stopPropagation()}>
                                <img src={src} alt="" className="w-24 h-24 object-cover rounded-lg border border-border" />
                              </a>
                            ))}
                          </div>
                        )}
                        {tab && <p className="text-sm font-bold text-brand mt-2">Tap to see it &rarr;</p>}
                      </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
        <SwipeIndicator show={filteredRestaurants.length > 0 || filteredServices.length > 0 || filteredAttractions.length > 0} />
      </div>
    </div>
  );
}

// StarRating is the guest-facing, tap-to-rate widget. Deliberately NOT used on
// the Accommodation card above — guests rate Restaurants, Services and
// Attractions only.
//
// One tap submits immediately (no separate save button: on mobile a second tap
// is a second chance to lose the vote). Once submitted, the server returns the
// recalculated summary, which replaces the local copy.
//
// Re-voting is allowed and overwrites the previous vote — the DB's unique
// constraint on (entity_type, entity_id, voter_key) means it updates rather
// than stacking a second vote.
function StarRating({
  entityType,
  entityId,
  summary,
  onRated,
  readOnly = false,
}: {
  entityType: RatableType;
  entityId: number;
  summary?: RatingSummary;
  onRated: (summary: RatingSummary) => void;
  readOnly?: boolean;
}) {
  const [hovered, setHovered] = useState(0);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const myRating = summary?.myRating ?? 0;
  const average = summary?.averageRating ?? 0;
  const count = summary?.ratingCount ?? 0;

  // Hover preview wins while the pointer is over the row; otherwise show the
  // guest's own vote. Touch devices never fire hover, so they just see myRating.
  const highlighted = readOnly ? Math.round(average) : hovered || myRating;

  const submit = async (stars: number) => {
    if (saving) return;
    setSaving(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.rating.submitRating({ entityType, entityId, stars });
      const updated = (res as { summary?: RatingSummary }).summary;
      if (updated) onRated(updated);
      toast({
        title: "Thanks for rating",
        description: `You gave ${stars} star${stars === 1 ? "" : "s"}.`,
      });
    } catch (error) {
      console.error("Failed to submit rating:", error);
      toast({
        title: "Error",
        description: "Could not save your rating. Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="flex items-center" onMouseLeave={() => setHovered(0)}>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            disabled={saving || readOnly}
            aria-label={`Rate ${star} star${star === 1 ? "" : "s"}`}
            onClick={() => { if (!readOnly) submit(star); }}
            onMouseEnter={() => setHovered(star)}
            className="p-0.5 -m-0.5 disabled:opacity-50 touch-manipulation"
          >
            <Star
              className={`h-5 w-5 sm:h-4 sm:w-4 transition-colors ${
                star <= highlighted
                  ? "fill-yellow-400 text-yellow-400"
                  : "text-muted-foreground/40"
              }`}
            />
          </button>
        ))}
      </div>
      <span className="text-xs text-muted-foreground">
        {count > 0 ? `${average.toFixed(1)} (${count})` : "Be the first to rate"}
        {!readOnly && myRating > 0 ? " \u00B7 you rated this" : ""}
      </span>
    </div>
  );
}


function BookingModal({ onClose, entityType, entityId, entityName, items }: {
  onClose: () => void; entityType: RatableType; entityId: number; entityName: string; items: BookItem[];
}) {
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [partySize, setPartySize] = useState<number>(0);
  const isRestaurant = entityType === "restaurant";
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateOptions = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i);
    const iso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const label = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    return { iso, label };
  });
  const timeOptions: string[] = [];
  for (let h = 8; h <= 20; h++) { for (const m of [0, 30]) { timeOptions.push(`${pad(h)}:${pad(m)}`); } }
  const chosen = items.filter((_, i) => selected[i]);
  const total = chosen.reduce((sum, it) => sum + (Number(it.price) || 0), 0);
  const submit = async () => {
    const missingSelection = isRestaurant ? partySize === 0 : chosen.length === 0;
    if (missingSelection || !name.trim() || !email.trim() || !date) {
      toast({
        title: "A few details missing",
        description: isRestaurant
          ? "Choose a table size and fill in your name, email and a date."
          : "Pick at least one item and fill in your name, email and a date.",
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    try {
      const backend = getAuthenticatedBackend();
      await backend.booking.create({
        entityType, entityId: Number(entityId),
        customerName: name.trim(), customerEmail: email.trim(), customerPhone: phone.trim(),
        bookingDate: date, bookingTime: time,
        items: isRestaurant ? [] : chosen.map((it) => ({ name: it.name, price: Number(it.price) || 0, duration: Number(it.duration) || 0 })),
        partySize: isRestaurant ? partySize : undefined,
      });
      toast({ title: "Booking requested", description: `Your booking with ${entityName} has been sent.` });
      onClose();
    } catch (error: any) {
      toast({ title: "Booking failed", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { setSaving(false); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-background rounded-lg shadow-lg max-w-md w-full max-h-[90vh] overflow-y-auto p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold">Book {entityName}</h3>
        {isRestaurant ? (
          <div className="space-y-2">
            <Label className="text-sm">Table size</Label>
            <Select value={partySize ? String(partySize) : ""} onValueChange={(v) => setPartySize(Number(v))}>
              <SelectTrigger><SelectValue placeholder="How many people?" /></SelectTrigger>
              <SelectContent>
                {[1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20].map((n) => (
                  <SelectItem key={n} value={String(n)}>{n} {n === 1 ? "person" : "people"}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Reserve a table — no pre-payment; you settle your bill with the restaurant.</p>
          </div>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">This partner hasn't listed any bookable items yet.</p>
        ) : (
          <div className="space-y-2">
            <Label className="text-sm">Select items</Label>
            {items.map((it, i) => (
              <label key={i} className="flex items-center justify-between gap-2 border rounded-md p-2 cursor-pointer">
                <span className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={!!selected[i]} onChange={() => setSelected((s) => ({ ...s, [i]: !s[i] }))} />
                  {it.name}{it.duration ? ` · ${it.duration} min` : ""}
                </span>
                <span className="text-sm font-medium whitespace-nowrap">R {(Number(it.price) || 0).toFixed(2)}</span>
              </label>
            ))}
            <div className="flex justify-between text-sm font-semibold pt-1"><span>Total</span><span>R {total.toFixed(2)}</span></div>
          </div>
        )}
        <div className="space-y-1">
          <Label className="text-xs">Date</Label>
          <Select value={date} onValueChange={setDate}>
            <SelectTrigger><SelectValue placeholder="Choose a date" /></SelectTrigger>
            <SelectContent>{dateOptions.map((d) => (<SelectItem key={d.iso} value={d.iso}>{d.label}</SelectItem>))}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Time (optional)</Label>
          <Select value={time} onValueChange={setTime}>
            <SelectTrigger><SelectValue placeholder="Any time" /></SelectTrigger>
            <SelectContent>{timeOptions.map((tOpt) => (<SelectItem key={tOpt} value={tOpt}>{tOpt}</SelectItem>))}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label className="text-xs">Your name</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">Email</Label><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">Phone (optional)</Label><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        <p className="text-xs text-muted-foreground">You can change or cancel this booking yourself from "Bookings / Pre-Orders I have made" using this email. The partner cannot change or cancel it.</p>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">{saving ? "Sending…" : "Confirm Booking"}</Button>
        </div>
      </div>
    </div>
  );
}

function RedeemModal({ onClose, entityType, entityId, entityName, discount, discountCode }: {
  onClose: () => void; entityType: RatableType; entityId: number; entityName: string; discount?: string; discountCode?: string;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();
  useEffect(() => {
    (async () => {
      try {
        const backend = getAuthenticatedBackend();
        const r = await backend.redemption.start({ entityType, entityId });
        setToken((r as { token: string }).token);
      } catch (error: any) {
        toast({ title: "Couldn't start redemption", description: error?.message || "Please try again.", variant: "destructive" });
        onClose();
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityType, entityId]);
  const qrUrl = token
    ? `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(token)}&bgcolor=000000&color=39FF14&margin=10`
    : "";
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-background rounded-lg shadow-lg max-w-sm w-full p-5 space-y-4 text-center" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold">Redeem at {entityName}</h3>

        {discount && <p className="text-base font-semibold">{discount}</p>}

        {discountCode ? (
          <div className="rounded-lg border-2 border-dashed border-brand bg-brand/10 px-4 py-3">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Discount Code</p>
            <p className="text-2xl font-bold font-mono tracking-widest text-foreground">{discountCode}</p>
          </div>
        ) : (
          discount ? null : <p className="text-sm text-muted-foreground">Show your booking to the venue to claim this offer.</p>
        )}

        {discountCode && (
          <p className="text-xs text-muted-foreground">Show this code to the venue to claim your discount.</p>
        )}

        {loading ? (
          <p className="text-sm text-muted-foreground">Preparing your code…</p>
        ) : token ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrUrl} alt="Redemption QR code" className="mx-auto rounded-lg" width={200} height={200} />
            <p className="text-xs text-muted-foreground">
              The venue can scan this to confirm your visit. Once redeemed, you'll be able to rate your experience.
            </p>
            <p className="text-[10px] font-mono break-all text-muted-foreground/70">Ref: {token}</p>
          </>
        ) : null}
        <Button variant="outline" onClick={onClose} className="w-full">Close</Button>
      </div>
    </div>
  );
}

function InlineRater({ entityType, entityId }: { entityType: RatableType; entityId: number }) {
  const [saved, setSaved] = useState(0);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const rate = async (stars: number) => {
    if (saving) return;
    setSaving(true);
    try {
      const backend = getAuthenticatedBackend();
      await backend.rating.submitRating({ entityType, entityId, stars });
      setSaved(stars);
      toast({ title: "Thanks for rating", description: `You gave ${stars} star${stars === 1 ? "" : "s"}.` });
    } catch (error: any) {
      toast({ title: "Couldn't save rating", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { setSaving(false); }
  };
  return (
    <div className="flex items-center gap-1 pt-1">
      <span className="text-xs text-muted-foreground mr-1">Rate your visit:</span>
      {[1, 2, 3, 4, 5].map((s) => (
        <button key={s} type="button" disabled={saving} onClick={() => rate(s)} className="disabled:opacity-50">
          <Star className={`h-4 w-4 ${s <= saved ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/40"}`} />
        </button>
      ))}
    </div>
  );
}

function MyBookingsModal({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [bookings, setBookings] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editTime, setEditTime] = useState("");
  const { toast } = useToast();
  const pad = (n: number) => String(n).padStart(2, "0");
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const dateOptions = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i);
    const iso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const label = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    return { iso, label };
  });
  const timeOptions: string[] = [];
  for (let h = 8; h <= 20; h++) { for (const m of [0, 30]) { timeOptions.push(`${pad(h)}:${pad(m)}`); } }
  const find = async () => {
    if (!email.trim()) { toast({ title: "Enter your email", variant: "destructive" }); return; }
    setLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.booking.mine({ email: email.trim() });
      setBookings((res as { bookings?: any[] }).bookings || []);
    } catch (error: any) {
      toast({ title: "Couldn't load bookings", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { setLoading(false); }
  };
  const cancel = async (id: number) => {
    setBusyId(id);
    try {
      const backend = getAuthenticatedBackend();
      await backend.booking.cancel({ id, email: email.trim() });
      setBookings((prev) => (prev || []).map((b) => (b.id === id ? { ...b, status: "cancelled" } : b)));
      toast({ title: "Booking cancelled" });
    } catch (error: any) {
      toast({ title: "Couldn't cancel", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { setBusyId(null); }
  };
  const startEdit = (b: any) => { setEditingId(b.id); setEditDate(b.bookingDate || ""); setEditTime(b.bookingTime || ""); };
  const saveEdit = async (id: number) => {
    if (!editDate) { toast({ title: "Pick a date", variant: "destructive" }); return; }
    setBusyId(id);
    try {
      const backend = getAuthenticatedBackend();
      await backend.booking.update({ id, email: email.trim(), bookingDate: editDate, bookingTime: editTime });
      setBookings((prev) => (prev || []).map((b) => (b.id === id ? { ...b, bookingDate: editDate, bookingTime: editTime } : b)));
      setEditingId(null);
      toast({ title: "Booking updated" });
    } catch (error: any) {
      toast({ title: "Couldn't update", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { setBusyId(null); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-background rounded-lg shadow-lg max-w-md w-full max-h-[90vh] overflow-y-auto p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold">Bookings / Pre-Orders I have made</h3>
        <p className="text-xs text-muted-foreground">Enter the email you booked with to see, cancel, or rate your bookings.</p>
        <div className="flex gap-2">
          <Input type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button onClick={find} disabled={loading} className="bg-brand hover:bg-brand/90 text-brand-foreground whitespace-nowrap">{loading ? "…" : "Find"}</Button>
        </div>
        {bookings !== null &&
          (bookings.length === 0 ? (
            <p className="text-sm text-muted-foreground">No bookings found for that email.</p>
          ) : (
            <div className="space-y-2">
              {bookings.map((b) => (
                <div key={b.id} className="border rounded-md p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm">{b.entityName}</span>
                    <span className={`text-xs px-2 py-0.5 rounded ${b.status === "cancelled" ? "text-foreground" : "bg-brand text-brand-foreground"}`}>{b.status}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">{b.bookingDate}{b.bookingTime ? ` · ${b.bookingTime}` : ""} · R {(Number(b.total) || 0).toFixed(2)}</div>
                  {Array.isArray(b.items) && b.items.length > 0 && (<div className="text-xs">{b.items.map((it: any) => it.name).join(", ")}</div>)}
                  {b.status !== "cancelled" && editingId === b.id ? (
                    <div className="space-y-2 pt-1">
                      <div className="space-y-1">
                        <Label className="text-xs">New date</Label>
                        <Select value={editDate} onValueChange={setEditDate}>
                          <SelectTrigger><SelectValue placeholder="Choose a date" /></SelectTrigger>
                          <SelectContent>{dateOptions.map((d) => (<SelectItem key={d.iso} value={d.iso}>{d.label}</SelectItem>))}</SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">New time (optional)</Label>
                        <Select value={editTime} onValueChange={setEditTime}>
                          <SelectTrigger><SelectValue placeholder="Any time" /></SelectTrigger>
                          <SelectContent>{timeOptions.map((tOpt) => (<SelectItem key={tOpt} value={tOpt}>{tOpt}</SelectItem>))}</SelectContent>
                        </Select>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => saveEdit(b.id)} disabled={busyId === b.id}>
                          {busyId === b.id ? "Saving…" : "Save"}
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setEditingId(null)} disabled={busyId === b.id}>Cancel</Button>
                      </div>
                    </div>
                  ) : b.status !== "cancelled" ? (
                    <div className="flex gap-2">
                      {b.bookingDate >= todayStr && (
                        <Button variant="outline" size="sm" onClick={() => startEdit(b)} disabled={busyId === b.id}>Edit date/time</Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => cancel(b.id)} disabled={busyId === b.id}>
                        {busyId === b.id ? "Cancelling…" : "Cancel booking"}
                      </Button>
                    </div>
                  ) : null}
                  {b.status !== "cancelled" && b.bookingDate && b.bookingDate <= todayStr && (
                    <InlineRater entityType={b.entityType} entityId={Number(b.entityId)} />
                  )}
                </div>
              ))}
            </div>
          ))}
        <div className="flex justify-end pt-1"><Button variant="outline" onClick={onClose}>Close</Button></div>
      </div>
    </div>
  );
}

// MyStampCardsModal lets a customer see their loyalty stamp cards by entering the
// mobile number the partner stamps against. Read-only — only partners add stamps.
function MyStampCardsModal({ onClose, isLocal }: { onClose: () => void; isLocal: boolean }) {
  const [phone, setPhone] = useState(() => {
    try {
      const g = JSON.parse(localStorage.getItem("localGuestInfo") || "{}");
      if (g.cell) return g.cell;
      const a = JSON.parse(localStorage.getItem("aroundYouLogin") || "{}");
      return a?.local?.cell || "";
    } catch { return ""; }
  });
  const [cards, setCards] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [sortMode, setSortMode] = useState<"alphabetical" | "closest">("alphabetical");
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("aystampFavorites") || "[]"); } catch { return []; }
  });
  const { toast } = useToast();
  const cardKey = (c: any) => `${c.partnerType}:${c.partnerId}:${c.specialId || ""}`;
  const isFav = (c: any) => favorites.includes(cardKey(c));
  const toggleFav = (c: any) => {
    const k = cardKey(c);
    setFavorites((prev) => {
      let next: string[];
      if (prev.includes(k)) next = prev.filter((x) => x !== k);
      else {
        if (prev.length >= 3) { toast({ title: "You can favourite up to 3 cards", description: "Unstar one first." }); return prev; }
        next = [...prev, k];
      }
      try { localStorage.setItem("aystampFavorites", JSON.stringify(next)); } catch { /* best-effort */ }
      return next;
    });
  };
  const distKm = (c: any): number => {
    if (!userCoords || !c.latitude || !c.longitude) return Infinity;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(c.latitude - userCoords.lat);
    const dLng = toRad(c.longitude - userCoords.lng);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(userCoords.lat)) * Math.cos(toRad(c.latitude)) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(a));
  };
  const useClosest = async () => {
    setSortMode("closest");
    if (userCoords) return;
    setLocating(true);
    try {
      const pos = await getCurrentPosition();
      setUserCoords({ lat: pos.latitude, lng: pos.longitude });
    } catch {
      toast({ title: "Couldn't get your location", description: "Allow location access to sort by closest, or use Alphabetical.", variant: "destructive" });
      setSortMode("alphabetical");
    } finally { setLocating(false); }
  };
  const digits = phone.replace(/[^0-9]/g, "");
  const load = async (silent: boolean) => {
    if (!phone.trim()) { if (!silent) toast({ title: "Enter your mobile number", variant: "destructive" }); return; }
    if (!silent) setLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res: any = await backend.loyalty.myCards({ phone: phone.trim() });
      setCards(res.cards || []);
      // Remember the number on this device so it's pre-filled next time and the
      // stamp cards load automatically (we can't read it from the phone's SIM).
      try {
        const gi = JSON.parse(localStorage.getItem("localGuestInfo") || "{}");
        gi.cell = phone.trim();
        localStorage.setItem("localGuestInfo", JSON.stringify(gi));
      } catch { /* best-effort */ }
    } catch (error: any) {
      if (!silent) toast({ title: "Couldn't load cards", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { if (!silent) setLoading(false); }
  };
  const find = () => load(false);

  // Local guests sign in with their mobile number, so it is already filled in —
  // load their stamp cards straight away (no "Find" tap needed). Holiday Guests,
  // who have no number on file, still type theirs and tap Find.
  useEffect(() => {
    if (isLocal && digits.length >= 9) load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live refresh: once cards are loaded, re-fetch every 5s (and whenever the tab
  // regains focus) so a stamp the partner just added appears without the guest
  // having to close and reopen this window.
  const loaded = cards !== null;
  useEffect(() => {
    if (!loaded || digits.length < 9) return;
    const id = setInterval(() => { load(true); }, 5000);
    const onFocus = () => load(true);
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(id); window.removeEventListener("focus", onFocus); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, digits]);

  const byName = (a: any, b: any) => (a.partnerName || "").localeCompare(b.partnerName || "") || ((a.label || "").localeCompare(b.label || ""));
  const sortRest = (list: any[]) => sortMode === "closest"
    ? [...list].sort((a, b) => distKm(a) - distKm(b) || byName(a, b))
    : [...list].sort(byName);
  const sortedCards = cards ? [...sortRest(cards.filter(isFav)), ...sortRest(cards.filter((c) => !isFav(c)))] : [];
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-background rounded-lg shadow-lg max-w-md w-full max-h-[90vh] overflow-y-auto p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold">My Stamp Cards</h3>
        <p className="text-xs text-muted-foreground">
          Enter the mobile number you give the shop to see your stamp cards and get your QR code to show at the till. Partners add a stamp each time you buy — collect enough and the reward is yours.
        </p>
        <div className="flex gap-2">
          <Input inputMode="tel" type="tel" name="tel" autoComplete="tel" placeholder="Your mobile number" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Button onClick={find} disabled={loading} className="bg-brand hover:bg-brand/90 text-brand-foreground whitespace-nowrap">{loading ? "…" : "Find"}</Button>
        </div>
        {cards !== null && phone.replace(/[^0-9]/g, "").length >= 9 && (
          <div className="rounded-md border p-3 flex flex-col items-center gap-2">
            <p className="text-xs text-muted-foreground text-center">Show this at the till — the shop scans it to add your stamp.</p>
            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent("aystamp:" + phone.replace(/[^0-9]/g, ""))}&bgcolor=000000&color=39FF14&margin=10`}
              alt="Your stamp-card QR code"
              width={200}
              height={200}
              className="rounded-lg"
            />
            <p className="text-[11px] text-muted-foreground text-center">No code reader? Just give the shop your mobile number.</p>
          </div>
        )}
        {cards !== null && (
          <div className="space-y-2">
            {cards.length > 1 && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm text-muted-foreground">Sort</span>
                <select
                  value={sortMode}
                  onChange={(e) => (e.target.value === "closest" ? useClosest() : setSortMode("alphabetical"))}
                  className="h-9 rounded-md border bg-background px-2 text-sm"
                >
                  <option value="alphabetical">Alphabetical</option>
                  <option value="closest">Closest to me</option>
                </select>
                {locating && <span className="text-[11px] text-muted-foreground">Locating…</span>}
                <span className="ml-auto text-[11px] text-muted-foreground">★ favourite up to 3</span>
              </div>
            )}
            {cards.length === 0 ? (
              <p className="text-sm text-muted-foreground">No cards available to view yet.</p>
            ) : (
              sortedCards.map((c, idx) => (
                <div key={cardKey(c) + ":" + idx} className="border rounded-md p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-sm truncate" style={{ color: (c as any).brandColor || undefined }}>{c.partnerName || "Partner"}</span>
                      {(c as any).label && <span className="text-[11px] text-muted-foreground line-clamp-2">{(c as any).label}</span>}
                      {c.area && <span className="text-[11px] text-muted-foreground">{c.area}</span>}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {c.rewardReady && <span className="text-xs px-2 py-0.5 rounded bg-brand text-brand-foreground font-semibold">Reward ready!</span>}
                      <button type="button" aria-label={isFav(c) ? "Unfavourite" : "Favourite"} onClick={() => toggleFav(c)}
                        className={`text-lg leading-none ${isFav(c) ? "text-[#f5b301]" : "text-muted-foreground"}`}>
                        {isFav(c) ? "★" : "☆"}
                      </button>
                    </div>
                  </div>
                  {(c as any).imageUrl && (
                    <ImageCarousel
                      images={[(c as any).imageUrl]}
                      alt={(c as any).label || "Product"}
                      className="w-full max-w-[200px] h-40 rounded-md border"
                      placeholderClassName="w-full max-w-[200px] h-40 rounded-md"
                    />
                  )}
                  {c.rewardText && (
                    <div className="text-xs font-medium rounded px-2 py-1 border border-brand/40 bg-brand/10 text-brand">
                      🎁 Reward: {c.rewardText}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {Array.from({ length: c.threshold }).map((_, i) => (
                      <span key={i} className={`h-7 w-7 rounded-full border flex items-center justify-center text-xs font-bold ${i < c.stamps ? "bg-brand border-brand text-foreground" : "border-border text-muted-foreground"}`}>
                        {i < c.stamps ? "✓" : i + 1}
                      </span>
                    ))}
                  </div>
                  <div className="text-xs text-muted-foreground">{c.stamps} of {c.threshold} stamps</div>
                  {c.rewardReady && <p className="text-xs">Show this to {c.partnerName || "the partner"} to claim your reward.</p>}
                </div>
              ))
            )}
          </div>
        )}
        <div className="flex justify-end pt-1"><Button variant="outline" onClick={onClose}>Close</Button></div>
      </div>
    </div>
  );
}
