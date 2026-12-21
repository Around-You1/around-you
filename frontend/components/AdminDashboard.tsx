import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Home, UtensilsCrossed, Scissors, Camera, BarChart3, Building2, UserRound, ChevronDown, ShoppingBag, HandHeart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAuthenticatedBackend } from "../lib/backend";
import { enablePushNotifications } from "../lib/push";
import { useToast } from "@/components/ui/use-toast";
import StatsCard from "../components/StatsCard";
import PartnerCategoryMetrics from "../components/PartnerCategoryMetrics";
import LogoPlaceholder from "../components/LogoPlaceholder";
import AccommodationTab from "../components/AccommodationTab";
import RestaurantTab from "../components/RestaurantTab";
import ServiceTab from "../components/ServiceTab";
import AttractionTab from "../components/AttractionTab";
import RepsTab from "../components/RepsTab";
import BillingTab from "../components/BillingTab";
import ModerationTab from "../components/ModerationTab";
import ArchivedTab from "../components/ArchivedTab";
import CouncillorsTab from "../components/CouncillorsTab";
import EstateTab from "../components/EstateTab";
import MarketsEventsTab from "../components/MarketsEventsTab";
import { ShieldAlert } from "lucide-react";

// Shrink an image file in the browser to a ~1600px JPEG data URL, so push
// broadcast photos upload small and fast.
function scalePushImage(file: File, maxDim = 1600, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const im = document.createElement("img");
      im.onerror = () => reject(new Error("bad image"));
      im.onload = () => {
        let w = im.naturalWidth, h = im.naturalHeight;
        if (w > maxDim || h > maxDim) { const sc = Math.min(maxDim / w, maxDim / h); w = Math.round(w * sc); h = Math.round(h * sc); }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const cx = canvas.getContext("2d");
        if (!cx) { resolve(reader.result as string); return; }
        cx.drawImage(im, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      im.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export default function AdminDashboard() {
  const router = useRouter();
  const [stats, setStats] = useState({
    totalAccommodations: 0,
    totalRestaurants: 0,
    totalServices: 0,
    totalAttractions: 0,
    totalPartners: 0,
    activePartners: 0,
    inactivePartners: 0,
    accommodationStats: { totalCount: 0, activeCount: 0, inactiveCount: 0, suspendedCount: 0 },
    restaurantStats: { totalCount: 0, activeCount: 0, inactiveCount: 0, suspendedCount: 0 },
    serviceStats: { totalCount: 0, activeCount: 0, inactiveCount: 0, suspendedCount: 0 },
    attractionStats: { totalCount: 0, activeCount: 0, inactiveCount: 0, suspendedCount: 0 },
    retailStats: { totalCount: 0, activeCount: 0, inactiveCount: 0, suspendedCount: 0 },
    nonprofitStats: { totalCount: 0, activeCount: 0, inactiveCount: 0, suspendedCount: 0 },
  });

  const zero = { totalCount: 0, activeCount: 0, inactiveCount: 0, suspendedCount: 0 };
  const [estateStats, setEstateStats] = useState({ agencies: zero, agents: zero });

  const { toast } = useToast();
  const [tab, setTab] = useState("accommodations");
  const [modOpenCount, setModOpenCount] = useState(0);
  const [pendingCouncillors, setPendingCouncillors] = useState(0);
  const [alertReport, setAlertReport] = useState<any>(null);
  const deleteAlert = async (id: number, title: string) => {
    if (!window.confirm(`Delete this alert?\n\n"${title || "(no title)"}"\n\nThis removes it from everyone's inbox and the report. This cannot be undone.`)) return;
    try {
      await getAuthenticatedBackend().push.deleteNotification({ id });
      toast({ title: "Alert deleted" });
      loadAlerts();
    } catch (e: any) {
      toast({ title: "Could not delete alert", description: e?.message || "Please try again.", variant: "destructive" });
    }
  };

  const loadAlerts = async () => {
    try { const r: any = await getAuthenticatedBackend().analytics.alerts(); setAlertReport(r); } catch { /* ignore */ }
  };
  useEffect(() => { loadAlerts(); }, []);
  const [pendingByCat, setPendingByCat] = useState<Record<string, number>>({});
  const [pushTitle, setPushTitle] = useState("");
  const [pushBody, setPushBody] = useState("");
  const [pushExpires, setPushExpires] = useState("");
  const [pushRemind, setPushRemind] = useState("");
  const [pushImages, setPushImages] = useState<string[]>([]);
  const [pushSending, setPushSending] = useState(false);
  const [pendingReps, setPendingReps] = useState(0);
  const [metricsOpen, setMetricsOpen] = useState(false);

  useEffect(() => {
    loadStats();
    loadModCount();
    loadCouncillorCount();
    loadPendingCount();
    loadPendingReps();
    loadEstate();
    // PendingApplications broadcasts this after an onboard/decline so the
    // per-tab badges stay live without a page reload.
    const refresh = () => { loadPendingCount(); loadPendingReps(); };
    window.addEventListener("pending-apps-changed", refresh);
    return () => window.removeEventListener("pending-apps-changed", refresh);
  }, []);

  const loadPendingReps = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const res: any = await backend.auth.listReps();
      const n = (res.reps || []).filter((r: any) => r.status === "Inactive").length;
      setPendingReps(n);
    } catch {
      // non-fatal
    }
  };

  const loadPendingCount = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const res: any = await backend.partnerApp.list({ status: "Pending" });
      const tally: Record<string, number> = {};
      for (const a of res.applications || []) {
        const c = (a.category || "").toLowerCase();
        tally[c] = (tally[c] || 0) + 1;
      }
      setPendingByCat(tally);
    } catch {
      // non-fatal
    }
  };

  const loadEstate = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const [ag, agn]: any = await Promise.all([backend.estate.listAgencies(), backend.estate.listAllAgents()]);
      const roll = (arr: any[]) => {
        const active = arr.filter((x) => x.isActive !== false).length;
        return { totalCount: arr.length, activeCount: active, inactiveCount: arr.length - active, suspendedCount: 0 };
      };
      setEstateStats({ agencies: roll(ag.agencies || []), agents: roll(agn.agents || []) });
    } catch {
      // non-fatal
    }
  };

  const loadModCount = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const res = await backend.moderation.flags();
      setModOpenCount(Number((res as any).openCount || 0));
    } catch {
      // non-fatal — the moderation tab will surface any real error
    }
  };

  const loadCouncillorCount = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const res: any = await backend.admin.listCouncillors();
      setPendingCouncillors((res?.councillors || []).filter((c: any) => c.status === "pending").length);
    } catch {
      // non-fatal — the councillors tab surfaces any real error
    }
  };

  const loadStats = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const data = await backend.stats.get();
      setStats(data);
    } catch (error) {
      console.error("Failed to load stats:", error);
      toast({
        title: "Error",
        description: "Failed to load dashboard statistics",
        variant: "destructive",
      });
    }
  };

  const pendingTotal = Object.values(pendingByCat).reduce((a, b) => a + b, 0);

  // Aggregate totals across all six partner categories for the collapsed summary.
  const metricsAgg = [
    stats.accommodationStats, stats.restaurantStats, stats.serviceStats, stats.attractionStats,
    stats.retailStats, stats.nonprofitStats,
    estateStats.agencies, estateStats.agents,
  ].reduce(
    (a, s) => ({
      total: a.total + (s?.totalCount || 0),
      active: a.active + (s?.activeCount || 0),
      inactive: a.inactive + (s?.inactiveCount || 0),
      suspended: a.suspended + (s?.suspendedCount || 0),
    }),
    { total: 0, active: 0, inactive: 0, suspended: 0 }
  );
  // Small red count badge shown to the right of a tab name.
  const catBadge = (key: string) => {
    const n = pendingByCat[key] || 0;
    if (n === 0) return null;
    return (
      <span
        title={`${n} pending application${n === 1 ? "" : "s"}`}
        className="ml-1.5 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-[10px] font-bold h-4 min-w-[16px] px-1"
      >
        {n}
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-background p-6">
      <div className="max-w-7xl mx-auto space-y-8 px-3 sm:px-6 overflow-x-clip">
        <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-center">
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
            <h1 className="text-3xl sm:text-4xl font-bold text-foreground">Admin Dashboard</h1>
            {modOpenCount + pendingTotal + pendingReps > 0 && (
              <span
                title={`${pendingTotal} pending partner application${pendingTotal === 1 ? "" : "s"} · ${pendingReps} pending agent application${pendingReps === 1 ? "" : "s"} · ${modOpenCount} flagged item${modOpenCount === 1 ? "" : "s"} to review`}
                className="inline-flex items-center justify-center min-w-[28px] h-7 px-2 rounded-full bg-red-600 text-white text-sm font-bold shadow"
                aria-label={`${modOpenCount + pendingTotal + pendingReps} items need attention`}
              >
                {modOpenCount + pendingTotal + pendingReps}
              </span>
            )}
            <Button variant="outline" onClick={() => router.push("/admin-analytics")}>
              <BarChart3 className="w-4 h-4 mr-2" />
              Analytics Dashboard
            </Button>
          </div>
          <LogoPlaceholder allowUpload={true} />
        </div>

        <div className="rounded-xl border-2 border-green-500 bg-background p-5 space-y-3">
          <h2 className="text-lg font-bold text-foreground">Send a push notification</h2>
          <p className="text-sm text-muted-foreground">Reaches every Local who has turned on alerts — anonymously, no email or number needed. Use it for new deals, a new partner, or a lucky-draw winner.</p>
          <input
            value={pushTitle}
            onChange={(e) => setPushTitle(e.target.value)}
            placeholder="Title (e.g. New deal at Blue Whale!)"
            className="w-full rounded border border-border bg-background px-3 py-2"
          />
          <textarea
            value={pushBody}
            onChange={(e) => setPushBody(e.target.value)}
            placeholder="Message (optional)"
            rows={2}
            className="w-full rounded border border-border bg-background px-3 py-2"
          />
          <div className="space-y-1">
            <label className="block text-sm text-muted-foreground">End date &amp; time (optional) — the message is removed from everyone's inbox after this. Leave blank to keep it until you remove it.</label>
            <input
              type="datetime-local"
              value={pushExpires}
              onChange={(e) => setPushExpires(e.target.value)}
              className="w-full rounded border border-border bg-background px-3 py-2"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-sm text-muted-foreground">Remind date &amp; time (optional) — everyone gets a second phone alert at this time (e.g. the day before). Leave blank for no reminder.</label>
            <input
              type="datetime-local"
              value={pushRemind}
              onChange={(e) => setPushRemind(e.target.value)}
              className="w-full rounded border border-border bg-background px-3 py-2"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-sm text-muted-foreground">Photos (optional — up to 3). They appear with the message in the in-app inbox.</label>
            {pushImages.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-1">
                {pushImages.map((src, i) => (
                  <div key={i} className="relative">
                    <img src={src} alt="" className="w-16 h-16 object-cover rounded-md border border-border" />
                    <button type="button" aria-label="Remove image" onClick={() => setPushImages((prev) => prev.filter((_, j) => j !== i))}
                      className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-red-600 text-white text-xs leading-5 text-center">×</button>
                  </div>
                ))}
              </div>
            )}
            {pushImages.length < 3 && (
              <input type="file" accept="image/*" multiple className="text-sm text-muted-foreground"
                onChange={async (e) => {
                  const files = Array.from(e.target.files || []);
                  e.currentTarget.value = "";
                  if (files.length === 0) return;
                  const slots = 3 - pushImages.length;
                  for (const f of files.slice(0, Math.max(0, slots))) {
                    try { const u = await scalePushImage(f); setPushImages((prev) => (prev.length >= 3 ? prev : [...prev, u])); } catch { /* skip bad file */ }
                  }
                }} />
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={pushSending}
              className="border-brand text-brand hover:bg-brand/10"
              onClick={async () => {
                setPushSending(true);
                try {
                  const en = await enablePushNotifications();
                  if (en !== "ok") {
                    toast({ title: "Enable alerts on this device first", description: en === "denied" ? "Allow notifications for this site, then try again." : en === "unsupported" ? "This browser can't receive push here." : "Couldn't enable notifications on this device.", variant: "destructive" });
                    return;
                  }
                  const res: any = await getAuthenticatedBackend().push.send({ title: pushTitle.trim() || "Test — Around You", body: pushBody.trim() || "If you can see this, push notifications are working 🎉", audience: "self", images: pushImages });
                  toast({ title: res?.sent ? "Test sent" : "No device reached", description: res?.sent ? "Check this device for the notification." : "Allow notifications and try again." });
                } catch (e: any) {
                  toast({ title: "Couldn't send test", description: e?.message || "Please try again.", variant: "destructive" });
                } finally { setPushSending(false); }
              }}
            >
              {pushSending ? "Working…" : "Send a test to this device"}
            </Button>
            <Button
              disabled={pushSending || !pushTitle.trim()}
              className="bg-brand hover:bg-brand/90 text-brand-foreground font-semibold"
              onClick={async () => {
                setPushSending(true);
                try {
                  const res: any = await getAuthenticatedBackend().push.send({ title: pushTitle.trim(), body: pushBody.trim(), audience: "local", expiresAt: pushExpires ? new Date(pushExpires).toISOString() : undefined, remindAt: pushRemind ? new Date(pushRemind).toISOString() : undefined, images: pushImages });
                  toast({ title: "Notification sent", description: `Delivered to ${res?.sent ?? 0} device${res?.sent === 1 ? "" : "s"}${res?.failed ? `, ${res.failed} failed` : ""}.` });
                  setPushTitle(""); setPushBody(""); setPushExpires(""); setPushRemind(""); setPushImages([]); loadAlerts();
                } catch (e: any) {
                  toast({ title: "Couldn't send", description: e?.message || "Please try again.", variant: "destructive" });
                } finally { setPushSending(false); }
              }}
            >
              {pushSending ? "Sending…" : "Send to all Locals"}
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-border p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-foreground">Alert delivery</h2>
            <button type="button" onClick={loadAlerts} className="text-xs text-brand hover:underline">Refresh</button>
          </div>
          {!alertReport ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <>
              <div className="rounded-lg border border-brand/30 bg-brand/10 px-4 py-3">
                <p className="text-sm font-semibold text-foreground">
                  {alertReport.alertsOnLocals} of {alertReport.totalLocals} Locals have alerts on{alertReport.totalLocals > 0 ? ` (${Math.round((alertReport.alertsOnLocals / alertReport.totalLocals) * 100)}%)` : ""}
                </p>
                <p className="text-xs text-muted-foreground">These get a phone notification the moment you post an alert. The rest only see it when they next open the app.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <div className="rounded-lg border border-border px-4 py-3 min-w-[140px]">
                  <p className="text-xs text-muted-foreground">Locals (in-app reach)</p>
                  <p className="text-2xl font-bold">{alertReport.totalLocals}</p>
                </div>
                <div className="rounded-lg border border-border px-4 py-3 min-w-[140px]">
                  <p className="text-xs text-muted-foreground">Locals with alerts on</p>
                  <p className="text-2xl font-bold">{alertReport.alertsOnLocals}</p>
                </div>
                <div className="rounded-lg border border-border px-4 py-3 min-w-[140px]">
                  <p className="text-xs text-muted-foreground">Locals + Guests with alerts on</p>
                  <p className="text-2xl font-bold">{alertReport.alertsOnAll}</p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                &ldquo;In-app reach&rdquo; is every Local who sees the alert when they open the app. &ldquo;Alerts on&rdquo; is how many receive a phone push. &ldquo;Opened&rdquo; counts recipients who have opened each alert in their inbox &mdash; it grows as people open the app.
              </p>
              {alertReport.alerts && alertReport.alerts.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-muted-foreground">
                      <th className="py-1 pr-3">Alert</th>
                      <th className="py-1 pr-3">Sent</th>
                      <th className="py-1 pr-3">Audience</th>
                      <th className="py-1 pr-3 text-right">Opened</th>
                      <th className="py-1 pl-3 text-right">Action</th>
                    </tr></thead>
                    <tbody>
                      {alertReport.alerts.map((a: any) => (
                        <tr key={a.id} className="border-t border-border/50">
                          <td className="py-1.5 pr-3">{a.title || "(no title)"}</td>
                          <td className="py-1.5 pr-3 whitespace-nowrap">{a.createdAt ? new Date(a.createdAt).toLocaleString() : "\u2014"}</td>
                          <td className="py-1.5 pr-3">{a.audience === "all" ? "Everyone" : "Locals"}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{a.opens}</td>
                          <td className="py-1.5 pl-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => deleteAlert(a.id, a.title)}
                              className="rounded-md border border-red-500/60 px-2.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-500/10"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No alerts sent yet.</p>
              )}
            </>
          )}
        </div>

        <div className="space-y-2">
          <h2 className="text-lg font-bold text-foreground">Partner Metrics by Category</h2>

          <button
            onClick={() => setMetricsOpen((v) => !v)}
            aria-expanded={metricsOpen}
            className="w-full flex items-center justify-between gap-4 rounded-xl border-2 border-green-500 bg-background px-5 py-3 text-left hover:bg-green-500/5 transition-colors"
          >
            <span className="flex flex-wrap items-center gap-x-8 gap-y-1 text-sm sm:text-base">
              <span className="font-semibold text-foreground">Total {metricsAgg.total}</span>
              <span className="text-green-600 font-medium">Active {metricsAgg.active}</span>
              <span className="text-red-500 font-medium">Inactive {metricsAgg.inactive}</span>
              <span className="text-amber-600 font-medium">Suspended {metricsAgg.suspended}</span>
            </span>
            <ChevronDown className={`w-5 h-5 shrink-0 text-muted-foreground transition-transform ${metricsOpen ? "rotate-180" : ""}`} />
          </button>

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2" style={{ display: metricsOpen ? undefined : "none" }}>
            <PartnerCategoryMetrics
              title="Acc"
              icon={Home}
              color="#007BFF"
              stats={stats.accommodationStats}
            />
            <PartnerCategoryMetrics
              title="Rest"
              icon={UtensilsCrossed}
              color="#FF3B30"
              stats={stats.restaurantStats}
            />
            <PartnerCategoryMetrics
              title="Serv"
              icon={Scissors}
              color="#34C759"
              stats={stats.serviceStats}
            />
            <PartnerCategoryMetrics
              title="Att"
              icon={Camera}
              color="#FFD60A"
              stats={stats.attractionStats}
            />
            <PartnerCategoryMetrics
              title="Retail/​Shops"
              icon={ShoppingBag}
              color="#FF9500"
              stats={stats.retailStats}
            />
            <PartnerCategoryMetrics
              title="Estate Agencies"
              icon={Building2}
              color="#AF52DE"
              stats={estateStats.agencies}
            />
            <PartnerCategoryMetrics
              title="Estate Agents"
              icon={UserRound}
              color="#00C7BE"
              stats={estateStats.agents}
            />
            <PartnerCategoryMetrics
              title="NPO / PBO"
              icon={HandHeart}
              color="#5856D6"
              stats={stats.nonprofitStats}
            />
          </div>
        </div>

        {pendingReps > 0 && (
          <button
            onClick={() => setTab("reps")}
            className="w-full flex items-center gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-left hover:bg-red-500/15 transition-colors"
          >
            <UserRound className="w-5 h-5 text-red-600 shrink-0" />
            <span className="text-sm text-foreground">
              <strong>{pendingReps}</strong> new agent {pendingReps === 1 ? "application" : "applications"} awaiting approval. Click to review.
            </span>
          </button>
        )}

        {pendingTotal > 0 && (
          <button
            onClick={() => {
              const first = ["accommodation", "restaurant", "service", "attraction", "estate", "retail", "nonprofit"].find((c) => (pendingByCat[c] || 0) > 0);
              const map: Record<string, string> = { accommodation: "accommodations", restaurant: "restaurants", service: "services", attraction: "attractions", estate: "realestate", retail: "retail", nonprofit: "nonprofit" };
              if (first) setTab(map[first]);
            }}
            className="w-full flex items-center gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-left hover:bg-red-500/15 transition-colors"
          >
            <Building2 className="w-5 h-5 text-red-600 shrink-0" />
            <span className="text-sm text-foreground">
              <strong>{pendingTotal}</strong> pending partner {pendingTotal === 1 ? "application" : "applications"} awaiting review. Click to open.
            </span>
          </button>
        )}

        {modOpenCount > 0 && (
          <button
            onClick={() => setTab("moderation")}
            className="w-full flex items-center gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-left hover:bg-red-500/15 transition-colors"
          >
            <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" />
            <span className="text-sm text-foreground">
              <strong>{modOpenCount}</strong> flagged {modOpenCount === 1 ? "item needs" : "items need"} review
              (profanity, hate/abuse, AI-detected content, or duplicate profiles). Click to review.
            </span>
          </button>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Manage Content</CardTitle>
          </CardHeader>
          <CardContent>
            <Tabs value={tab} onValueChange={setTab} className="space-y-6">
              <div className="space-y-2">
                {/* Row 1: primary partner categories */}
                <TabsList className="grid w-full h-auto! grid-cols-2 sm:grid-cols-4 gap-1">
                  <TabsTrigger value="accommodations" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Accommodation/​Caravan Parks{catBadge("accommodation")}</TabsTrigger>
                  <TabsTrigger value="restaurants" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Restaurants/​Takeaways{catBadge("restaurant")}</TabsTrigger>
                  <TabsTrigger value="attractions" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Attractions/​Activities{catBadge("attraction")}</TabsTrigger>
                  <TabsTrigger value="marketsevents" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Markets/​Events</TabsTrigger>
                </TabsList>

                {/* Row 2: additional partner categories */}
                <TabsList className="grid w-full h-auto! grid-cols-2 sm:grid-cols-4 gap-1">
                  <TabsTrigger value="services" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Business/​Services{catBadge("service")}</TabsTrigger>
                  <TabsTrigger value="retail" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Retail/​Shops{catBadge("retail")}</TabsTrigger>
                  <TabsTrigger value="realestate" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Real Estate{catBadge("estate")}</TabsTrigger>
                  <TabsTrigger value="nonprofit" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">NPO / PBO{catBadge("nonprofit")}</TabsTrigger>
                </TabsList>

                {/* Row 2: admin sections */}
                <TabsList className="grid w-full h-auto! grid-cols-2 sm:grid-cols-5 gap-1">
                  <TabsTrigger value="reps" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">
                    Agents
                    {pendingReps > 0 && (
                      <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-[10px] font-bold h-4 min-w-[16px] px-1">
                        {pendingReps}
                      </span>
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="billing" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Billing</TabsTrigger>
                  <TabsTrigger value="moderation" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">
                    Moderation
                    {modOpenCount > 0 && (
                      <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-[10px] font-bold h-4 min-w-[16px] px-1">
                        {modOpenCount}
                      </span>
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="councillors" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">
                    Councillors
                    {pendingCouncillors > 0 && (
                      <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-[10px] font-bold h-4 min-w-[16px] px-1">
                        {pendingCouncillors}
                      </span>
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="archived" className="min-h-[44px] h-auto py-1.5 whitespace-normal leading-tight text-xs sm:text-sm touch-manipulation data-[state=active]:text-brand dark:data-[state=active]:text-brand">Archived</TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="accommodations">
                <AccommodationTab onUpdate={loadStats} />
              </TabsContent>

              <TabsContent value="restaurants">
                <RestaurantTab onUpdate={loadStats} />
              </TabsContent>

              <TabsContent value="services">
                <ServiceTab onUpdate={loadStats} />
              </TabsContent>

              <TabsContent value="retail">
                <ServiceTab entityKind="retail" onUpdate={loadStats} />
              </TabsContent>

              <TabsContent value="attractions">
                <AttractionTab onUpdate={loadStats} />
              </TabsContent>

              <TabsContent value="reps">
                <RepsTab />
              </TabsContent>

              <TabsContent value="billing">
                <BillingTab />
              </TabsContent>

              <TabsContent value="moderation">
                <ModerationTab onCountChange={setModOpenCount} />
              </TabsContent>

              <TabsContent value="councillors">
                <CouncillorsTab onCountChange={setPendingCouncillors} />
              </TabsContent>

              <TabsContent value="archived">
                <ArchivedTab />
              </TabsContent>

              <TabsContent value="realestate">
                <EstateTab />
              </TabsContent>

              <TabsContent value="nonprofit">
                <ServiceTab entityKind="nonprofit" onUpdate={loadStats} />
              </TabsContent>

              <TabsContent value="marketsevents">
                <MarketsEventsTab onUpdate={loadStats} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
