"use client";

import { useState, useEffect, useRef, ReactNode, createContext, useContext } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ChevronDown, ArrowLeft, Download } from "lucide-react";

// When true (during "Download PDF"), every Section renders its content open so
// the whole dashboard is captured, not just the sections the user expanded.
type PrintState = { printing: boolean; only: string | null; onDownload: (key: string) => void };
const PrintContext = createContext<PrintState>({ printing: false, only: null, onDownload: () => {} });
import { getAuthenticatedBackend } from "../lib/backend";
import { useToast } from "@/components/ui/use-toast";

interface RepActivity {
  repCode: string;
  repName: string;
  totalClients: number;
  byTier: Record<string, number>;
  dailyCounts: Record<string, number>;
}

interface RepMetrics {
  repCode: string;
  repName: string;
  status: string;
  region: string;
  province: string;
  isTeamLeader: boolean;
  uplineRepCode: string;
  dateJoined: string;
  partnersSigned: number;
  byType: Record<string, number>;
  byPlan: Record<string, number>;
  activeMrrCents: number;
  ownCommissionCents: number;
  overrideCommissionCents: number;
  totalCommissionCents: number;
  downlineCount: number;
  downlineMrrCents: number;
}

interface RepsAnalytics {
  reps: RepMetrics[];
  totalActiveReps: number;
  totalTeamLeaders: number;
  totalMrrCents: number;
  totalCommissionCents: number;
}

interface MonthPoint {
  month: string;
  newPartners: number;
  churned: number;
  invoicedCents: number;
  invoices: number;
}

interface LoyaltyCardRow {
  partnerType: string;
  partnerId: number;
  partnerName: string;
  rewardText: string;
  threshold: number;
  participants: number;
  totalStamps: number;
  readyToRedeem: number;
  rewardsRedeemed: number;
}
interface LoyaltyStamp {
  cards: LoyaltyCardRow[];
  totalParticipants: number;
  totalStamps: number;
  totalReadyToRedeem: number;
}

interface BusinessMetrics {
  mrrCents: number;
  activePartners: number;
  arpuCents: number;
  newThisMonth: number;
  churnedThisMonth: number;
  churnRatePct: number;
  ltvCents: number;
  activeReps: number;
  teamLeaders: number;
  bookingGmvCentsMonth: number;
  bookingRevenueCentsMonth: number;
  tierMix: Record<string, number>;
  months: MonthPoint[];
}

interface EventMonth {
  month: string;
  count: number;
}

interface SearchCount {
  term: string;
  count: number;
}

interface EventsSummary {
  byTypeThisMonth: Record<string, number>;
  qrScanMonths: EventMonth[];
  topSearches: SearchCount[];
}

interface CategoryClick {
  category: string;
  count: number;
  pct: number;
}
interface CategoryClicksResponse {
  categories: CategoryClick[];
  total: number;
  emergencyClicks?: number;
}
const CATEGORY_LABELS: Record<string, string> = {
  restaurants: "Restaurants/Takeaways",
  services: "Business/Services",
  attractions: "Attractions/Activities",
  retail: "Retail/Shops",
  realestate: "Real Estate",
  accommodation: "Accommodation/Caravan Parks",
  nonprofit: "NPO / PBO",
  marketsevents: "Markets/Events",
};

// "Locals" — the dropdown of individual local guests who have signed in, plus
// the Daily/Weekly/Monthly/Yearly sign-in totals selector next to it.
interface LocalGuestOption {
  userId: number;
  email: string;
  area: string;
  totalLogins: number;
}

interface LocalLoginPoint {
  period: string;
  count: number;
}

interface LocalSignin {
  email: string;
  area: string;
  signedInAt: string;
}

type LocalsPeriod = "daily" | "weekly" | "monthly" | "yearly";

interface SuperAdminOption {
  userId: number;
  email: string;
  name: string;
  totalLogins: number;
}

interface SuperAdminSignin {
  email: string;
  name: string;
  signedInAt: string;
}

interface HolidayAccommodationOption {
  accommodationId: number;
  name: string;
  totalLogins: number;
}

interface HolidayGuestSignin {
  accommodation: string;
  signedInAt: string;
}

// "Partners" — the dropdown of partners who have signed into the Partner Portal,
// keyed by partner entity (entityType + entityId), plus the sign-in totals.
interface PartnerOption {
  entityType: string;
  entityId: number;
  name: string;
  category: string;
  totalLogins: number;
}

interface PartnerSignin {
  name: string;
  category: string;
  signedInAt: string;
}

// "Overall sign ins" — combined across Accommodation Guests + Locals + Partners.
interface OverallSummary {
  accommodationGuest: number;
  local: number;
  partner: number;
  superAdmin: number;
  rep: number;
  total: number;
}

interface OverallSignin {
  who: string;
  type: string;
  signedInAt: string;
}

const TIER_ORDER = ["Tier 1", "Tier 2", "Tier 3", "Tier 4", "N/A"];
// Display label for a stored tier key. Data keys stay "Tier 1".."Tier 4".
const tierLabel = (k: string) => (k === "Tier 1" || k === "Tier 2" ? "Standard" : k === "N/A" ? "No tier" : k);

const shortenPeriod = (period: string) => period.replace(/^20(\d{2})/, "$1");

