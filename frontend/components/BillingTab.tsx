import { useState, useEffect, useMemo, type ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import ImageUpload from "../components/ImageUpload";
import AccountantsCard from "../components/AccountantsCard";
import { getAuthenticatedBackend } from "../lib/backend";
import { API_BASE_URL } from "@/backend/client";
import { BOOKINGS_ENABLED } from "../lib/features";
import { useToast } from "@/components/ui/use-toast";

interface Subscription {
  id: number;
  partnerType: string;
  partnerId: number;
  plan: string;
  tier: number;
  audience: string;
  monthlyCents: number;
  repCode: string;
  status: string;
  nextBillDate: string;
  partnerName: string;
  billable: boolean;
  expected: boolean;
  partnerExists?: boolean;
}

interface Invoice {
  id: number;
  invoiceNumber: string;
  partnerType: string;
  partnerId: number;
  billName: string;
  repCode: string;
  periodStart: string;
  periodEnd: string;
  totalCents: number;
  status: string;
  issuedAt: string;
  billable: boolean;
  partnerExists?: boolean;
  partnerSuspended?: boolean;
  billContactNumber?: string;
  pdfToken?: string;
}

interface Commission {
  id: number;
  repCode: string;
  type: string;
  sourceRepCode: string;
  partnerType: string;
  partnerId: number;
  invoiceId: number;
  periodStart: string;
  amountCents: number;
  status: string;
}

interface RepStatement {
  repCode: string;
  ownCents: number;
  overrideCents: number;
  totalCents: number;
  paidCents: number;
  accruedCents: number;
  payToRepCode?: string;
  payToName?: string;
}

interface CommissionRollup {
  totalCents: number;
  totalPaidCents: number;
  totalAccruedCents: number;
  byRep: RepStatement[];
}

interface BookingRow {
  id: number;
  entityType: string;
  entityName: string;
  customerName: string;
  bookingDate: string;
  totalCents: number;
  commissionCents: number;
  status: string;
  createdAt: string;
  kind?: string;
  items?: string;
}

interface BookingLedger {
  rows: BookingRow[];
  count: number;
  totalValueCents: number;
  totalCommissionCents: number;
}

interface AccCodeStatus {
  isSet: boolean;
  source: string; // "in-app" | "fly-secret" | "none"
  updatedAt: string;
  updatedBy: string;
}

const rand = (cents: number) => `R${(cents / 100).toFixed(2)}`;

const planLabel = (s: Subscription) =>
  s.plan === "booking" ? "Booking" : "Standard";

// --- CSV export helper -----------------------------------------------------
// Builds a CSV from headers + rows and triggers a browser download. Frontend
// only — no server round-trip, so it works straight off the already-loaded data.
function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const body = [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
  // Prepend a BOM so Excel opens Rand symbols / accents correctly.
  const blob = new Blob(["﻿" + body], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// --- Collapsible card ------------------------------------------------------
// Heading stays visible; tap it to expand/collapse. Defaults to CLOSED, same
// pattern as the Partner Dashboard cards.
function CollapsibleCard({
  title,
  children,
  contentClassName,
  defaultOpen = false,
}: {
  title: ReactNode;
  children: ReactNode;
  contentClassName?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card>
      <CardHeader className="cursor-pointer select-none" onClick={() => setOpen((o) => !o)}>
        <CardTitle className="flex items-center justify-between gap-2">
          <span>{title}</span>
          <span className="text-muted-foreground text-base font-normal">{open ? "▾" : "▸"}</span>
        </CardTitle>
      </CardHeader>
      {open && <CardContent className={contentClassName}>{children}</CardContent>}
    </Card>
  );
}

// --- New Billing Run -------------------------------------------------------
// Two views in one card:
//  • Next Monthly Run — a forecast of what the upcoming recurring run will
//    invoice (each billable subscription's standing fee + its bill date). These
//    invoices don't exist yet, so there is no Paid toggle.
//  • Outstanding — every invoice already issued, grouped by category, with a
//    Paid circle that marks the real invoice Paid/Outstanding. Totals show what
//    is still owed. Free (R0), deleted and suspended partners are excluded.
const RUN_CATEGORIES: { type: string; label: string }[] = [
  { type: "accommodation", label: "Accommodation" },
  { type: "restaurant", label: "Restaurant" },
  { type: "service", label: "Business" },
  { type: "attraction", label: "Attraction" },
  { type: "retail", label: "Retail/Shops" },
  { type: "estate_agency", label: "Real Estate" },
  { type: "estate_agent", label: "Estate Agents" },
];

const RUN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// Months each year always shows (even when empty). Newest year renders first.
const YEAR_MONTHS: Record<number, number[]> = {
  2027: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  2026: [9, 10, 11],
};

type RunRow = {
  key: string;
  category: string;
  name: string;
  ref?: string;
  date: string;
  cents: number;
  paid: boolean;
  cancelled: boolean;
  onPaid: () => void;
  onCancelled: () => void;
  onReissue?: () => void;
  reissueBusy?: boolean;
  busy: boolean;
};

function Dot({ on, busy, onClick, title }: { on: boolean; busy: boolean; onClick: () => void; title: string }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} title={title} aria-pressed={on} className="inline-flex items-center justify-center align-middle">
      <span className={`inline-block w-5 h-5 rounded-full border-2 transition-colors ${on ? "bg-green-600 border-green-600" : "border-muted-foreground/50 bg-transparent"} ${busy ? "opacity-50" : ""}`} />
    </button>
  );
}

function NextBillingRunCard({ invoices, upcoming, reloadInvoices }: { invoices: Invoice[]; upcoming: Subscription[]; reloadInvoices: () => Promise<void> }) {
  const { toast } = useToast();
  const [invStatus, setInvStatus] = useState<Record<number, string>>({});
  const [runPaid, setRunPaid] = useState<Set<string>>(new Set());
  const [runCancelled, setRunCancelled] = useState<Set<string>>(new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOpen((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });

  useEffect(() => {
    const m: Record<number, string> = {};
    for (const v of invoices) m[v.id] = v.status;
    setInvStatus(m);
  }, [invoices]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const b = getAuthenticatedBackend();
        const [p, c]: any = await Promise.all([b.billing.nextRunPaid(), b.billing.nextRunCancelled()]);
        if (!alive) return;
        const key = (r: any) => `${r.partnerType}|${r.partnerId}|${r.billDate}`;
        setRunPaid(new Set(((p?.paid || []) as any[]).map(key)));
        setRunCancelled(new Set(((c?.cancelled || []) as any[]).map(key)));
      } catch { /* non-fatal */ }
    })();
    return () => { alive = false; };
  }, []);

  const isHidden = (v: Invoice) =>
    v.status === "Void" || v.totalCents === 0 || v.partnerExists === false || v.partnerSuspended === true;

  const setInvoice = async (v: Invoice, status: string) => {
    const prev = invStatus[v.id] ?? v.status;
    setBusyKey(`inv${v.id}`);
    setInvStatus((m) => ({ ...m, [v.id]: status }));
    try {
      await getAuthenticatedBackend().accounts.setInvoiceStatus({ id: v.id, status });
    } catch (e: any) {
      setInvStatus((m) => ({ ...m, [v.id]: prev }));
      toast({ title: "Couldn't update", description: e?.message || "Please try again.", variant: "destructive" });
    } finally { setBusyKey(null); }
  };

  const reissue = async (v: Invoice) => {
    const who = v.billName || `${v.partnerType} #${v.partnerId}`;
    if (!window.confirm(`Re-issue the invoice for ${who}?\n\nThe current invoice is voided and a new one is generated at the partner's current price (recomputing the agent commission) and emailed to them. Make sure the partner's price is correct first.`)) return;
    setBusyKey(`reissue${v.id}`);
    try {
      await getAuthenticatedBackend().billing.reissueInvoice({ invoiceId: v.id });
      toast({ title: "Re-issued", description: "A corrected invoice was generated and emailed." });
      await reloadInvoices();
    } catch (e: any) {
      toast({ title: "Couldn't re-issue", description: e?.message || "Please try again.", variant: "destructive" });
    } finally { setBusyKey(null); }
  };

  const runKey = (s: Subscription) => `${s.partnerType}|${s.partnerId}|${s.nextBillDate}`;
  const setRunFlag = async (s: Subscription, which: "paid" | "cancelled", on: boolean) => {
    const k = runKey(s);
    const setLocal = which === "paid" ? setRunPaid : setRunCancelled;
    setBusyKey(`${which}${k}`);
    setLocal((p) => { const n = new Set(p); on ? n.add(k) : n.delete(k); return n; });
    try {
      if (which === "paid") await getAuthenticatedBackend().billing.setNextRunPaid({ partnerType: s.partnerType, partnerId: s.partnerId, billDate: s.nextBillDate, paid: on });
      else await getAuthenticatedBackend().billing.setNextRunCancelled({ partnerType: s.partnerType, partnerId: s.partnerId, billDate: s.nextBillDate, cancelled: on });
    } catch (e: any) {
      setLocal((p) => { const n = new Set(p); on ? n.delete(k) : n.add(k); return n; });
      toast({ title: "Couldn't update", description: e?.message || "Please try again.", variant: "destructive" });
    } finally { setBusyKey(null); }
  };

  const outRows: RunRow[] = invoices.filter((v) => !isHidden(v)).map((v) => {
    const st = invStatus[v.id] ?? v.status;
    return {
      key: `inv${v.id}`, category: v.partnerType,
      name: v.billName || `${v.partnerType} #${v.partnerId}`,
      ref: v.invoiceNumber, date: (v.issuedAt || v.periodStart || "").slice(0, 10),
      cents: v.totalCents, paid: st === "Paid", cancelled: st === "Cancelled",
      onPaid: () => setInvoice(v, st === "Paid" ? "Issued" : "Paid"),
      onCancelled: () => setInvoice(v, st === "Cancelled" ? "Issued" : "Cancelled"),
      onReissue: () => reissue(v),
      reissueBusy: busyKey === `reissue${v.id}`,
      busy: busyKey === `inv${v.id}`,
    };
  });

  const runRows: RunRow[] = upcoming.map((s) => {
    const k = runKey(s);
    const paid = runPaid.has(k), cancelled = runCancelled.has(k);
    return {
      key: `run${s.id}`, category: s.partnerType,
      name: s.partnerName || `${s.partnerType} #${s.partnerId}`,
      date: s.nextBillDate || "", cents: s.monthlyCents, paid, cancelled,
      onPaid: () => setRunFlag(s, "paid", !paid),
      onCancelled: () => setRunFlag(s, "cancelled", !cancelled),
      busy: busyKey === `paid${k}` || busyKey === `cancelled${k}`,
    };
  });

  const active = (r: RunRow) => !r.paid && !r.cancelled;
  const sum = (rs: RunRow[]) => rs.filter(active).reduce((a, r) => a + r.cents, 0);
  const outTotal = sum(outRows), runTotal = sum(runRows);

  const renderSection = (sectionId: string, rows: RunRow[], showRef: boolean, labels: { total: string; active: string }) => {
    if (rows.length === 0) return <p className="px-3 py-3 text-sm text-muted-foreground">Nothing here yet.</p>;
    const g: Record<number, Record<number, Record<string, RunRow[]>>> = {};
    for (const r of rows) {
      if (!/^\d{4}-\d{2}-\d{2}/.test(r.date)) continue;
      const y = +r.date.slice(0, 4), mo = +r.date.slice(5, 7) - 1;
      (((g[y] ||= {})[mo] ||= {})[r.category] ||= []).push(r);
    }
    const years = Array.from(new Set([...Object.keys(YEAR_MONTHS).map(Number), ...Object.keys(g).map(Number)])).sort((a, b) => b - a);
    return (
      <div className="rounded-md border border-border divide-y divide-border">
        {years.map((year) => {
          const cfg = YEAR_MONTHS[year];
          const dataMonths = Object.keys(g[year] || {}).map(Number);
          const months = (cfg ? Array.from(new Set([...cfg, ...dataMonths])) : dataMonths).sort((a, b) => a - b);
          const yearRows = Object.values(g[year] || {}).flatMap((byCat) => Object.values(byCat).flat());
          const yKey = `${sectionId}|y${year}`, yOpen = open.has(yKey);
          return (
            <div key={yKey}>
              <button type="button" onClick={() => toggle(yKey)} className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-muted/50 font-semibold">
                <span className="flex items-center gap-2"><span className="w-4 text-center text-muted-foreground">{yOpen ? "▾" : "▸"}</span>{year}</span>
                <span className="tabular-nums">{rand(sum(yearRows))}</span>
              </button>
              {yOpen && (
                <div className="pl-2 bg-muted/20">
                  {months.map((mo) => {
                    const byCat = g[year]?.[mo] || {};
                    const monthRows = Object.values(byCat).flat();
                    const mKey = `${yKey}|m${mo}`, mOpen = open.has(mKey);
                    const invoiced = monthRows.length, out = monthRows.filter(active).length;
                    return (
                      <div key={mKey} className="border-t border-border/60">
                        <button type="button" onClick={() => invoiced && toggle(mKey)} disabled={invoiced === 0} className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted/50 disabled:opacity-60 disabled:cursor-default">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="w-4 text-center text-muted-foreground">{invoiced === 0 ? "" : mOpen ? "▾" : "▸"}</span>
                            <span className="font-medium">{RUN_MONTHS[mo]}</span>
                            {invoiced > 0 && <span className="text-xs text-muted-foreground">· {invoiced} {labels.total} · {out} {labels.active}</span>}
                          </span>
                          <span className="tabular-nums font-semibold">{invoiced === 0 ? "—" : rand(sum(monthRows))}</span>
                        </button>
                        {mOpen && invoiced > 0 && (
                          <div className="pl-2">
                            {RUN_CATEGORIES.map(({ type, label }) => {
                              const cr = byCat[type] || [];
                              if (cr.length === 0) return null;
                              const cKey = `${mKey}|c${type}`, cOpen = open.has(cKey);
                              return (
                                <div key={cKey} className="border-t border-border/50">
                                  <button type="button" onClick={() => toggle(cKey)} className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-muted/40">
                                    <span className="flex items-center gap-2 min-w-0">
                                      <span className="w-4 text-center text-muted-foreground">{cOpen ? "▾" : "▸"}</span>
                                      <span className="text-sm">{label}</span>
                                      <span className="text-xs text-muted-foreground">({cr.length})</span>
                                    </span>
                                    <span className="tabular-nums text-sm">{rand(sum(cr))}</span>
                                  </button>
                                  {cOpen && (
                                    <div className="overflow-x-auto px-3 pb-2">
                                      <table className="w-full text-sm">
                                        <thead><tr className="text-left text-muted-foreground">
                                          <th className="py-1 pr-3">Partner</th>
                                          {showRef && <th className="py-1 pr-3">Invoice</th>}
                                          <th className="py-1 pr-3">{showRef ? "Date" : "Bill date"}</th>
                                          <th className="py-1 pr-3">Amount</th>
                                          <th className="py-1 pr-3 text-center">Paid</th>
                                          <th className="py-1 pr-3 text-center">Cancelled</th>
                                          {showRef && <th className="py-1 pr-3 text-center">Re-issue</th>}
                                        </tr></thead>
                                        <tbody>
                                          {cr.map((r) => (
                                            <tr key={r.key} className={`border-t border-border/50 ${r.cancelled ? "opacity-60" : ""}`}>
                                              <td className="py-1.5 pr-3">{r.name}</td>
                                              {showRef && <td className="py-1.5 pr-3 font-mono text-xs text-muted-foreground">{r.ref}</td>}
                                              <td className="py-1.5 pr-3 whitespace-nowrap">{r.date || "—"}</td>
                                              <td className="py-1.5 pr-3 tabular-nums">{rand(r.cents)}</td>
                                              <td className="py-1.5 pr-3 text-center"><Dot on={r.paid} busy={r.busy} onClick={r.onPaid} title={r.paid ? "Paid" : "Mark paid"} /></td>
                                              <td className="py-1.5 pr-3 text-center"><Dot on={r.cancelled} busy={r.busy} onClick={r.onCancelled} title={r.cancelled ? "Cancelled" : "Cancel"} /></td>
                                              {showRef && <td className="py-1.5 pr-3 text-center">{r.onReissue && !r.cancelled && !r.paid ? (<button type="button" onClick={r.onReissue} disabled={r.reissueBusy} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-50" title="Void and regenerate this invoice at the current price">{r.reissueBusy ? "…" : "Re-issue"}</button>) : null}</td>}
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <CollapsibleCard title={`New Billing Run · Outstanding ${rand(outTotal)} · Next Monthly Run ${rand(runTotal)}`} defaultOpen contentClassName="space-y-4">
      <p className="text-sm text-muted-foreground">
        Totals count only partners not ticked <strong>Paid</strong> or <strong>Cancelled</strong>. On the New Billing Run, ticking <strong>Cancelled</strong> actually skips that partner&apos;s next invoice. Free (R0), deleted and suspended partners are excluded.
      </p>
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground px-1">New monthly run · {rand(runTotal)} expected</p>
        {renderSection("run", runRows, false, { total: "partners", active: "to bill" })}
      </div>
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground px-1">Outstanding invoices · {rand(outTotal)}</p>
        {renderSection("out", outRows, true, { total: "invoiced", active: "outstanding" })}
      </div>
    </CollapsibleCard>
  );
}


// Small toolbar button that sits above a table and exports it to CSV.
function CsvButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <div className="flex justify-end mb-3">
      <Button variant="outline" size="sm" onClick={onClick} disabled={disabled}>
        Download CSV
      </Button>
    </div>
  );
}

// --- Revenue (invoiced) over time -----------------------------------------
// Totals invoice revenue per day / month / year from the already-loaded
// invoices, shown as a small bar summary — like the Analytics "Locals" view.
function RevenueSummary({ invoices }: { invoices: Invoice[] }) {
  const [gran, setGran] = useState<"day" | "month" | "year">("month");

  const buckets = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of invoices) {
      if (!v.issuedAt) continue;
      const d = new Date(v.issuedAt);
      if (isNaN(d.getTime())) continue;
      const iso = d.toISOString();
      const key = gran === "day" ? iso.slice(0, 10) : gran === "month" ? iso.slice(0, 7) : iso.slice(0, 4);
      map.set(key, (map.get(key) || 0) + v.totalCents);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [invoices, gran]);

  const total = buckets.reduce((s, [, c]) => s + c, 0);
  const max = buckets.reduce((m, [, c]) => Math.max(m, c), 0);

  const exportCsv = () => {
    downloadCsv(
      `invoice-revenue-${gran}.csv`,
      ["Period", "Invoice revenue (R)"],
      buckets.map(([k, c]) => [k, (c / 100).toFixed(2)]),
    );
  };

  const OPTS: [typeof gran, string][] = [
    ["day", "Daily"],
    ["month", "Monthly"],
    ["year", "Yearly"],
  ];

  return (
    <CollapsibleCard title={`Revenue (invoiced) · ${rand(total)}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="inline-flex rounded-md border border-border overflow-hidden">
          {OPTS.map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setGran(k)}
              className={`px-3 py-1.5 text-sm ${
                gran === k ? "bg-[#AEECE4] text-black" : "bg-background text-muted-foreground"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={exportCsv} disabled={buckets.length === 0}>
          Download CSV
        </Button>
      </div>
      {buckets.length === 0 ? (
        <p className="text-sm text-muted-foreground">No invoices yet.</p>
      ) : (
        <div className="space-y-1.5">
          {buckets.map(([k, c]) => (
            <div key={k} className="flex items-center gap-2 text-sm">
              <span className="w-24 shrink-0 font-mono text-xs text-muted-foreground">{k}</span>
              <div className="flex-1 bg-muted rounded h-5 overflow-hidden">
                <div
                  className="h-full bg-[#AEECE4]"
                  style={{ width: max > 0 ? `${Math.max(2, (c / max) * 100)}%` : "0%" }}
                />
              </div>
              <span className="w-24 shrink-0 text-right tabular-nums">{rand(c)}</span>
            </div>
          ))}
          <div className="flex items-center gap-2 pt-2 mt-2 text-sm font-semibold border-t border-border">
            <span className="w-24 shrink-0">Total</span>
            <span className="flex-1" />
            <span className="w-24 shrink-0 text-right tabular-nums">{rand(total)}</span>
          </div>
        </div>
      )}
    </CollapsibleCard>
  );
}

function InvoiceSettingsCard() {
  const [s, setS] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    (async () => {
      try {
        const backend = getAuthenticatedBackend();
        const r = await backend.billing.getInvoiceSettings();
        setS(((r as any).settings || {}) as Record<string, string>);
      } catch {
        // ignore — form starts blank
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  const set = (k: string, v: string) => setS((prev) => ({ ...prev, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      const backend = getAuthenticatedBackend();
      await backend.billing.setInvoiceSettings(s);
      toast({ title: "Invoice settings saved", description: "They'll appear on every invoice." });
    } catch (error: any) {
      toast({ title: "Error", description: error?.message || "Failed to save", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const preview = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const r = await backend.billing.invoicePreview();
      const html = ((r as any).html || "") as string;
      const w = window.open("", "_blank");
      if (w) {
        w.document.write(html);
        w.document.close();
      } else {
        toast({ title: "Popup blocked", description: "Allow popups for this site to preview the invoice.", variant: "destructive" });
      }
    } catch (error: any) {
      toast({ title: "Couldn't preview", description: error?.message || "Please try again.", variant: "destructive" });
    }
  };

  const [sendingTest, setSendingTest] = useState(false);
  const sendTest = async () => {
    setSendingTest(true);
    try {
      const backend = getAuthenticatedBackend();
      const r: any = await backend.billing.sendTestInvoice({});
      toast({ title: "Test invoice sent", description: `A sample invoice (with Access/Edit/QR codes) was sent to ${r?.to || "accounts@aroundyou.co.za"}.` });
    } catch (error: any) {
      toast({ title: "Couldn't send test invoice", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setSendingTest(false);
    }
  };

  const field = (key: string, label: string, placeholder?: string) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input value={s[key] || ""} onChange={(e) => set(key, e.target.value)} placeholder={placeholder} />
    </div>
  );

  return (
    <CollapsibleCard title="Invoice Settings" contentClassName="space-y-4">
      <p className="text-sm text-muted-foreground">These details appear on every invoice sent to your partners.</p>
      {!loaded ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <ImageUpload
            label="Logo"
            imageUrl={s.logoUrl || ""}
            onImageUploaded={(url) => set("logoUrl", url)}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {field("businessName", "Business name")}
            {field("address", "Address")}
            {field("contactEmail", "Contact email")}
            {field("contactPhone", "Contact phone")}
            {field("regNumber", "Company reg number")}
            {field("vatNumber", "VAT number (when registered)")}
          </div>
          <p className="text-xs font-medium text-muted-foreground pt-2">Banking — how partners pay you</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {field("bankName", "Bank")}
            {field("accountName", "Account name")}
            {field("accountNumber", "Account number")}
            {field("branchCode", "Branch code")}
            {field("paymentReference", "Payment reference (blank = invoice number)")}
            {field("paymentTerms", "Payment terms")}
          </div>
          <p className="text-xs font-medium text-muted-foreground pt-2">Copy me</p>
          <div className="grid grid-cols-1 gap-1">
            {field("copyEmail", "Send me a copy (BCC) at", "e.g. you@aroundyou.co.za — blank = no copy")}
            <p className="text-xs text-muted-foreground">
              Every partner invoice and welcome email is silently copied (BCC) to this address, so you always get your own copy. Leave blank to turn copies off. (Partner emails are also CC&apos;d to accounts@aroundyou.co.za.)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={save} disabled={saving} className="bg-[#AEECE4] hover:bg-[#AEECE4]/90 text-black">
              {saving ? "Saving…" : "Save invoice settings"}
            </Button>
            <Button onClick={preview} variant="outline">Preview invoice</Button>
            <Button onClick={sendTest} disabled={sendingTest} variant="outline">
              {sendingTest ? "Sending…" : "Send test invoice to accounts@"}
            </Button>
            <span className="text-xs text-muted-foreground">Preview opens in a new tab. “Send test” emails a sample invoice (with Access/Edit/QR codes) to accounts@aroundyou.co.za.</span>
          </div>
        </>
      )}
    </CollapsibleCard>
  );
}

interface ReminderRow {
  invoiceId: number;
  billName: string;
  email: string;
  totalCents: number;
  month: string;
  dueDate: string;
}

// PaymentRemindersCard: review the partners with an unpaid invoice (paid, free
// and test partners are excluded automatically), untick anyone to skip, then
// email them the reminder. Reusable every month.
function PaymentRemindersCard() {
  const backend = getAuthenticatedBackend();
  const { toast } = useToast();
  const [rows, setRows] = useState<ReminderRow[] | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const r: any = await backend.billing.reminders();
      const list: ReminderRow[] = r?.reminders || [];
      setRows(list);
      // Default: nothing pre-ticked except the single most recent invoice, so a
      // reminder is never blasted to everyone by accident — tick whoever else you want.
      const latest = list.length ? list.reduce((a, b) => (b.invoiceId > a.invoiceId ? b : a)) : null;
      setChecked(new Set(latest ? [latest.invoiceId] : []));
    } catch (error: any) {
      toast({ title: "Couldn\u2019t load reminders", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };
  const toggle = (id: number) =>
    setChecked((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  const send = async () => {
    const invoiceIds = Array.from(checked);
    if (invoiceIds.length === 0) return;
    setSending(true);
    try {
      const r: any = await backend.billing.sendReminders({ invoiceIds });
      toast({ title: "Reminders sent", description: `Sent ${r?.sent ?? 0}${r?.failed ? `, ${r.failed} failed` : ""}.` });
      setRows(null);
      setChecked(new Set());
    } catch (error: any) {
      toast({ title: "Couldn\u2019t send reminders", description: error?.message || "Please try again.", variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  return (
    <CollapsibleCard title="Payment Reminders">
      <p className="text-sm text-muted-foreground mb-3">
        Email a payment reminder to partners with an unpaid invoice. Partners who are paid, free or test are excluded automatically — untick anyone you don’t want to email. The month and due date fill in automatically, so this works every month.
      </p>
      {rows === null ? (
        <Button variant="outline" onClick={load} disabled={loading}>
          {loading ? "Loading\u2026" : "Review unpaid partners"}
        </Button>
      ) : rows.length === 0 ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">No unpaid partners right now — nothing to remind.</p>
          <Button variant="outline" onClick={() => setRows(null)}>Close</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="max-h-72 overflow-y-auto border border-border rounded-md p-2 space-y-1">
            {rows.map((v) => (
              <label key={v.invoiceId} className="flex items-center gap-3 text-sm py-1 cursor-pointer">
                <input type="checkbox" checked={checked.has(v.invoiceId)} onChange={() => toggle(v.invoiceId)} />
                <span className="font-medium flex-1 min-w-0 truncate">{v.billName || "(no name)"}</span>
                <span className="text-muted-foreground truncate">{v.email}</span>
                <span className="text-muted-foreground whitespace-nowrap">{v.month}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={send}
              disabled={sending || checked.size === 0}
              className="bg-[#AEECE4] hover:bg-[#AEECE4]/90 text-black"
            >
              {sending ? "Sending\u2026" : `Send reminder to ${checked.size} partner${checked.size === 1 ? "" : "s"}`}
            </Button>
            <Button variant="outline" onClick={() => { setRows(null); setChecked(new Set()); }}>Cancel</Button>
          </div>
        </div>
      )}
    </CollapsibleCard>
  );
}

export default function BillingTab() {
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [subSort, setSubSort] = useState<"name" | "type" | "status">("name");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [commissions, setCommissions] = useState<Commission[]>([]);
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [statements, setStatements] = useState<RepStatement[]>([]);
  const [paying, setPaying] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [commRollup, setCommRollup] = useState<CommissionRollup | null>(null);
  const [bookingLedger, setBookingLedger] = useState<BookingLedger | null>(null);
  const [emailLog, setEmailLog] = useState<any[]>([]);
  const [resendingId, setResendingId] = useState<number | null>(null);
  const [copyEmail, setCopyEmail] = useState("");
  const [copyingId, setCopyingId] = useState<number | null>(null);
  const [accStatus, setAccStatus] = useState<AccCodeStatus | null>(null);
  const [newAccCode, setNewAccCode] = useState("");
  const [savingAcc, setSavingAcc] = useState(false);
  const { toast } = useToast();

  const loadAccStatus = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const st = await backend.auth.accCodeStatus();
      setAccStatus(st as AccCodeStatus);
    } catch {
      // ignore — admin-only extra
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const backend = getAuthenticatedBackend();
        const [cr, bl] = await Promise.all([backend.accounts.commissions(), backend.accounts.bookings()]);
        setCommRollup(((cr as any).rollup || null) as CommissionRollup | null);
        setBookingLedger(((bl as any).ledger || null) as BookingLedger | null);
      } catch {
        // ignore — these are admin-only extras
      }
    })();
    loadAccStatus();
  }, []);

  const generateAccCode = () => {
    // 32 hex chars from the browser's CSPRNG — no ambiguous characters, easy to copy.
    const bytes = new Uint8Array(16);
    (window.crypto || (window as any).msCrypto).getRandomValues(bytes);
    const code = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    setNewAccCode(code);
  };

  const saveAccCode = async () => {
    const code = newAccCode.trim();
    if (code.length < 12) {
      toast({ title: "Code too short", description: "Use at least 12 characters.", variant: "destructive" });
      return;
    }
    setSavingAcc(true);
    try {
      const backend = getAuthenticatedBackend();
      await backend.auth.setAccCode({ code });
      toast({
        title: "Accountant code saved",
        description: "Copy it now — it's stored hashed and can't be shown again.",
      });
      setNewAccCode("");
      await loadAccStatus();
    } catch (error: any) {
      toast({ title: "Error", description: error?.message || "Failed to save code", variant: "destructive" });
    } finally {
      setSavingAcc(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const backend = getAuthenticatedBackend();
        const [s, i, c, st, el] = await Promise.all([
          backend.billing.listSubscriptions(),
          backend.billing.listInvoices(),
          backend.billing.listCommissions(),
          backend.billing.statement({ period }),
          backend.billing.emailLog().catch(() => ({ entries: [] })),
        ]);
        setSubs(s.subscriptions || []);
        setInvoices(i.invoices || []);
        setCommissions(c.commissions || []);
        setStatements(st.statements || []);
        setEmailLog((el as any).entries || []);
      } catch (error) {
        console.error("Failed to load billing:", error);
        toast({ title: "Error", description: "Failed to load billing data", variant: "destructive" });
      }
    })();
  }, [toast]);

  const reloadInvoices = async () => {
    try {
      const i = await getAuthenticatedBackend().billing.listInvoices();
      setInvoices(i.invoices || []);
    } catch { /* non-fatal */ }
  };

  // Normalise a stored SA contact number to wa.me E.164 digits (no +).
  const waNumber = (raw?: string) => {
    const d = (raw || "").replace(/\D/g, "");
    if (!d) return "";
    if (d.startsWith("27")) return d;
    if (d.startsWith("0")) return "27" + d.slice(1);
    if (d.length === 9) return "27" + d;
    return d;
  };

  // Open WhatsApp (app or Web) pre-addressed to the partner with a ready message
  // and a secure link to their invoice PDF. The billing user reviews and sends.
  const handleWhatsApp = (v: Invoice) => {
    const num = waNumber(v.billContactNumber);
    const url = `${API_BASE_URL}/billing/invoice/pdf?id=${v.id}&token=${v.pdfToken || ""}`;
    const msg =
      `Good day ${v.billName || "there"},\n\n` +
      `Please find your Around You invoice ${v.invoiceNumber} for ${rand(v.totalCents)} here:\n${url}\n\n` +
      `Payment is by EFT to the banking details shown on the invoice. Thank you!\n\u2014 Around You`;
    const wa = num
      ? `https://wa.me/${num}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    if (!num) {
      toast({ title: "No number on file", description: "Opening WhatsApp \u2014 choose the contact to send to." });
    }
    window.open(wa, "_blank");
  };

  const handleResend = async (invoiceId: number) => {
    setResendingId(invoiceId);
    try {
      const backend = getAuthenticatedBackend();
      await backend.billing.resendInvoice({ invoiceId });
      toast({ title: "Invoice re-sent", description: "See the Email Delivery panel above for the result." });
      const el: any = await backend.billing.emailLog().catch(() => ({ entries: [] }));
      setEmailLog(el.entries || []);
    } catch (e: any) {
      toast({ title: "Resend failed", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setResendingId(null);
    }
  };

  // Email a copy of an invoice to the address typed above the table — the
  // partner is NOT contacted (no resend, no CC to them).
  const handleCopyToMe = async (invoiceId: number) => {
    const to = copyEmail.trim();
    if (!to) {
      toast({ title: "Enter an email", description: "Type the address to send your copy to, then try again.", variant: "destructive" });
      return;
    }
    setCopyingId(invoiceId);
    try {
      const backend = getAuthenticatedBackend();
      await backend.billing.sendInvoiceCopy({ invoiceId, to });
      toast({ title: "Copy sent", description: `A copy was emailed to ${to}. The partner was not contacted.` });
      const el: any = await backend.billing.emailLog().catch(() => ({ entries: [] }));
      setEmailLog(el.entries || []);
    } catch (e: any) {
      toast({ title: "Couldn't send copy", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setCopyingId(null);
    }
  };

  const loadStatements = async (p: string) => {
    try {
      const backend = getAuthenticatedBackend();
      const r = await backend.billing.statement({ period: p });
      setStatements(r.statements || []);
    } catch (error) {
      console.error("Failed to load statements:", error);
    }
  };

  // Reload everything that derives from commission status — the Commissions
  // ledger, the month's statements, and the all-time roll-up — so a payout shows
  // consistently across all three panels.
  const reloadCommissionData = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const [c, cr] = await Promise.all([
        backend.billing.listCommissions(),
        backend.accounts.commissions(),
      ]);
      setCommissions((c as { commissions?: Commission[] }).commissions || []);
      setCommRollup(((cr as any).rollup || null) as CommissionRollup | null);
      await loadStatements(period);
    } catch (error) {
      console.error("Failed to reload commission data:", error);
    }
  };

  const handleMarkPaid = async () => {
    setPaying(true);
    try {
      const backend = getAuthenticatedBackend();
      const r = await backend.billing.markPeriodPaid({ period });
      toast({ title: "Payout recorded", description: `${r.updated} entries marked Paid for ${period}` });
      await reloadCommissionData();
    } catch (error: any) {
      toast({ title: "Error", description: error?.message || "Failed to mark paid", variant: "destructive" });
    } finally {
      setPaying(false);
    }
  };

  // Per-row payout toggle in the Commissions ledger: flip one commission between
  // Accrued and Paid. All three commission panels refresh to match.
  const [togglingCommId, setTogglingCommId] = useState<number | null>(null);
  const handleToggleCommissionPaid = async (c: Commission) => {
    const paid = c.status !== "Paid";
    setTogglingCommId(c.id);
    try {
      const backend = getAuthenticatedBackend();
      await backend.billing.setCommissionPaid({ commissionId: c.id, paid });
      toast({ title: paid ? "Marked Paid" : "Marked Accrued", description: `${c.repCode} · ${rand(c.amountCents)}` });
      await reloadCommissionData();
    } catch (error: any) {
      toast({ title: "Error", description: error?.message || "Failed to update", variant: "destructive" });
    } finally {
      setTogglingCommId(null);
    }
  };

  const handleSetStatus = async (id: number, status: string) => {
    try {
      const backend = getAuthenticatedBackend();
      await backend.billing.setSubscriptionStatus({ id, status });
      const s = await backend.billing.listSubscriptions();
      setSubs(s.subscriptions || []);
      toast({ title: "Subscription updated", description: `Set to ${status}` });
    } catch (error: any) {
      toast({ title: "Error", description: error?.message || "Failed to update subscription", variant: "destructive" });
    }
  };

  const handleEmailStatements = async () => {
    setEmailing(true);
    try {
      const backend = getAuthenticatedBackend();
      const r = await backend.billing.emailStatements({ period });
      toast({ title: "Statements emailed", description: `${r.sent} rep(s) emailed for ${period}` });
    } catch (error: any) {
      toast({ title: "Error", description: error?.message || "Failed to email statements", variant: "destructive" });
    } finally {
      setEmailing(false);
    }
  };

  // Billing view shows only billable rows — active, paid, real (non-test) rep.
  const billableSubs = subs.filter((s) => s.billable);
  const billableInvoices = invoices.filter((v) => v.billable);

  const mrrCents = billableSubs.reduce((sum, s) => sum + s.monthlyCents, 0);

  // Expected revenue on the next monthly billing run — exactly what will be
  // invoiced: active, paid, activated-for-billing partners on a real (non-test)
  // agent. Partners on a paid plan that haven't been activated for billing yet
  // (no billing date set), and free NPO/PBO/charity listings, are not invoiced,
  // so they are not counted here. Each partner is summed at its own monthly fee.
  const expectedSubs = subs.filter((s) => s.expected);
  const expectedCents = expectedSubs.reduce((sum, s) => sum + s.monthlyCents, 0);
  const expectedByType: Record<string, { cents: number; count: number }> = {};
  for (const s of expectedSubs) {
    const row = expectedByType[s.partnerType] || { cents: 0, count: 0 };
    row.cents += s.monthlyCents;
    row.count += 1;
    expectedByType[s.partnerType] = row;
  }
  const expectedTypeRows = Object.entries(expectedByType).sort((a, b) => b[1].cents - a[1].cents);

  return (
    <div className="space-y-6">
      <NextBillingRunCard invoices={invoices} upcoming={expectedSubs} reloadInvoices={reloadInvoices} />

      <RevenueSummary invoices={billableInvoices} />

      <PaymentRemindersCard />

      <CollapsibleCard title="Accountant Access Code" contentClassName="space-y-3">
        <p className="text-sm text-muted-foreground">
          This is the code your accountant types to sign in to the Accountant Portal. Set or
          rotate it here — it&apos;s stored hashed (never shown again), so copy it before you leave
          this page and hand it to your accountant privately.
        </p>
        <div className="text-sm">
          {!accStatus ? (
            <span className="text-muted-foreground">Checking status…</span>
          ) : accStatus.source === "in-app" ? (
            <span className="text-green-600">
              A code is set (in-app){accStatus.updatedAt ? ` — last changed ${accStatus.updatedAt}` : ""}
              {accStatus.updatedBy ? ` by ${accStatus.updatedBy}` : ""}.
            </span>
          ) : accStatus.source === "fly-secret" ? (
            <span className="text-amber-600">
              Using the Fly secret (ACC_ACCESS_CODE). Set a code here to manage it in-app instead.
            </span>
          ) : (
            <span className="text-red-600">No accountant code is configured yet.</span>
          )}
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <Input
            value={newAccCode}
            onChange={(e) => setNewAccCode(e.target.value)}
            placeholder="Enter or generate a code (min 12 characters)"
            className="font-mono"
          />
          <Button type="button" variant="outline" onClick={generateAccCode}>
            Generate
          </Button>
          <Button type="button" onClick={saveAccCode} disabled={savingAcc}>
            {savingAcc ? "Saving…" : "Save code"}
          </Button>
        </div>
        {newAccCode && (
          <p className="text-xs text-muted-foreground">
            Copy this code now — after you save it, it can&apos;t be displayed again (only replaced).
          </p>
        )}
      </CollapsibleCard>

      <AccountantsCard />
      <InvoiceSettingsCard />

      <CollapsibleCard title="Subscription Status">
        <p className="text-sm text-muted-foreground mb-3">
          Pause, cancel or reactivate a partner&apos;s billing subscription. Paused and cancelled partners drop out of the billing run.
        </p>
        {subs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No subscriptions yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="flex items-center gap-2 mb-3">
              <label className="text-xs text-muted-foreground">Sort by:</label>
              <select
                className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                value={subSort}
                onChange={(e) => setSubSort(e.target.value as "name" | "type" | "status")}
              >
                <option value="name">Partner (A–Z)</option>
                <option value="type">Category</option>
                <option value="status">Status</option>
              </select>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b border-border">
                  <th className="py-2 pr-3">Partner</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {[...subs]
                  .filter((s) => s.partnerExists !== false)
                  .sort((a, b) => {
                    const name = (x: Subscription) => (x.partnerName || `${x.partnerType} #${x.partnerId}`).toLowerCase();
                    if (subSort === "type") return a.partnerType.localeCompare(b.partnerType) || name(a).localeCompare(name(b));
                    if (subSort === "status") return (a.status || "").localeCompare(b.status || "") || name(a).localeCompare(name(b));
                    return name(a).localeCompare(name(b));
                  })
                  .map((s) => (
                    <tr key={s.id} className="border-b border-border/50">
                      <td className="py-2 pr-3">{s.partnerName || `${s.partnerType} #${s.partnerId}`}</td>
                      <td className="py-2 pr-3 capitalize">{s.partnerType.replace(/_/g, " ")}</td>
                      <td className="py-2 pr-3">
                        <select
                          className="h-8 rounded-md border border-border bg-background px-1 text-xs"
                          value={s.status}
                          onChange={(e) => handleSetStatus(s.id, e.target.value)}
                        >
                          <option value="Active">Active</option>
                          <option value="Paused">Paused</option>
                          <option value="Cancelled">Cancelled</option>
                        </select>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </CollapsibleCard>


      <CollapsibleCard title={`Email Delivery (${emailLog.length})`}>
        {emailLog.length === 0 ? (
          <p className="text-sm text-muted-foreground">No email attempts logged yet. Invoices, codes and statements will appear here once they're sent.</p>
        ) : (
          <div className="space-y-1.5">
            {emailLog.filter((e) => e.status !== "sent").length > 0 && (
              <p className="text-sm text-red-600">
                {emailLog.filter((e) => e.status !== "sent").length} of the last {emailLog.length} emails did not send. Check the recipient's Official Use → Email and your Resend sender domain.
              </p>
            )}
            <CsvButton
              onClick={() =>
                downloadCsv(
                  "email-delivery.csv",
                  ["When", "To", "Subject", "Status", "Detail"],
                  emailLog.map((e) => [
                    e.createdAt ? new Date(e.createdAt).toLocaleString() : "",
                    e.toAddr || "",
                    e.subject || "",
                    e.status || "",
                    e.detail || "",
                  ]),
                )
              }
            />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground border-b border-border">
                    <th className="py-2 pr-3">When</th>
                    <th className="py-2 pr-3">To</th>
                    <th className="py-2 pr-3">Subject</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {emailLog.map((e, i) => (
                    <tr key={i} className="border-b border-border/50">
                      <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">{e.createdAt ? new Date(e.createdAt).toLocaleString() : "—"}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{e.toAddr || "—"}</td>
                      <td className="py-2 pr-3 max-w-[220px] truncate">{e.subject}</td>
                      <td className="py-2 pr-3">
                        <span className={e.status === "sent" ? "text-green-600" : e.status === "skipped" ? "text-amber-600" : "text-red-600"}>
                          {e.status}
                        </span>
                      </td>
                      <td className="py-2 pr-3 max-w-[280px] truncate text-muted-foreground" title={e.detail}>{e.detail || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CollapsibleCard>

      <CollapsibleCard title={`Invoices (${billableInvoices.length})`}>
        {billableInvoices.length === 0 ? (
          <p className="text-sm text-muted-foreground">No invoices yet.</p>
        ) : (
          <>
            <CsvButton
              onClick={() =>
                downloadCsv(
                  "invoices.csv",
                  ["Invoice", "Partner", "Period start", "Period end", "Total (R)", "Agent", "Status", "Issued"],
                  billableInvoices.map((v) => [
                    v.invoiceNumber,
                    v.billName || `${v.partnerType} #${v.partnerId}`,
                    v.periodStart,
                    v.periodEnd,
                    (v.totalCents / 100).toFixed(2),
                    v.repCode || "",
                    v.status,
                    v.issuedAt,
                  ]),
                )
              }
            />
            <div className="flex flex-col sm:flex-row sm:items-end gap-2 mb-3 rounded-md border border-border bg-muted/30 p-3">
              <div className="flex-1 space-y-1">
                <Label className="text-xs">Send me a copy — email a copy of an invoice to this address (the partner is NOT contacted)</Label>
                <Input
                  type="email"
                  value={copyEmail}
                  onChange={(e) => setCopyEmail(e.target.value)}
                  placeholder="e.g. you@aroundyou.co.za"
                />
              </div>
              <p className="text-xs text-muted-foreground sm:pb-2">
                Then click <span className="font-medium">Copy to me</span> on any invoice row below.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground border-b border-border">
                    <th className="py-2 pr-3">Invoice</th>
                    <th className="py-2 pr-3">Partner</th>
                    <th className="py-2 pr-3">Period</th>
                    <th className="py-2 pr-3">Total</th>
                    <th className="py-2 pr-3">Agent</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Issued</th>
                    <th className="py-2 pr-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {billableInvoices.map((v) => (
                    <tr key={v.id} className="border-b border-border/50">
                      <td className="py-2 pr-3 font-mono">{v.invoiceNumber}</td>
                      <td className="py-2 pr-3">{v.billName || `${v.partnerType} #${v.partnerId}`}</td>
                      <td className="py-2 pr-3">{v.periodStart}</td>
                      <td className="py-2 pr-3">{rand(v.totalCents)}</td>
                      <td className="py-2 pr-3 font-mono">{v.repCode || "—"}</td>
                      <td className="py-2 pr-3">{v.status}</td>
                      <td className="py-2 pr-3">{v.issuedAt}</td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap gap-2">
                          <Button variant="outline" size="sm"
                            className="text-green-700 border-green-600/40 hover:bg-green-600/10 dark:text-green-400"
                            onClick={() => handleWhatsApp(v)}
                            title={v.billContactNumber ? `Send on WhatsApp to ${v.billContactNumber}` : "No number on file \u2014 pick a contact in WhatsApp"}>
                            WhatsApp
                          </Button>
                          <Button variant="outline" size="sm" disabled={copyingId === v.id}
                            onClick={() => handleCopyToMe(v.id)}>
                            {copyingId === v.id ? "Sending…" : "Copy to me"}
                          </Button>
                          <Button variant="outline" size="sm" disabled={resendingId === v.id}
                            onClick={() => handleResend(v.id)}>
                            {resendingId === v.id ? "Sending…" : "Resend"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CollapsibleCard>

      <CollapsibleCard
        title={`Commissions (${commissions.length}) · Accrued ${rand(
          commissions.filter((c) => c.status !== "Paid").reduce((sum, c) => sum + c.amountCents, 0),
        )}`}
      >
        {commissions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No commissions yet — they accrue automatically when an invoice is issued.
          </p>
        ) : (
          <>
            <CsvButton
              onClick={() =>
                downloadCsv(
                  "commissions.csv",
                  ["Agent", "Type", "From agent", "Partner", "Period", "Amount (R)", "Status"],
                  commissions.map((c) => [
                    c.repCode,
                    c.type === "override" ? "Override (10%)" : "Own (25%)",
                    c.sourceRepCode || "",
                    `${c.partnerType} #${c.partnerId}`,
                    c.periodStart || "",
                    (c.amountCents / 100).toFixed(2),
                    c.status,
                  ]),
                )
              }
            />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground border-b border-border">
                    <th className="py-2 pr-3">Agent</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">From rep</th>
                    <th className="py-2 pr-3">Partner</th>
                    <th className="py-2 pr-3">Period</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {commissions.map((c) => (
                    <tr key={c.id} className="border-b border-border/50">
                      <td className="py-2 pr-3 font-mono">{c.repCode}</td>
                      <td className="py-2 pr-3">{c.type === "override" ? "Override (10%)" : "Own (25%)"}</td>
                      <td className="py-2 pr-3 font-mono">{c.sourceRepCode || "—"}</td>
                      <td className="py-2 pr-3">{c.partnerType} #{c.partnerId}</td>
                      <td className="py-2 pr-3">{c.periodStart || "—"}</td>
                      <td className="py-2 pr-3">{rand(c.amountCents)}</td>
                      <td className="py-2 pr-3">
                        <button
                          type="button"
                          onClick={() => handleToggleCommissionPaid(c)}
                          disabled={togglingCommId === c.id}
                          title={c.status === "Paid" ? "Tap to mark Accrued (unpaid)" : "Tap to mark Paid"}
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border transition-colors ${
                            c.status === "Paid"
                              ? "bg-brand/15 border-brand/50 text-[#2a9d12]"
                              : "bg-muted border-border text-muted-foreground hover:border-brand/50"
                          } ${togglingCommId === c.id ? "opacity-50 cursor-wait" : "cursor-pointer"}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${c.status === "Paid" ? "bg-brand" : "bg-muted-foreground/50"}`} />
                          {togglingCommId === c.id ? "…" : c.status}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CollapsibleCard>

      <CollapsibleCard title="Monthly Statements & Payouts">
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <div>
            <label className="block text-xs text-muted-foreground mb-1">Month</label>
            <input
              type="month"
              value={period}
              onChange={(e) => {
                setPeriod(e.target.value);
                loadStatements(e.target.value);
              }}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            />
          </div>
          <Button
            size="sm"
            onClick={handleMarkPaid}
            disabled={paying}
            className="bg-[#AEECE4] hover:bg-[#AEECE4]/90 text-black"
          >
            {paying ? "Recording…" : "Mark month's Accrued as Paid"}
          </Button>
          <Button size="sm" variant="outline" onClick={handleEmailStatements} disabled={emailing}>
            {emailing ? "Emailing…" : "Email statements to reps"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={statements.length === 0}
            onClick={() =>
              downloadCsv(
                `statements-${period}.csv`,
                ["Agent", "Own 25% (R)", "Override 10% (R)", "Total (R)", "Accrued (R)", "Paid (R)"],
                statements.map((s) => [
                  s.repCode,
                  (s.ownCents / 100).toFixed(2),
                  (s.overrideCents / 100).toFixed(2),
                  (s.totalCents / 100).toFixed(2),
                  (s.accruedCents / 100).toFixed(2),
                  (s.paidCents / 100).toFixed(2),
                ]),
              )
            }
          >
            Download CSV
          </Button>
        </div>
        {statements.length === 0 ? (
          <p className="text-sm text-muted-foreground">No commissions for {period}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b border-border">
                  <th className="py-2 pr-3">Agent</th>
                  <th className="py-2 pr-3">Own 25%</th>
                  <th className="py-2 pr-3">Override 10%</th>
                  <th className="py-2 pr-3">Total</th>
                  <th className="py-2 pr-3">Accrued</th>
                  <th className="py-2 pr-3">Paid</th>
                </tr>
              </thead>
              <tbody>
                {statements.map((s) => (
                  <tr key={s.repCode} className="border-b border-border/50">
                    <td className="py-2 pr-3 font-mono">{s.repCode}{s.payToRepCode ? <span className="block text-[10px] font-sans text-muted-foreground">→ pays to {s.payToName || s.payToRepCode} ({s.payToRepCode})</span> : null}</td>
                    <td className="py-2 pr-3">{rand(s.ownCents)}</td>
                    <td className="py-2 pr-3">{rand(s.overrideCents)}</td>
                    <td className="py-2 pr-3 font-semibold">{rand(s.totalCents)}</td>
                    <td className="py-2 pr-3">{rand(s.accruedCents)}</td>
                    <td className="py-2 pr-3">{rand(s.paidCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CollapsibleCard>

      <CollapsibleCard title="Agent Commissions (roll-up)" contentClassName="space-y-3">
        {!commRollup ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Total commission</p>
                <p className="text-lg font-semibold">{rand(commRollup.totalCents)}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Paid out</p>
                <p className="text-lg font-semibold">{rand(commRollup.totalPaidCents)}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Accrued (owed)</p>
                <p className="text-lg font-semibold">{rand(commRollup.totalAccruedCents)}</p>
              </div>
            </div>
            {commRollup.byRep.length === 0 ? (
              <p className="text-sm text-muted-foreground">No rep commissions yet.</p>
            ) : (
              <>
                <CsvButton
                  onClick={() =>
                    downloadCsv(
                      "rep-commissions-rollup.csv",
                      ["Agent", "Own 25% (R)", "Override 10% (R)", "Total (R)", "Paid (R)", "Accrued (R)"],
                      commRollup.byRep.map((r) => [
                        r.repCode,
                        (r.ownCents / 100).toFixed(2),
                        (r.overrideCents / 100).toFixed(2),
                        (r.totalCents / 100).toFixed(2),
                        (r.paidCents / 100).toFixed(2),
                        (r.accruedCents / 100).toFixed(2),
                      ]),
                    )
                  }
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-muted-foreground border-b border-border">
                        <th className="py-2 pr-3">Agent</th>
                        <th className="py-2 pr-3">Own (25%)</th>
                        <th className="py-2 pr-3">Override (10%)</th>
                        <th className="py-2 pr-3">Total</th>
                        <th className="py-2 pr-3">Paid</th>
                        <th className="py-2 pr-3">Accrued</th>
                      </tr>
                    </thead>
                    <tbody>
                      {commRollup.byRep.map((r) => (
                        <tr key={r.repCode} className="border-b border-border/50">
                          <td className="py-2 pr-3 font-mono">{r.repCode}{r.payToRepCode ? <span className="block text-[10px] font-sans text-muted-foreground">→ pays to {r.payToName || r.payToRepCode} ({r.payToRepCode})</span> : null}</td>
                          <td className="py-2 pr-3">{rand(r.ownCents)}</td>
                          <td className="py-2 pr-3">{rand(r.overrideCents)}</td>
                          <td className="py-2 pr-3 font-medium">{rand(r.totalCents)}</td>
                          <td className="py-2 pr-3">{rand(r.paidCents)}</td>
                          <td className="py-2 pr-3">{rand(r.accruedCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </CollapsibleCard>

      {BOOKINGS_ENABLED && (
      <CollapsibleCard title="Bookings Ledger" contentClassName="space-y-3">
        {!bookingLedger ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Bookings</p>
                <p className="text-lg font-semibold">{bookingLedger.count}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Total value</p>
                <p className="text-lg font-semibold">{rand(bookingLedger.totalValueCents)}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Total commission</p>
                <p className="text-lg font-semibold">{rand(bookingLedger.totalCommissionCents)}</p>
              </div>
            </div>
            {bookingLedger.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No bookings yet.</p>
            ) : (
              <>
                <CsvButton
                  onClick={() =>
                    downloadCsv(
                      "bookings-ledger.csv",
                      ["Partner", "Kind", "Items", "Customer", "Date", "Value (R)", "Commission (R)", "Status"],
                      bookingLedger.rows.map((b) => [
                        b.entityName,
                        b.kind || b.entityType,
                        b.items || "",
                        b.customerName,
                        b.bookingDate,
                        (b.totalCents / 100).toFixed(2),
                        (b.commissionCents / 100).toFixed(2),
                        b.status,
                      ]),
                    )
                  }
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-muted-foreground border-b border-border">
                        <th className="py-2 pr-3">Partner</th>
                        <th className="py-2 pr-3">Kind</th>
                        <th className="py-2 pr-3">Items</th>
                        <th className="py-2 pr-3">Customer</th>
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Value</th>
                        <th className="py-2 pr-3">Commission</th>
                        <th className="py-2 pr-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bookingLedger.rows.map((b) => (
                        <tr key={b.id} className="border-b border-border/50">
                          <td className="py-2 pr-3">{b.entityName}</td>
                          <td className="py-2 pr-3">
                            <span className={b.kind === "Pre-Order" ? "text-purple-600 font-medium" : ""}>
                              {b.kind || b.entityType}
                            </span>
                          </td>
                          <td className="py-2 pr-3 max-w-[220px] truncate" title={b.items}>{b.items || "—"}</td>
                          <td className="py-2 pr-3">{b.customerName}</td>
                          <td className="py-2 pr-3">{b.bookingDate}</td>
                          <td className="py-2 pr-3">{rand(b.totalCents)}</td>
                          <td className="py-2 pr-3">{rand(b.commissionCents)}</td>
                          <td className="py-2 pr-3">{b.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </CollapsibleCard>
      )}
    </div>
  );
}