// Line chart for the Daily/Weekly/Monthly/Yearly sign-in totals (Locals, Holiday
// Guests, Partners, Overall). Each point shows its total above it and a shortened
// date below it ("26-11" rather than "2026-11"); clicking a point loads that
// bucket's individual sign-ins. Horizontally scrollable when there are many points.
function SigninLineChart({
  points,
  selectedKey,
  onSelect,
}: {
  points: { period: string; count: number }[];
  selectedKey: string | null;
  onSelect: (period: string) => void;
}) {
  const STEP = 64;
  const PLOT_H = 200;
  const PAD_TOP = 26;
  const PAD_BOTTOM = 30;
  const H = PLOT_H + PAD_TOP + PAD_BOTTOM;
  // When printing, Chrome captures a scroll container from the far left, so the
  // latest data gets cut off. Show only the most recent window (right-aligned,
  // scaled to the page) so the PDF always lands on the latest dates.
  const pc = useContext(PrintContext);
  const printing = pc.printing;
  const shown = printing ? points.slice(-11) : points;
  const max = Math.max(1, ...shown.map((p) => p.count));
  const width = Math.max(shown.length * STEP, STEP);
  const xAt = (i: number) => i * STEP + STEP / 2;
  const yAt = (c: number) => PAD_TOP + PLOT_H * (1 - c / max);
  const linePoints = shown.map((p, i) => `${xAt(i)},${yAt(p.count)}`).join(" ");

  // Always open scrolled to the latest data (the right-hand end).
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [points]);

  return (
    <div ref={scrollRef} className={printing ? "pb-3 mb-4" : "overflow-x-auto pb-3 mb-4"}>
      <svg
        {...(printing
          ? { width: "100%", viewBox: `0 0 ${width} ${H}`, preserveAspectRatio: "xMaxYMid meet" }
          : { width })}
        height={H}
        className="block"
      >
        {shown.length > 1 && (
          <polyline fill="none" stroke="#AEECE4" strokeWidth={2} points={linePoints} />
        )}
        {shown.map((p, i) => {
          const isSel = selectedKey === p.period;
          const cx = xAt(i);
          const cy = yAt(p.count);
          return (
            <g
              key={p.period}
              onClick={() => onSelect(p.period)}
              className="cursor-pointer print:cursor-default"
            >
              <rect x={cx - STEP / 2} y={0} width={STEP} height={H} fill="transparent" />
              <text
                x={cx}
                y={cy - 10}
                textAnchor="middle"
                fill="currentColor"
                className="text-foreground"
                style={{ fontSize: 13, fontWeight: 700 }}
              >
                {p.count}
              </text>
              <circle
                cx={cx}
                cy={cy}
                r={isSel ? 6 : 4}
                fill={isSel ? "#00C7BE" : "#AEECE4"}
                stroke="#00C7BE"
                strokeWidth={isSel ? 2 : 0}
              />
              <text
                x={cx}
                y={H - 10}
                textAnchor="middle"
                fill="currentColor"
                className={isSel ? "text-foreground" : "text-muted-foreground"}
                style={{ fontSize: 12, fontWeight: isSel ? 600 : 400 }}
              >
                {shortenPeriod(p.period)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const rand = (cents: number) => `R${(cents / 100).toFixed(2)}`;

// Collapsible section — click the header to expand/collapse, matching the
// dropdown pattern used elsewhere in the app.
// Pending is the inline placeholder shown inside a Section while the shared
// fetch is still running (so every header can render immediately).
function Pending({ loading, empty = "Nothing to show yet." }: { loading: boolean; empty?: string }) {
  return <p className="text-sm text-muted-foreground py-1">{loading ? "Loading…" : empty}</p>;
}

function Section({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const pc = useContext(PrintContext);
  const forceOpen = pc.printing && (pc.only === null || pc.only === title);
  const isOpen = open || forceOpen;
  // During a single-section PDF, hide every other section from the printout.
  const hideForPrint = pc.printing && pc.only !== null && pc.only !== title;
  return (
    <Card className={hideForPrint ? "print:hidden" : undefined}>
      <div className="w-full flex items-center justify-between px-4 py-1.5 gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex-1 flex items-center justify-between text-left"
        >
          <span className="text-sm font-semibold">{title}</span>
          <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} />
        </button>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 h-7 px-2 text-xs print:hidden"
          onClick={() => pc.onDownload(title)}
          title={`Download ${title} as PDF`}
        >
          <Download className="w-3.5 h-3.5 mr-1" />
          Download PDF
        </Button>
      </div>
      {isOpen && <CardContent className="pt-0">{children}</CardContent>}
    </Card>
  );
}

// GraphReveal: inside an opened sign-in Section, show just the total first; the
// description, breakdown tiles, filters and the graph sit behind a toggle (and
// are forced open during a PDF export so the chart is captured).
function GraphReveal({ total, children }: { total: number; children: ReactNode }) {
  const [show, setShow] = useState(false);
  const pc = useContext(PrintContext);
  const open = show || pc.printing;
  return (
    <>
      <p className="text-base text-muted-foreground">
        Total for this selection:{" "}
        <span className="text-3xl font-bold text-foreground">{total}</span>{" "}
        sign-in{total === 1 ? "" : "s"}
      </p>
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-[#00a99d] hover:underline print:hidden"
      >
        {open ? "Hide graph & breakdown" : "Show graph & breakdown"}
        <ChevronDown className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="mt-4">{children}</div>}
    </>
  );
}

export default function AnalyticsDashboard() {
  const router = useRouter();
  const [reps, setReps] = useState<RepActivity[]>([]);
  const [repStats, setRepStats] = useState<RepsAnalytics | null>(null);
  const [bizStats, setBizStats] = useState<BusinessMetrics | null>(null);
  const [events, setEvents] = useState<EventsSummary | null>(null);
  const [categoryClicks, setCategoryClicks] = useState<CategoryClicksResponse | null>(null);
  const [loyalty, setLoyalty] = useState<LoyaltyStamp | null>(null);
  const [loading, setLoading] = useState(true);
  const [printMode, setPrintMode] = useState(false);
  const [printOnly, setPrintOnly] = useState<string | null>(null);
  const [charityProvinces, setCharityProvinces] = useState<{ province: string; charities: { name: string; address: string; contact: string; partners: string[] }[] }[]>([]);
  const [charityMonth, setCharityMonth] = useState("");
  const [openCharity, setOpenCharity] = useState<Record<string, boolean>>({});
  const { toast } = useToast();

  // Locals — dropdown of local guests + Daily/Weekly/Monthly/Yearly totals.
  const [locals, setLocals] = useState<LocalGuestOption[]>([]);
  const [selectedLocalId, setSelectedLocalId] = useState<number>(0); // 0 = All Locals
  const [localsPeriod, setLocalsPeriod] = useState<LocalsPeriod>("daily");
  const [localPoints, setLocalPoints] = useState<LocalLoginPoint[]>([]);
  const [localsPointsLoading, setLocalsPointsLoading] = useState(false);
  // Clicking a bar reveals the individual sign-ins (emails) for that bucket.
  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string | null>(null);
  const [signins, setSignins] = useState<LocalSignin[]>([]);
  const [signinsLoading, setSigninsLoading] = useState(false);

  // SuperAdmins — dropdown of SuperAdmins + Daily/Weekly/Monthly/Yearly totals.
  const [superAdmins, setSuperAdmins] = useState<SuperAdminOption[]>([]);
  const [selectedSuperAdminId, setSelectedSuperAdminId] = useState<number>(0); // 0 = All SuperAdmins
  const [saPeriod, setSaPeriod] = useState<LocalsPeriod>("daily");
  const [saPoints, setSaPoints] = useState<LocalLoginPoint[]>([]);
  const [saPointsLoading, setSaPointsLoading] = useState(false);
  const [saSelectedPeriodKey, setSaSelectedPeriodKey] = useState<string | null>(null);
  const [saSignins, setSaSignins] = useState<SuperAdminSignin[]>([]);
  const [saSigninsLoading, setSaSigninsLoading] = useState(false);

  // Holiday Guests — dropdown of accommodations with guest sign-ins + totals.
  const [holidayAccoms, setHolidayAccoms] = useState<HolidayAccommodationOption[]>([]);
  const [selectedAccomId, setSelectedAccomId] = useState<number>(0); // 0 = All Accommodations
  const [hgPeriod, setHgPeriod] = useState<LocalsPeriod>("daily");
  const [hgPoints, setHgPoints] = useState<LocalLoginPoint[]>([]);
  const [hgPointsLoading, setHgPointsLoading] = useState(false);
  const [hgSelectedPeriodKey, setHgSelectedPeriodKey] = useState<string | null>(null);
  const [hgSignins, setHgSignins] = useState<HolidayGuestSignin[]>([]);
  const [hgSigninsLoading, setHgSigninsLoading] = useState(false);

  // Partners — dropdown of partners with sign-ins + Daily/Weekly/Monthly/Yearly totals.
  const [partners, setPartners] = useState<PartnerOption[]>([]);
  const [selectedPartnerKey, setSelectedPartnerKey] = useState<string>(""); // "" = All Partners, else "entityType:entityId"
  const [partnersPeriod, setPartnersPeriod] = useState<LocalsPeriod>("daily");
  const [partnerPoints, setPartnerPoints] = useState<LocalLoginPoint[]>([]);
  const [partnersPointsLoading, setPartnersPointsLoading] = useState(false);
  const [pSelectedPeriodKey, setPSelectedPeriodKey] = useState<string | null>(null);
  const [pSignins, setPSignins] = useState<PartnerSignin[]>([]);
  const [pSigninsLoading, setPSigninsLoading] = useState(false);

  // Overall sign ins — combined across Accommodation Guests + Locals + Partners.
  const [overallSummary, setOverallSummary] = useState<OverallSummary | null>(null);
  const [overallActor, setOverallActor] = useState<string>(""); // "" = all, else "guest" | "local" | "partner"
  const [overallPeriod, setOverallPeriod] = useState<LocalsPeriod>("daily");
  const [overallPoints, setOverallPoints] = useState<LocalLoginPoint[]>([]);
  const [overallPointsLoading, setOverallPointsLoading] = useState(false);
  const [oSelectedPeriodKey, setOSelectedPeriodKey] = useState<string | null>(null);
  const [oSignins, setOSignins] = useState<OverallSignin[]>([]);
  const [oSigninsLoading, setOSigninsLoading] = useState(false);

  useEffect(() => {
    load();
  }, []);

  // Reset print mode once the browser's print/save dialog closes.
  useEffect(() => {
    const after = () => { setPrintMode(false); setPrintOnly(null); };
    window.addEventListener("afterprint", after);
    return () => window.removeEventListener("afterprint", after);
  }, []);

  // Refetch Locals totals whenever the selected local or period changes.
  useEffect(() => {
    loadLocalPoints();
    setSelectedPeriodKey(null);
    setSignins([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLocalId, localsPeriod]);

  // Refetch SuperAdmin totals whenever the selected SuperAdmin or period changes.
  useEffect(() => {
    loadSaPoints();
    setSaSelectedPeriodKey(null);
    setSaSignins([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSuperAdminId, saPeriod]);

  // Refetch Holiday Guest totals whenever the selected accommodation or period changes.
  useEffect(() => {
    loadHgPoints();
    setHgSelectedPeriodKey(null);
    setHgSignins([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAccomId, hgPeriod]);

  // Refetch Partner totals whenever the selected partner or period changes.
  useEffect(() => {
    loadPartnerPoints();
    setPSelectedPeriodKey(null);
    setPSignins([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPartnerKey, partnersPeriod]);

  // Refetch Overall totals whenever the audience filter or period changes.
  useEffect(() => {
    loadOverallPoints();
    setOSelectedPeriodKey(null);
    setOSignins([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overallActor, overallPeriod]);

  // Force every section open, let it render, then open the browser's
  // print-to-PDF dialog so the full dashboard downloads as a .pdf.
  const runPrint = (only: string | null) => {
    setPrintOnly(only);
    setPrintMode(true);
    setTimeout(() => window.print(), 350);
  };
  // Top button downloads the whole dashboard; per-section buttons download just
  // that platform/section.
  const downloadPdf = () => runPrint(null);
  const downloadSection = (key: string) => runPrint(key);

  const load = async () => {
    setLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const [activity, stats, biz, ev, charity, localsList, hgList, partnersList, overallSum, saList, loyaltyRes, catClicks] = await Promise.all([
        backend.analytics.repActivity(),
        backend.analytics.reps(),
        backend.analytics.business(),
        backend.analytics.events(),
        backend.charity.byProvince().catch(() => ({ provinces: [], month: "" })),
        backend.analytics.locals().catch(() => ({ locals: [] })),
        backend.analytics.holidayGuests().catch(() => ({ accommodations: [] })),
        backend.analytics.partners().catch(() => ({ partners: [] })),
        backend.analytics.overallSummary().catch(() => null),
        backend.analytics.superadmins().catch(() => ({ superAdmins: [] })),
        backend.analytics.loyalty().catch(() => null),
        backend.analytics.categoryClicks().catch(() => null),
      ]);
      setReps(activity.reps);
      setRepStats(stats);
      setBizStats(biz);
      setEvents(ev);
      setCharityProvinces((charity as any).provinces || []);
      setCharityMonth((charity as any).month || "");
      setLocals((localsList as any).locals || []);
      setHolidayAccoms((hgList as any).accommodations || []);
      setPartners((partnersList as any).partners || []);
      setOverallSummary(overallSum as any);
      setSuperAdmins((saList as any).superAdmins || []);
      setLoyalty(loyaltyRes as any);
      setCategoryClicks(catClicks as any);
    } catch (error) {
      console.error("Failed to load analytics:", error);
      toast({ title: "Error", description: "Failed to load analytics", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const loadLocalPoints = async () => {
    setLocalsPointsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.localLoginTotals({
        period: localsPeriod,
        userId: selectedLocalId || undefined,
      });
      setLocalPoints((res as any).points || []);
    } catch (error) {
      console.error("Failed to load local login totals:", error);
      toast({ title: "Error", description: "Failed to load Locals totals", variant: "destructive" });
    } finally {
      setLocalsPointsLoading(false);
    }
  };

  const loadSignins = async (periodKey: string) => {
    setSelectedPeriodKey(periodKey);
    setSigninsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.localSignins({
        period: localsPeriod,
        periodKey,
        userId: selectedLocalId || undefined,
      });
      setSignins((res as any).signins || []);
    } catch (error) {
      console.error("Failed to load sign-ins:", error);
      toast({ title: "Error", description: "Failed to load sign-ins for that period", variant: "destructive" });
    } finally {
      setSigninsLoading(false);
    }
  };

  const loadSaPoints = async () => {
    setSaPointsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.superAdminLoginTotals({
        period: saPeriod,
        userId: selectedSuperAdminId || undefined,
      });
      setSaPoints((res as any).points || []);
    } catch (error) {
      console.error("Failed to load SuperAdmin login totals:", error);
      toast({ title: "Error", description: "Failed to load SuperAdmins totals", variant: "destructive" });
    } finally {
      setSaPointsLoading(false);
    }
  };

  const loadSaSignins = async (periodKey: string) => {
    setSaSelectedPeriodKey(periodKey);
    setSaSigninsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.superAdminSignins({
        period: saPeriod,
        periodKey,
        userId: selectedSuperAdminId || undefined,
      });
      setSaSignins((res as any).signins || []);
    } catch (error) {
      console.error("Failed to load SuperAdmin sign-ins:", error);
      toast({ title: "Error", description: "Failed to load sign-ins for that period", variant: "destructive" });
    } finally {
      setSaSigninsLoading(false);
    }
  };

  const loadHgPoints = async () => {
    setHgPointsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.holidayGuestLoginTotals({
        period: hgPeriod,
        accommodationId: selectedAccomId || undefined,
      });
      setHgPoints((res as any).points || []);
    } catch (error) {
      console.error("Failed to load holiday guest totals:", error);
      toast({ title: "Error", description: "Failed to load Holiday Guests totals", variant: "destructive" });
    } finally {
      setHgPointsLoading(false);
    }
  };

  const loadHgSignins = async (periodKey: string) => {
    setHgSelectedPeriodKey(periodKey);
    setHgSigninsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.holidayGuestSignins({
        period: hgPeriod,
        periodKey,
        accommodationId: selectedAccomId || undefined,
      });
      setHgSignins((res as any).signins || []);
    } catch (error) {
      console.error("Failed to load holiday guest sign-ins:", error);
      toast({ title: "Error", description: "Failed to load sign-ins for that period", variant: "destructive" });
    } finally {
      setHgSigninsLoading(false);
    }
  };

  // Partner selection is identified by "entityType:entityId"; "" means All Partners.
  const parsePartnerKey = (k: string): { entityType?: string; entityId?: number } => {
    if (!k) return {};
    const [t, id] = k.split(":");
    return { entityType: t, entityId: Number(id) || undefined };
  };

  const loadPartnerPoints = async () => {
    setPartnersPointsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.partnerLoginTotals({
        period: partnersPeriod,
        ...parsePartnerKey(selectedPartnerKey),
      });
      setPartnerPoints((res as any).points || []);
    } catch (error) {
      console.error("Failed to load partner login totals:", error);
      toast({ title: "Error", description: "Failed to load Partners totals", variant: "destructive" });
    } finally {
      setPartnersPointsLoading(false);
    }
  };

  const loadPSignins = async (periodKey: string) => {
    setPSelectedPeriodKey(periodKey);
    setPSigninsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.partnerSignins({
        period: partnersPeriod,
        periodKey,
        ...parsePartnerKey(selectedPartnerKey),
      });
      setPSignins((res as any).signins || []);
    } catch (error) {
      console.error("Failed to load partner sign-ins:", error);
      toast({ title: "Error", description: "Failed to load sign-ins for that period", variant: "destructive" });
    } finally {
      setPSigninsLoading(false);
    }
  };

  const loadOverallPoints = async () => {
    setOverallPointsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.overallLoginTotals({
        period: overallPeriod,
        actorType: overallActor || undefined,
      });
      setOverallPoints((res as any).points || []);
    } catch (error) {
      console.error("Failed to load overall totals:", error);
      toast({ title: "Error", description: "Failed to load Overall sign-ins totals", variant: "destructive" });
    } finally {
      setOverallPointsLoading(false);
    }
  };

  const loadOSignins = async (periodKey: string) => {
    setOSelectedPeriodKey(periodKey);
    setOSigninsLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.analytics.overallSignins({
        period: overallPeriod,
        periodKey,
        actorType: overallActor || undefined,
      });
      setOSignins((res as any).signins || []);
    } catch (error) {
      console.error("Failed to load overall sign-ins:", error);
      toast({ title: "Error", description: "Failed to load sign-ins for that period", variant: "destructive" });
    } finally {
      setOSigninsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background p-6">
      <PrintContext.Provider value={{ printing: printMode, only: printOnly, onDownload: downloadSection }}>
      <div className="max-w-7xl mx-auto space-y-2">
        <div className="flex items-center justify-between gap-2 print:hidden">
          <Button variant="outline" size="sm" onClick={() => router.push("/admin-dashboard")}>
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Admin Dashboard
          </Button>
          <Button variant="outline" size="sm" onClick={downloadPdf} disabled={loading}>
            <Download className="w-4 h-4 mr-2" />
            Download PDF
          </Button>
        </div>

        <h1 className="text-4xl font-bold text-foreground">Analytics Dashboard</h1>

        <Section title="Locals">
          <GraphReveal total={localPoints.reduce((sum, p) => sum + p.count, 0)}>
          <p className="text-sm text-muted-foreground mb-4">
            Every local resident who has signed into the app. Pick a local to see their sign-in history, or leave
            "All Locals" selected to see totals across everyone.
          </p>

          <div className="flex flex-wrap items-end gap-3 mb-4">
            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Local</label>
              <select
                value={selectedLocalId}
                onChange={(e) => setSelectedLocalId(Number(e.target.value))}
                className="text-base rounded border border-border bg-background px-3 py-2 min-w-[280px]"
              >
                <option value={0}>All Locals{locals.length > 0 ? ` (${locals.length})` : ""}</option>
                {locals.map((l) => (
                  <option key={l.userId} value={l.userId}>
                    {l.email}
                    {l.area ? ` — ${l.area}` : ""} ({l.totalLogins} sign-in{l.totalLogins === 1 ? "" : "s"})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Totals per</label>
              <div className="flex gap-1">
                {([
                  ["daily", "Daily"],
                  ["weekly", "Weekly"],
                  ["monthly", "Monthly"],
                  ["yearly", "Yearly"],
                ] as [LocalsPeriod, string][]).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setLocalsPeriod(value)}
                    className={`text-base px-4 py-2 rounded border ${
                      localsPeriod === value
                        ? "bg-[#AEECE4] border-[#AEECE4] text-black font-semibold"
                        : "bg-muted/40 border-border text-muted-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading ? (
            <Pending loading={loading} />
          ) : locals.length === 0 ? (
            <p className="text-sm text-muted-foreground">No local guests have signed in yet.</p>
          ) : localsPointsLoading ? (
            <Pending loading={true} />
          ) : localPoints.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sign-ins in this period yet.</p>
          ) : (
            <>
              <SigninLineChart points={localPoints} selectedKey={selectedPeriodKey} onSelect={loadSignins} />
              <p className="text-xs text-muted-foreground mt-1 print:hidden">Tip: click a point to see which locals signed in.</p>

              {selectedPeriodKey && (
                <div className="mt-4 rounded-lg border border-border p-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold">
                      Sign-ins on {selectedPeriodKey}
                      {!signinsLoading && signins.length > 0 ? ` (${signins.length})` : ""}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setSelectedPeriodKey(null); setSignins([]); }}
                      className="text-xs text-muted-foreground hover:text-foreground print:hidden"
                    >
                      Close
                    </button>
                  </div>
                  {signinsLoading ? (
                    <Pending loading={true} />
                  ) : signins.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No sign-ins found for this period.</p>
                  ) : (
                    <ul className="space-y-1">
                      {signins.map((s, i) => (
                        <li key={i} className="text-sm flex flex-wrap items-center gap-x-2">
                          <span className="font-mono">{s.email}</span>
                          {s.area ? <span className="text-muted-foreground">— {s.area}</span> : null}
                          <span className="text-muted-foreground">· {s.signedInAt}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
          </GraphReveal>
        </Section>

        <Section title="SuperAdmins">
          <GraphReveal total={saPoints.reduce((sum, p) => sum + p.count, 0)}>
          <p className="text-sm text-muted-foreground mb-4">
            Every SuperAdmin who has signed into the app. Pick one to see their sign-in history, or leave
            "All SuperAdmins" selected to see totals across everyone.
          </p>

          <div className="flex flex-wrap items-end gap-3 mb-4">
            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">SuperAdmin</label>
              <select
                value={selectedSuperAdminId}
                onChange={(e) => setSelectedSuperAdminId(Number(e.target.value))}
                className="text-base rounded border border-border bg-background px-3 py-2 min-w-[280px]"
              >
                <option value={0}>All SuperAdmins{superAdmins.length > 0 ? ` (${superAdmins.length})` : ""}</option>
                {superAdmins.map((a) => (
                  <option key={a.userId} value={a.userId}>
                    {a.name ? `${a.name} — ` : ""}{a.email} ({a.totalLogins} sign-in{a.totalLogins === 1 ? "" : "s"})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Totals per</label>
              <div className="flex gap-1">
                {([
                  ["daily", "Daily"],
                  ["weekly", "Weekly"],
                  ["monthly", "Monthly"],
                  ["yearly", "Yearly"],
                ] as [LocalsPeriod, string][]).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSaPeriod(value)}
                    className={`text-base px-4 py-2 rounded border ${
                      saPeriod === value
                        ? "bg-[#AEECE4] border-[#AEECE4] text-black font-semibold"
                        : "bg-muted/40 border-border text-muted-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading ? (
            <Pending loading={loading} />
          ) : superAdmins.length === 0 ? (
            <p className="text-sm text-muted-foreground">No SuperAdmins have signed in yet.</p>
          ) : saPointsLoading ? (
            <Pending loading={true} />
          ) : saPoints.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sign-ins in this period yet.</p>
          ) : (
            <>
              <SigninLineChart points={saPoints} selectedKey={saSelectedPeriodKey} onSelect={loadSaSignins} />
              <p className="text-xs text-muted-foreground mt-1 print:hidden">Tip: click a point to see which SuperAdmins signed in.</p>

              {saSelectedPeriodKey && (
                <div className="mt-4 rounded-lg border border-border p-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold">
                      Sign-ins on {saSelectedPeriodKey}
                      {!saSigninsLoading && saSignins.length > 0 ? ` (${saSignins.length})` : ""}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setSaSelectedPeriodKey(null); setSaSignins([]); }}
                      className="text-xs text-muted-foreground hover:text-foreground print:hidden"
                    >
                      Close
                    </button>
                  </div>
                  {saSigninsLoading ? (
                    <Pending loading={true} />
                  ) : saSignins.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No sign-ins found for this period.</p>
                  ) : (
                    <ul className="space-y-1">
                      {saSignins.map((s, i) => (
                        <li key={i} className="text-sm flex flex-wrap items-center gap-x-2">
                          <span className="font-mono">{s.email}</span>
                          {s.name ? <span className="text-muted-foreground">— {s.name}</span> : null}
                          <span className="text-muted-foreground">· {s.signedInAt}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
          </GraphReveal>
        </Section>

        <Section title="Holiday Guests">
          <GraphReveal total={hgPoints.reduce((sum, p) => sum + p.count, 0)}>
          <p className="text-sm text-muted-foreground mb-4">
            Every accommodation a holiday guest has signed into. Pick an accommodation to see its sign-in history, or
            leave "All Accommodations" selected to see totals across all of them.
          </p>

          <div className="flex flex-wrap items-end gap-3 mb-4">
            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Accommodation</label>
              <select
                value={selectedAccomId}
                onChange={(e) => setSelectedAccomId(Number(e.target.value))}
                className="text-base rounded border border-border bg-background px-3 py-2 min-w-[280px]"
              >
                <option value={0}>All Accommodations{holidayAccoms.length > 0 ? ` (${holidayAccoms.length})` : ""}</option>
                {holidayAccoms.map((a) => (
                  <option key={a.accommodationId} value={a.accommodationId}>
                    {a.name} ({a.totalLogins} sign-in{a.totalLogins === 1 ? "" : "s"})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Totals per</label>
              <div className="flex gap-1">
                {([
                  ["daily", "Daily"],
                  ["weekly", "Weekly"],
                  ["monthly", "Monthly"],
                  ["yearly", "Yearly"],
                ] as [LocalsPeriod, string][]).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setHgPeriod(value)}
                    className={`text-base px-4 py-2 rounded border ${
                      hgPeriod === value
                        ? "bg-[#AEECE4] border-[#AEECE4] text-black font-semibold"
                        : "bg-muted/40 border-border text-muted-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading ? (
            <Pending loading={loading} />
          ) : holidayAccoms.length === 0 ? (
            <p className="text-sm text-muted-foreground">No holiday guests have signed in yet.</p>
          ) : hgPointsLoading ? (
            <Pending loading={true} />
          ) : hgPoints.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sign-ins in this period yet.</p>
          ) : (
            <>
              <SigninLineChart points={hgPoints} selectedKey={hgSelectedPeriodKey} onSelect={loadHgSignins} />
              <p className="text-xs text-muted-foreground mt-1 print:hidden">Tip: click a point to see which guests signed in.</p>

              {hgSelectedPeriodKey && (
                <div className="mt-4 rounded-lg border border-border p-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold">
                      Sign-ins on {hgSelectedPeriodKey}
                      {!hgSigninsLoading && hgSignins.length > 0 ? ` (${hgSignins.length})` : ""}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setHgSelectedPeriodKey(null); setHgSignins([]); }}
                      className="text-xs text-muted-foreground hover:text-foreground print:hidden"
                    >
                      Close
                    </button>
                  </div>
                  {hgSigninsLoading ? (
                    <Pending loading={true} />
                  ) : hgSignins.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No sign-ins found for this period.</p>
                  ) : (
                    <ul className="space-y-1">
                      {hgSignins.map((s, i) => (
                        <li key={i} className="text-sm flex flex-wrap items-center gap-x-2">
                          <span className="font-medium">{s.accommodation}</span>
                          <span className="text-muted-foreground">· {s.signedInAt}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
          </GraphReveal>
        </Section>

        <Section title="Partners">
          <GraphReveal total={partnerPoints.reduce((sum, p) => sum + p.count, 0)}>
          <p className="text-sm text-muted-foreground mb-4">
            Every partner that has signed into the Partner Portal. Pick a partner to see their sign-in history, or
            leave "All Partners" selected to see totals across all of them.
          </p>

          <div className="flex flex-wrap items-end gap-3 mb-4">
            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Partner</label>
              <select
                value={selectedPartnerKey}
                onChange={(e) => setSelectedPartnerKey(e.target.value)}
                className="text-base rounded border border-border bg-background px-3 py-2 min-w-[280px]"
              >
                <option value="">All Partners{partners.length > 0 ? ` (${partners.length})` : ""}</option>
                {partners.map((p) => (
                  <option key={`${p.entityType}:${p.entityId}`} value={`${p.entityType}:${p.entityId}`}>
                    {p.name} — {p.category} ({p.totalLogins} sign-in{p.totalLogins === 1 ? "" : "s"})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Totals per</label>
              <div className="flex gap-1">
                {([
                  ["daily", "Daily"],
                  ["weekly", "Weekly"],
                  ["monthly", "Monthly"],
                  ["yearly", "Yearly"],
                ] as [LocalsPeriod, string][]).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setPartnersPeriod(value)}
                    className={`text-base px-4 py-2 rounded border ${
                      partnersPeriod === value
                        ? "bg-[#AEECE4] border-[#AEECE4] text-black font-semibold"
                        : "bg-muted/40 border-border text-muted-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading ? (
            <Pending loading={loading} />
          ) : partners.length === 0 ? (
            <p className="text-sm text-muted-foreground">No partners have signed in yet.</p>
          ) : partnersPointsLoading ? (
            <Pending loading={true} />
          ) : partnerPoints.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sign-ins in this period yet.</p>
          ) : (
            <>
              <SigninLineChart points={partnerPoints} selectedKey={pSelectedPeriodKey} onSelect={loadPSignins} />
              <p className="text-xs text-muted-foreground mt-1 print:hidden">Tip: click a point to see which partners signed in.</p>

              {pSelectedPeriodKey && (
                <div className="mt-4 rounded-lg border border-border p-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold">
                      Sign-ins on {pSelectedPeriodKey}
                      {!pSigninsLoading && pSignins.length > 0 ? ` (${pSignins.length})` : ""}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setPSelectedPeriodKey(null); setPSignins([]); }}
                      className="text-xs text-muted-foreground hover:text-foreground print:hidden"
                    >
                      Close
                    </button>
                  </div>
                  {pSigninsLoading ? (
                    <Pending loading={true} />
                  ) : pSignins.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No sign-ins found for this period.</p>
                  ) : (
                    <ul className="space-y-1">
                      {pSignins.map((s, i) => (
                        <li key={i} className="text-sm flex flex-wrap items-center gap-x-2">
                          <span className="font-medium">{s.name || "—"}</span>
                          <span className="text-muted-foreground">— {s.category}</span>
                          <span className="text-muted-foreground">· {s.signedInAt}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
          </GraphReveal>
        </Section>

        <Section title="Overall sign ins">
          <GraphReveal total={overallPoints.reduce((sum, p) => sum + p.count, 0)}>
          <p className="text-sm text-muted-foreground mb-4">
            Every sign-in across the whole platform — Accommodation Guests, Locals, Partners and SuperAdmins combined. Filter to one
            audience, or leave "All audiences" selected to see the grand total over time.
          </p>

          {overallSummary && (
            <div className="flex flex-wrap gap-3 mb-4">
              {([
                ["Accommodation Guests", overallSummary.accommodationGuest],
                ["Locals", overallSummary.local],
                ["Partners", overallSummary.partner],
                ["SuperAdmins", overallSummary.superAdmin],
                ["Reps", overallSummary.rep],
                ["Total", overallSummary.total],
              ] as [string, number][]).map(([label, value]) => (
                <div key={label} className="rounded-lg border border-border px-4 py-3 min-w-[150px]">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="text-2xl font-bold text-foreground">{value}</p>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3 mb-4">
            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Audience</label>
              <select
                value={overallActor}
                onChange={(e) => setOverallActor(e.target.value)}
                className="text-base rounded border border-border bg-background px-3 py-2 min-w-[220px]"
              >
                <option value="">All audiences</option>
                <option value="guest">Accommodation Guests</option>
                <option value="local">Locals</option>
                <option value="partner">Partners</option>
                <option value="superadmin">SuperAdmins</option>
                <option value="rep">Reps</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-muted-foreground mb-1">Totals per</label>
              <div className="flex gap-1">
                {([
                  ["daily", "Daily"],
                  ["weekly", "Weekly"],
                  ["monthly", "Monthly"],
                  ["yearly", "Yearly"],
                ] as [LocalsPeriod, string][]).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setOverallPeriod(value)}
                    className={`text-base px-4 py-2 rounded border ${
                      overallPeriod === value
                        ? "bg-[#AEECE4] border-[#AEECE4] text-black font-semibold"
                        : "bg-muted/40 border-border text-muted-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading ? (
            <Pending loading={loading} />
          ) : overallPointsLoading ? (
            <Pending loading={true} />
          ) : overallPoints.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sign-ins in this period yet.</p>
          ) : (
            <>
              <SigninLineChart points={overallPoints} selectedKey={oSelectedPeriodKey} onSelect={loadOSignins} />
              <p className="text-xs text-muted-foreground mt-1 print:hidden">Tip: click a point to see who signed in.</p>

              {oSelectedPeriodKey && (
                <div className="mt-4 rounded-lg border border-border p-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold">
                      Sign-ins on {oSelectedPeriodKey}
                      {!oSigninsLoading && oSignins.length > 0 ? ` (${oSignins.length})` : ""}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setOSelectedPeriodKey(null); setOSignins([]); }}
                      className="text-xs text-muted-foreground hover:text-foreground print:hidden"
                    >
                      Close
                    </button>
                  </div>
                  {oSigninsLoading ? (
                    <Pending loading={true} />
                  ) : oSignins.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No sign-ins found for this period.</p>
                  ) : (
                    <ul className="space-y-1">
                      {oSignins.map((s, i) => (
                        <li key={i} className="text-sm flex flex-wrap items-center gap-x-2">
                          <span className="font-medium">{s.who || "—"}</span>
                          <span className="text-muted-foreground">— {s.type}</span>
                          <span className="text-muted-foreground">· {s.signedInAt}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
          </GraphReveal>
        </Section>

        <Section title="Charity Support by Province">
          {charityProvinces.length === 0 ? (
            <Pending loading={loading} empty="No charities nominated this month." />
          ) : (
            <>
            <p className="text-xs text-muted-foreground mb-3">
              Charities nominated by partners in {charityMonth || "the current month"}, grouped by province. Tick a charity to see which partners put it forward.
            </p>
            <div className="space-y-4">
              {charityProvinces.map((prov) => (
                <div key={prov.province || "—"} className="rounded-lg border border-border p-3">
                  <p className="text-sm font-semibold mb-2">{prov.province || "(No province)"}</p>
                  <div className="space-y-2">
                    {prov.charities.map((ch, ci) => {
                      const key = `${prov.province}::${ch.name}::${ci}`;
                      const open = !!openCharity[key];
                      return (
                        <div key={key} className="border-b border-border/60 pb-2 last:border-0">
                          <label className="flex items-start gap-2 cursor-pointer text-sm">
                            <input
                              type="checkbox"
                              checked={open}
                              onChange={() => setOpenCharity((o) => ({ ...o, [key]: !o[key] }))}
                              className="mt-1 accent-amber-600"
                            />
                            <span>
                              <span className="font-medium text-foreground">{ch.name}</span>
                              <span className="text-xs text-muted-foreground"> · {ch.partners.length} partner{ch.partners.length === 1 ? "" : "s"}</span>
                              {(ch.address || ch.contact) && (
                                <span className="block text-xs text-muted-foreground">
                                  {[ch.address, ch.contact].filter(Boolean).join(" · ")}
                                </span>
                              )}
                            </span>
                          </label>
                          {open && (
                            <ul className="mt-1 ml-6 list-disc text-sm text-muted-foreground">
                              {ch.partners.length > 0 ? (
                                ch.partners.map((pn, pi) => <li key={pi}>{pn}</li>)
                              ) : (
                                <li>(partner name unavailable)</li>
                              )}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            </>
          )}
        </Section>

        <Section title="Stamp Cards">
          {loyalty && loyalty.cards.length > 0 ? (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-lg border p-3">
                  <div className="text-2xl font-bold text-foreground">{loyalty.totalParticipants}</div>
                  <div className="text-xs text-muted-foreground">Customers stamping</div>
                </div>
                <div className="rounded-lg border p-3">
                  <div className="text-2xl font-bold text-foreground">{loyalty.totalStamps}</div>
                  <div className="text-xs text-muted-foreground">Stamps given</div>
                </div>
                <div className="rounded-lg border p-3">
                  <div className="text-2xl font-bold text-brand">{loyalty.totalReadyToRedeem}</div>
                  <div className="text-xs text-muted-foreground">Cards ready to redeem</div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b">
                      <th className="py-1 pr-3">Partner</th>
                      <th className="py-1 px-2 text-right whitespace-nowrap">Customers</th>
                      <th className="py-1 px-2 text-right whitespace-nowrap">Stamps given</th>
                      <th className="py-1 px-2 text-right whitespace-nowrap">Ready to redeem</th>
                      <th className="py-1 px-2 text-right whitespace-nowrap">Redeemed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loyalty.cards.map((c, i) => (
                      <tr key={i} className="border-b last:border-0 align-top">
                        <td className="py-1.5 pr-3">
                          <div className="font-medium text-foreground">{c.partnerName || `${c.partnerType} #${c.partnerId}`}</div>
                          {(c.rewardText || c.threshold > 0) && (
                            <div className="text-xs text-muted-foreground">
                              {c.rewardText}{c.rewardText && c.threshold > 0 ? " · " : ""}{c.threshold > 0 ? `${c.threshold} stamps` : ""}
                            </div>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-right tabular-nums">{c.participants}</td>
                        <td className="py-1.5 px-2 text-right tabular-nums">{c.totalStamps}</td>
                        <td className="py-1.5 px-2 text-right tabular-nums font-semibold text-brand">{c.readyToRedeem}</td>
                        <td className="py-1.5 px-2 text-right tabular-nums">{c.rewardsRedeemed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                “Customers stamping” counts people with at least one stamp on that card. “Ready to redeem” are full cards awaiting their reward.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No stamp-card activity yet.</p>
          )}
        </Section>

        <Section title="Business Metrics">
          {!bizStats ? (
            <Pending loading={loading} />
          ) : (
            <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
              {([
                ["Monthly Recurring (MRR)", rand(bizStats.mrrCents)],
                ["Active Partners", String(bizStats.activePartners)],
                ["New this month", String(bizStats.newThisMonth)],
                ["Churned this month", String(bizStats.churnedThisMonth)],
                ["Monthly churn", `${bizStats.churnRatePct.toFixed(1)}%`],
                ["Booking GMV (this month)", rand(bizStats.bookingGmvCentsMonth)],
              ] as [string, string][]).map(([label, value]) => (
                <div key={label} className="rounded-lg border border-border p-3">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="text-2xl font-bold">{value}</p>
                </div>
              ))}
            </div>

            <div className="mb-6">
              <p className="text-xs font-medium text-muted-foreground mb-2">Active partners by plan</p>
              <div className="flex flex-wrap gap-2">
                {Object.entries(bizStats.tierMix).map(([k, v]) => (
                  <span key={k} className="text-xs px-2 py-1 rounded border bg-muted/40 border-border">
                    {tierLabel(k)}: <span className="font-semibold">{v}</span>
                  </span>
                ))}
              </div>
            </div>

            <p className="text-xs font-medium text-muted-foreground mb-2">Last 12 months</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground border-b border-border">
                    <th className="py-2 pr-3">Month</th>
                    <th className="py-2 pr-3">New</th>
                    <th className="py-2 pr-3">Churned</th>
                    <th className="py-2 pr-3">Invoiced revenue</th>
                    <th className="py-2 pr-3">Invoices</th>
                  </tr>
                </thead>
                <tbody>
                  {bizStats.months.map((m) => (
                    <tr key={m.month} className="border-b border-border/50">
                      <td className="py-2 pr-3">{m.month}</td>
                      <td className="py-2 pr-3">{m.newPartners}</td>
                      <td className="py-2 pr-3">{m.churned}</td>
                      <td className="py-2 pr-3">{rand(m.invoicedCents)}</td>
                      <td className="py-2 pr-3">{m.invoices}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </Section>

        <Section title="Engagement — QR Scans & Activity">
          {!events ? (
            <Pending loading={loading} />
          ) : (
            <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
              {Object.entries(events.byTypeThisMonth).length === 0 ? (
                <p className="text-sm text-muted-foreground col-span-full">
                  No events recorded this month yet — QR scans will appear here as people scan partner codes.
                </p>
              ) : (
                Object.entries(events.byTypeThisMonth).map(([type, count]) => (
                  <div key={type} className="rounded-lg border border-border p-3">
                    <p className="text-xs text-muted-foreground">{type.replace(/_/g, " ")} (this month)</p>
                    <p className="text-2xl font-bold">{count}</p>
                  </div>
                ))
              )}
            </div>

            <p className="text-xs font-medium text-muted-foreground mb-2">QR scans — last 12 months</p>
            <div className="flex items-end gap-1 h-24 overflow-x-auto pb-1">
              {(() => {
                const max = Math.max(1, ...events.qrScanMonths.map((x) => x.count));
                return events.qrScanMonths.map((m) => (
                  <div
                    key={m.month}
                    className="flex flex-col items-center justify-end shrink-0"
                    style={{ width: 40 }}
                    title={`${m.month}: ${m.count}`}
                  >
                    <span className="text-[10px] mb-1">{m.count}</span>
                    <div className="w-full rounded-t bg-[#AEECE4]" style={{ height: `${Math.max(6, (m.count / max) * 100)}%` }} />
                    <span className="text-[9px] text-muted-foreground mt-1">{m.month.slice(2)}</span>
                  </div>
                ));
              })()}
            </div>

            {events.topSearches && events.topSearches.length > 0 && (
              <div className="mt-6">
                <p className="text-xs font-medium text-muted-foreground mb-2">Top searches this month</p>
                <div className="flex flex-wrap gap-2">
                  {events.topSearches.map((sc) => (
                    <span key={sc.term} className="text-xs px-2 py-1 rounded border bg-muted/40 border-border">
                      {sc.term}: <span className="font-semibold">{sc.count}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            </>
          )}
        </Section>

        <Section title="Category clicks">
          {!categoryClicks ? (
            <Pending loading={loading} />
          ) : categoryClicks.categories.length === 0 ? (
            <p className="text-sm text-muted-foreground">No category clicks recorded yet — these accrue as users open the category tabs (Restaurants, Business/Services, etc.).</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground mb-4">
                Category engagement by all users since launch — every time a category was opened plus every listing viewed inside it — and each category's share of the {categoryClicks.total} total clicks.
              </p>
              <div className="space-y-2">
                {categoryClicks.categories.map((c) => (
                  <div key={c.category} className="flex items-center gap-3">
                    <div className="w-44 sm:w-52 shrink-0 text-sm">{CATEGORY_LABELS[c.category] || c.category}</div>
                    <div className="flex-1 min-w-0 bg-muted/40 rounded h-5 overflow-hidden">
                      <div className="h-full bg-[#AEECE4]" style={{ width: `${c.pct}%` }} />
                    </div>
                    <div className="w-28 shrink-0 text-sm text-right tabular-nums">
                      {c.count} <span className="text-muted-foreground">({c.pct.toFixed(1)}%)</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>

        <Section title="Emergency clicks">
          {!categoryClicks ? (
            <Pending loading={loading} />
          ) : (
            <p className="text-sm text-muted-foreground">
              The red <span className="font-semibold text-foreground">Emergency</span> button has been opened from the landing page{" "}
              <span className="font-semibold text-foreground tabular-nums">{categoryClicks.emergencyClicks ?? 0}</span>{" "}
              time{(categoryClicks.emergencyClicks ?? 0) === 1 ? "" : "s"} — these are people who used Emergency without signing in.
            </p>
          )}
        </Section>

        <Section title="Agents — Performance & Commissions">
          {!repStats ? (
            <Pending loading={loading} />
          ) : (
            <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Active Agents</p>
                <p className="text-2xl font-bold">{repStats.totalActiveReps}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Team Leaders</p>
                <p className="text-2xl font-bold">{repStats.totalTeamLeaders}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Monthly Recurring</p>
                <p className="text-2xl font-bold">{rand(repStats.totalMrrCents)}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Total Commissions</p>
                <p className="text-2xl font-bold">{rand(repStats.totalCommissionCents)}</p>
              </div>
            </div>

            {repStats.reps.length === 0 ? (
              <p className="text-sm text-muted-foreground">No reps yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b border-border">
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">Agent</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Partners</th>
                      <th className="py-2 pr-3">MRR</th>
                      <th className="py-2 pr-3">Own 25%</th>
                      <th className="py-2 pr-3">Override 10%</th>
                      <th className="py-2 pr-3">Total</th>
                      <th className="py-2 pr-3">Downline</th>
                      <th className="py-2 pr-3">Downline MRR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {repStats.reps.map((r, idx) => (
                      <tr key={r.repCode} className="border-b border-border/50">
                        <td className="py-2 pr-3">{idx + 1}</td>
                        <td className="py-2 pr-3">
                          {r.repName || "(no name)"}
                          {r.isTeamLeader && (
                            <span className="ml-2 text-xs rounded px-1.5 py-0.5 bg-[#AEECE4] text-black">TL</span>
                          )}
                          <span className="block text-xs text-muted-foreground font-mono">{r.repCode}</span>
                        </td>
                        <td className="py-2 pr-3">{r.status}</td>
                        <td className="py-2 pr-3">{r.partnersSigned}</td>
                        <td className="py-2 pr-3">{rand(r.activeMrrCents)}</td>
                        <td className="py-2 pr-3">{rand(r.ownCommissionCents)}</td>
                        <td className="py-2 pr-3">{rand(r.overrideCommissionCents)}</td>
                        <td className="py-2 pr-3 font-semibold">{rand(r.totalCommissionCents)}</td>
                        <td className="py-2 pr-3">{r.downlineCount}</td>
                        <td className="py-2 pr-3">{rand(r.downlineMrrCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            </>
          )}
        </Section>

        <Section title="Agent Onboarding Activity">
          <p className="text-sm text-muted-foreground mb-4">
            How many clients each rep has onboarded, broken down by Tier, and which days they were active.
            Built from the listings each rep has already created — this is a real report, not a placeholder.
          </p>

          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : reps.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No rep submissions yet — this fills in once reps start onboarding clients through the Tap-Based Mobile Onboarding app.
            </p>
          ) : (
            <div className="space-y-6">
              {reps.map((rep) => {
                const days = Object.keys(rep.dailyCounts).sort();
                const maxCount = Math.max(1, ...Object.values(rep.dailyCounts));

                return (
                  <div key={rep.repCode} className="border border-border rounded-lg p-4 space-y-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <p className="font-semibold text-lg">{rep.repName || "(no name)"}</p>
                        <p className="text-sm text-muted-foreground font-mono">{rep.repCode}</p>
                      </div>
                      <p className="text-sm">
                        <span className="font-semibold">{rep.totalClients}</span> client{rep.totalClients === 1 ? "" : "s"} total
                      </p>
                    </div>

                    <div>
                      <p className="text-xs font-medium text-muted-foreground mb-2">By Tier</p>
                      <div className="flex flex-wrap gap-2">
                        {TIER_ORDER.filter((t) => rep.byTier[t]).map((tier) => (
                          <span
                            key={tier}
                            className="text-xs px-2 py-1 rounded border bg-muted/40 border-border"
                          >
                            {tierLabel(tier)}: <span className="font-semibold">{rep.byTier[tier]}</span>
                          </span>
                        ))}
                      </div>
                    </div>

                    {days.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-2">
                          Clients onboarded per day
                        </p>
                        <div className="flex items-end gap-1 h-24 overflow-x-auto pb-1">
                          {days.map((day) => {
                            const count = rep.dailyCounts[day];
                            const heightPct = Math.max(8, (count / maxCount) * 100);
                            return (
                              <div
                                key={day}
                                className="flex flex-col items-center justify-end shrink-0"
                                style={{ width: 28 }}
                                title={`${day}: ${count}`}
                              >
                                <div
                                  className="w-full rounded-t bg-[#AEECE4]"
                                  style={{ height: `${heightPct}%` }}
                                />
                                <span className="text-[9px] text-muted-foreground mt-1 rotate-45 origin-top-left whitespace-nowrap">
                                  {day.slice(5)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      </div>
      </PrintContext.Provider>
    </div>
  );
}
