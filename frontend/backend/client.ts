"use client";

// Hand-written replacement for the Encore-generated `~backend/client`.
//
// Same call surface the components already use (backend.accommodation.list(),
// backend.restaurant.listByMunicipality({ area }), backend.auth.accessCodeLogin(...),
// etc.), but implemented as plain fetch calls to the pure-Go backend.
//
// Auth model (see project README):
//   - Authorization: Bearer <go-token>   -> the token the Go API validates,
//     issued by the access-code / secondary / local-guest login step and stored
//     in localStorage("token"). This is the authorization/routing layer.
//   - X-Supabase-Token: <supabase-jwt>   -> the identity layer, forwarded so the
//     Go backend can additionally verify the Supabase session once it's wired to.
//
// To make the Supabase JWT the primary bearer instead, swap the two headers
// below (and update the Go middleware to validate Supabase tokens).

import { getBackendToken, getSupabaseAccessToken } from "@/lib/session";

const BASE_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL?.replace(/\/+$/, "") ||
  "http://localhost:4000";

// Absolute base URL of the Go backend, for building direct browser links
// (e.g. the public, token-signed invoice PDF opened from WhatsApp).
export const API_BASE_URL = BASE_URL;

type Query = Record<string, string | number | boolean | undefined | null>;

interface RequestOpts {
  query?: Query;
  body?: unknown;
}

export class APIError extends Error {
  code?: string;
  status: number;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "APIError";
    this.status = status;
    this.code = code;
  }
}

async function request<T = any>(
  method: string,
  path: string,
  opts: RequestOpts = {}
): Promise<T> {
  const url = new URL(BASE_URL + path);
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };

  const goToken = getBackendToken();
  if (goToken) headers["Authorization"] = `Bearer ${goToken}`;

  try {
    const supaToken = await getSupabaseAccessToken();
    if (supaToken) headers["X-Supabase-Token"] = supaToken;
  } catch {
    /* identity token is best-effort */
  }

  const res = await fetch(url.toString(), {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  });

  const text = await res.text();
  const data = text ? safeJson(text) : null;

  if (!res.ok) {
    const message =
      (data && (data.message || data.error)) || res.statusText || "Request failed";
    throw new APIError(message, res.status, data?.code);
  }
  return data as T;
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

// Build the standard CRUD + partner-code + import/export surface shared by
// restaurant / service / attraction. `singular` is the route base and
// `deleteKey`/`exportKey`/`importKey` match the Go handler method names the
// components call.
function partnerEntity(
  singular: "restaurant" | "service" | "attraction" | "retail" | "nonprofit" | "marketsevents",
  keys: { del: string; export: string; import: string; getIdParam?: string }
) {
  const base = `/${singular}`;
  // Restaurant's backend Get uses a plain numeric "id". Service and
  // Attraction instead use a string serviceId/attractionId (see
  // app/service/types.go, app/attraction/types.go) — this was previously
  // hardcoded to "id" for all three, which silently sent nothing useful for
  // Service/Attraction and broke Restaurant's own form too (it was calling
  // with a mismatched property name on top of that — see RestaurantForm.tsx).
  const idParam = keys.getIdParam ?? "id";
  const api: Record<string, (arg?: any) => Promise<any>> = {
    list: (req?: any) =>
      request("GET", base, { query: { sortBy: req?.sortBy, sortOrder: req?.sortOrder } }),
    listByMunicipality: (req: any) =>
      request("GET", `${base}/by-municipality`, { query: { area: req?.area } }),
    listNearby: (req: any) =>
      request("GET", `${base}/nearby`, {
        query: {
          latitude: req?.latitude,
          longitude: req?.longitude,
          radiusKm: req?.radiusKm,
          postalCode: req?.postalCode,
          nonProfit: req?.nonProfit,
        },
      }),
    get: (req: any) => request("GET", `${base}/get`, { query: { [idParam]: req?.[idParam] } }),
    create: (req: any) => request("POST", base, { body: req }),
    update: (req: any) => request("PUT", base, { body: req }),
    getPartnerCode: (req: any) =>
      request("GET", `${base}/partner-code`, { query: { id: req?.id } }),
    regeneratePartnerCode: (req: any) =>
      request("POST", `${base}/partner-code/regenerate`, { body: req }),
    togglePartnerCode: (req: any) =>
      request("POST", `${base}/partner-code/toggle`, { body: req }),
    template: () => request("GET", `${base}/template`),
  };
  // delete/export/import are named per entity (deleteRestaurant, exportServices…)
  api[keys.del] = (req: any) => request("DELETE", base, { body: req });
  api[keys.export] = () => request("GET", `${base}/export`);
  api[keys.import] = (req: any) => request("POST", `${base}/import`, { body: req });
  api.export = api[keys.export];
  api.import = api[keys.import];
  api.deleteEntity = api[keys.del];
  return api;
}

export const backend = {
  auth: {
    accessCodeLogin: (req: { accessCode: string; asPartner?: boolean }) =>
      request("POST", "/auth/access-code-login", { body: req }),
    secondaryLogin: (req: any) =>
      request("POST", "/auth/secondary-login", { body: req }),
    localGuestLogin: (req: any) =>
      request("POST", "/auth/local-guest-login", { body: req }),
    // SuperAdmin (email + password) and Rep (full name + rep code) sign-in.
    login: (req: any) => request("POST", "/auth/login", { body: req }),
    repLogin: (req: { fullName: string; repCode: string; accessCode?: string }) =>
      request("POST", "/auth/rep-login", { body: req }),
    repApplication: (req: any) => request("POST", "/auth/rep-application", { body: req }),
    repCodeInfo: (req: { code: string }) => request("GET", "/auth/rep-code-info", { query: { code: req?.code } }),
    repIdDocument: (req: { repCode: string }) => request("GET", "/auth/rep/id-document", { query: { repCode: req?.repCode } }),
    setRepIdDocument: (req: { repCode: string; idDocument: string }) => request("POST", "/auth/rep/id-document", { body: req }),
    accLogin: (req: { accessCode: string }) =>
      request("POST", "/auth/acc-login", { body: req }),
    createRep: (req: { fullName: string; email?: string }) =>
      request("POST", "/auth/create-rep", { body: req }),
    listReps: () => request("GET", "/auth/reps"),
    updateRep: (req: {
      repCode: string;
      uplineRepCode: string;
      isTeamLeader: boolean;
      region: string;
      province: string;
      status: string;
      email: string;
      idNumber?: string;
      phone?: string;
      residentialAddress?: string;
      postalCode?: string;
      bankAccountName?: string;
      bankName?: string;
      bankAccountNumber?: string;
      bankBranchCode?: string;
      bankAccountType?: string;
    }) => request("POST", "/auth/rep/update", { body: req }),
    setRepCode: (req: { repCode: string; newRepCode: string }) =>
      request("POST", "/auth/rep/set-code", { body: req }),
    deleteRep: (req: { repCode: string }) =>
      request("POST", "/auth/rep/delete", { body: req }),
    resendRepWelcome: (req: { repCode: string }) =>
      request("POST", "/auth/rep/resend-welcome", { body: req }),
    // Accountant access code (SuperAdmin only). setAccCode stores a bcrypt hash
    // server-side; accCodeStatus never returns the code itself.
    setAccCode: (req: { code: string }) =>
      request("POST", "/auth/acc-code/set", { body: req }),
    accCodeStatus: () => request("GET", "/auth/acc-code/status"),
    // Per-accountant accounts (SuperAdmin only) — mirror the rep flow.
    createAccountant: (req: { fullName: string; email?: string }) =>
      request("POST", "/auth/create-accountant", { body: req }),
    listAccountants: () => request("GET", "/auth/accountants"),
    updateAccountant: (req: {
      id: number;
      fullName: string;
      email: string;
      status: string;
    }) => request("POST", "/auth/accountant/update", { body: req }),
  },
  billing: {
    listSubscriptions: () => request("GET", "/billing/subscriptions"),
    listInvoices: () => request("GET", "/billing/invoices"),
    listCommissions: () => request("GET", "/billing/commissions"),
    statement: (req: { period?: string }) =>
      request("GET", "/billing/statement", { query: req }),
    markPeriodPaid: (req: { period: string; repCode?: string }) =>
      request("POST", "/billing/statement/mark-paid", { body: req }),
    setCommissionPaid: (req: { commissionId: number; paid: boolean }) =>
      request("POST", "/billing/commission/set-paid", { body: req }),
    emailStatements: (req: { period?: string }) =>
      request("POST", "/billing/statement/email", { body: req }),
    setSubscriptionStatus: (req: { id: number; status: string }) =>
      request("POST", "/billing/subscription/status", { body: req }),
    getInvoiceSettings: () => request("GET", "/billing/invoice-settings"),
    setInvoiceSettings: (req: any) => request("POST", "/billing/invoice-settings", { body: req }),
    invoicePreview: () => request("GET", "/billing/invoice-preview"),
    emailLog: () => request("GET", "/billing/email-log"),
    resendInvoice: (req: { invoiceId: number }) => request("POST", "/billing/invoice/resend", { body: req }),
    reissueInvoice: (req: { invoiceId: number }) => request("POST", "/billing/invoice/reissue", { body: req }),
    sendInvoiceCopy: (req: { invoiceId: number; to: string }) => request("POST", "/billing/invoice/copy", { body: req }),
    resendWelcome: (req: { partnerType: string; partnerId: number }) => request("POST", "/partner/resend-welcome", { body: req }),
    sendTestInvoice: (req?: { to?: string }) => request("POST", "/billing/invoice/test-send", { body: req || {} }),
    reminders: () => request("GET", "/billing/reminders"),
    sendReminders: (req: { invoiceIds: number[] }) => request("POST", "/billing/reminders/send", { body: req }),
    nextRunPaid: () => request("GET", "/billing/next-run-paid"),
    setNextRunPaid: (req: { partnerType: string; partnerId: number; billDate: string; paid: boolean }) =>
      request("POST", "/billing/next-run/set-paid", { body: req }),
    nextRunCancelled: () => request("GET", "/billing/next-run-cancelled"),
    setNextRunCancelled: (req: { partnerType: string; partnerId: number; billDate: string; cancelled: boolean }) =>
      request("POST", "/billing/next-run/set-cancelled", { body: req }),
  },

  loyalty: {
    getProgram: (req: { partnerType: string; partnerId: number; specialId?: string }) =>
      request("POST", "/loyalty/program/get", { body: req }),
    setProgram: (req: {
      partnerType: string;
      partnerId: number;
      enabled: boolean;
      threshold: number;
      rewardText: string;
    }) => request("POST", "/loyalty/program/set", { body: req }),
    setBrandColor: (req: { partnerType: string; partnerId: number; brandColor: string }) =>
      request("POST", "/loyalty/brand-color/set", { body: req }),
    lookup: (req: { partnerType: string; partnerId: number; phone: string; specialId?: string }) =>
      request("POST", "/loyalty/lookup", { body: req }),
    stamp: (req: { partnerType: string; partnerId: number; phone: string; count?: number; specialId?: string }) =>
      request("POST", "/loyalty/stamp", { body: req }),
    redeem: (req: { partnerType: string; partnerId: number; phone: string; specialId?: string }) =>
      request("POST", "/loyalty/redeem", { body: req }),
    myCards: (req: { phone: string }) =>
      request("POST", "/loyalty/my-cards", { body: req }),
  },

  analytics: {
    repActivity: () => request("GET", "/analytics/rep-activity"),
    reps: () => request("GET", "/analytics/reps"),
    business: () => request("GET", "/analytics/business"),
    loyalty: () => request("GET", "/analytics/loyalty"),
    events: () => request("GET", "/analytics/events"),
    categoryClicks: () => request("GET", "/analytics/category-clicks"),
    alerts: () => request("GET", "/analytics/alerts"),
    listingViews: (req: { entityType: string; entityId: number }) =>
      request("GET", "/analytics/listing-views", { query: req }),
    // "Locals" dropdown: every local guest who has signed in, with their
    // total login count.
    locals: () => request("GET", "/analytics/locals"),
    // Sign-in totals for the Daily/Weekly/Monthly/Yearly selector next to the
    // Locals dropdown. Omit userId (or pass 0) for totals across all locals.
    localLoginTotals: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; userId?: number }) =>
      request("GET", "/analytics/locals/logins", { query: req }),
    // The individual sign-ins (emails) inside one clicked bucket of the Locals
    // chart. periodKey is the bucket label the user clicked.
    localSignins: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; periodKey: string; userId?: number }) =>
      request("GET", "/analytics/locals/signins", { query: req }),
    // "Holiday Guests" — the dropdown of accommodations that have had a guest
    // sign in, mirroring the Locals analytics but keyed by accommodation.
    holidayGuests: () => request("GET", "/analytics/holiday-guests"),
    holidayGuestLoginTotals: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; accommodationId?: number }) =>
      request("GET", "/analytics/holiday-guests/logins", { query: req }),
    holidayGuestSignins: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; periodKey: string; accommodationId?: number }) =>
      request("GET", "/analytics/holiday-guests/signins", { query: req }),
    // "Partners" — the dropdown of partners that have signed into the Partner
    // Portal, mirroring the Locals analytics but keyed by partner entity
    // (entityType + entityId). Omit entityId for totals across all partners.
    partners: () => request("GET", "/analytics/partners"),
    partnerLoginTotals: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; entityType?: string; entityId?: number }) =>
      request("GET", "/analytics/partners/logins", { query: req }),
    partnerSignins: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; periodKey: string; entityType?: string; entityId?: number }) =>
      request("GET", "/analytics/partners/signins", { query: req }),
    // "SuperAdmins" — the dropdown of SuperAdmins who have signed in, mirroring
    // the Locals analytics but keyed by the SuperAdmin user.
    superadmins: () => request("GET", "/analytics/superadmins"),
    superAdminLoginTotals: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; userId?: number }) =>
      request("GET", "/analytics/superadmins/logins", { query: req }),
    superAdminSignins: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; periodKey: string; userId?: number }) =>
      request("GET", "/analytics/superadmins/signins", { query: req }),
    // "Overall sign ins" — combined across Accommodation Guests + Locals +
    // Partners. actorType ("guest" | "local" | "partner") narrows to one.
    overallSummary: () => request("GET", "/analytics/overall"),
    overallLoginTotals: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; actorType?: string }) =>
      request("GET", "/analytics/overall/logins", { query: req }),
    overallSignins: (req: { period: "daily" | "weekly" | "monthly" | "yearly"; periodKey: string; actorType?: string }) =>
      request("GET", "/analytics/overall/signins", { query: req }),
  },
  push: {
    // Public: the VAPID key the browser needs to subscribe this device.
    vapidPublicKey: () => request("GET", "/push/vapid-public"),
    // Store this device's anonymous push token (signed-in users only).
    subscribe: (req: { endpoint: string; p256dh: string; auth: string }) =>
      request("POST", "/push/subscribe", { body: req }),
    // SuperAdmin: push a notification to all Locals (default), everyone
    // ("all"), or one user (userId > 0, e.g. a draw winner).
    send: (req: { title: string; body?: string; url?: string; audience?: string; userId?: number; expiresAt?: string; remindAt?: string; images?: string[] }) =>
      request("POST", "/push/send", { body: req }),
    // SuperAdmin: delete a broadcast alert (removes it from every inbox and the report).
    deleteNotification: (req: { id: number }) =>
      request("POST", "/admin/notifications/delete", { body: req }),
  },

  notifications: {
    // Public: recent broadcast notifications for the in-app inbox (newest first).
    // Pass the viewer's postal code so ward-scoped councillor alerts only reach
    // residents/partners in that ward (broadcasts with no postal codes always show).
    recent: (req?: { postalCode?: string }) =>
      request("GET", "/notifications/recent", { query: { postalCode: req?.postalCode } }),
    // Auth: records a sign-in for the current user when they open a notification.
    opened: () => request("POST", "/notifications/opened", {}),
    seen: (req: { ids: number[] }) => request("POST", "/notifications/seen", { body: req }),
  },
  councillor: {
    // Public: a ward councillor registers (goes to the SuperAdmin pending queue).
    register: (req: { fullName: string; idNumber?: string; staffNumber?: string; ward?: string; postalCodes: string[] }) =>
      request("POST", "/councillor/register", { body: req }),
    // Public (access-code): confirm a code and fetch the councillor's assigned wards.
    me: (req: { accessCode: string }) =>
      request("POST", "/councillor/me", { body: req }),
    // Public (access-code): post an alert to every resident/partner in the ward's postal codes.
    alert: (req: { accessCode: string; title: string; body?: string; endsAt?: string; images?: string[] }) =>
      request("POST", "/councillor/alert", { body: req }),
  },
  publicView: {
    // Resolve a scanned profile code to its partner (no sign-in needed).
    resolve: (req: { code: string }) => request("GET", "/public/resolve", { query: req }),
    restaurant: (req: { id: number }) => request("GET", "/public/restaurant", { query: req }),
    service: (req: { id: number }) => request("GET", "/public/service", { query: { serviceId: req.id } }),
    attraction: (req: { id: number }) => request("GET", "/public/attraction", { query: { attractionId: req.id } }),
    retail: (req: { id: number }) => request("GET", "/public/retail", { query: { serviceId: req.id } }),
    nonprofit: (req: { id: number }) => request("GET", "/public/nonprofit", { query: { serviceId: req.id } }),
    accommodation: (req: { id: number }) => request("GET", "/public/accommodation", { query: req }),
  },
  events: {
    record: (req: {
      eventType: string;
      actorType?: string;
      code?: string;
      entityType?: string;
      entityId?: number;
      area?: string;
      province?: string;
      searchTerm?: string;
    }) => request("POST", "/events", { body: req }),
  },
  redemption: {
    start: (req: { entityType: string; entityId: number }) =>
      request("POST", "/redemption/start", { body: req }),
    redeem: (req: { token: string }) =>
      request("POST", "/redemption/redeem", { body: req }),
  },
  moderation: {
    // SuperAdmin content-moderation review queue.
    flags: () => request("GET", "/moderation/flags"),
    setFlagStatus: (req: { id: number; status: string }) =>
      request("POST", "/moderation/flag-status", { body: req }),
  },
  admin: {
    // SuperAdmin bulk profile operations + archive (recycle bin).
    bulkSetActive: (req: { entityType: string; ids: number[]; active: boolean }) =>
      request("POST", "/admin/bulk-set-active", { body: req }),
    acceptPartners: (req: { entityType: string; ids: number[] }) =>
      request("POST", "/admin/accept-partners", { body: req }),
    invoicedIds: (req: { entityType: string }) =>
      request("GET", "/admin/invoiced-ids", { query: req }),
    setMonthlyPrice: (req: { entityType: string; entityId: number; rands: number }) =>
      request("POST", "/admin/set-monthly-price", { body: req }),
    getMonthlyPrice: (req: { entityType: string; entityId: number }) =>
      request("GET", "/admin/monthly-price", { query: req }),
    setPromoHalf: (req: { entityType: string; entityId: number; mode: string }) =>
      request("POST", "/admin/promo-half", { body: req }),
    setSuspended: (req: { entityType: string; ids: number[]; suspended: boolean }) =>
      request("POST", "/admin/set-suspended", { body: req }),
    suspendedIds: (req: { entityType: string }) =>
      request("GET", "/admin/suspended-ids", { query: req }),
    bulkDelete: (req: { entityType: string; ids: number[] }) =>
      request("POST", "/admin/bulk-delete", { body: req }),
    archived: () => request("GET", "/admin/archived"),
    reinstate: (req: { archiveId: number }) =>
      request("POST", "/admin/reinstate", { body: req }),
    purge: (req: { archiveId: number }) =>
      request("POST", "/admin/purge", { body: req }),
    // Ward councillors: SuperAdmin review / approval queue.
    listCouncillors: () => request("GET", "/admin/councillors"),
    approveCouncillor: (req: { id: number }) =>
      request("POST", "/admin/councillors/approve", { body: req }),
    setCouncillorStatus: (req: { id: number; status: string }) =>
      request("POST", "/admin/councillors/status", { body: req }),
    deleteCouncillor: (req: { id: number }) =>
      request("POST", "/admin/councillors/delete", { body: req }),
  },
  charity: {
    set: (req: { partnerType: string; partnerId: number; name: string; address: string; contact: string }) =>
      request("POST", "/charity/set", { body: req }),
    get: (req: { partnerType: string; partnerId: number }) =>
      request("GET", "/charity/get", { query: req }),
    byProvince: (req?: { month?: string }) => request("GET", "/charity/by-province", { query: req || {} }),
  },
  estate: {
    // Real Estate & Rentals (isolated category). Writes are SuperAdmin/Admin/Rep.
    createAgency: (req: any) => request("POST", "/estate/agency", { body: req }),
    updateAgency: (req: any) => request("PUT", "/estate/agency", { body: req }),
    listAgencies: () => request("GET", "/estate/agencies"),
    getAgency: (req: { id: number }) => request("GET", "/estate/agency/get", { query: req }),
    setAgencyActive: (req: { id: number; active: boolean }) =>
      request("POST", "/estate/agency/active", { body: req }),
    deleteAgency: (req: { id: number }) => request("DELETE", "/estate/agency", { body: req }),
    createAgent: (req: any) => request("POST", "/estate/agent", { body: req }),
    updateAgent: (req: any) => request("PUT", "/estate/agent", { body: req }),
    listAgents: (req: { agencyId: number }) => request("GET", "/estate/agents", { query: req }),
    listAllAgents: () => request("GET", "/estate/agents/all"),
    // Owner self-service (Partner portal: Access-Code sign-in + Edit-Code writes)
    ownerProfile: () => request("GET", "/estate/owner/profile"),
    ownerUpdateAgency: (req: any) => request("PUT", "/estate/owner/agency", { body: req }),
    ownerUpdateAgent: (req: any) => request("PUT", "/estate/owner/agent", { body: req }),
    ownerListProperties: () => request("GET", "/estate/owner/properties"),
    ownerCreateProperty: (req: any) => request("POST", "/estate/owner/property", { body: req }),
    ownerUpdateProperty: (req: any) => request("PUT", "/estate/owner/property", { body: req }),
    ownerDeleteProperty: (req: { id: number; editCode: string }) => request("DELETE", "/estate/owner/property", { body: req }),
    setAgentActive: (req: { id: number; active: boolean }) =>
      request("POST", "/estate/agent/active", { body: req }),
    deleteAgent: (req: { id: number }) => request("DELETE", "/estate/agent", { body: req }),
    createProperty: (req: any) => request("POST", "/estate/property", { body: req }),
    updateProperty: (req: any) => request("PUT", "/estate/property", { body: req }),
    listProperties: (req: { agencyId?: number; agentId?: number }) => request("GET", "/estate/properties", { query: req }),
    setPropertyActive: (req: { id: number; active: boolean }) =>
      request("POST", "/estate/property/active", { body: req }),
    deleteProperty: (req: { id: number }) => request("DELETE", "/estate/property", { body: req }),
    // CSV import/export
    agencyTemplate: () => request("GET", "/estate/agency/template"),
    exportAgencies: () => request("GET", "/estate/agency/export"),
    importAgencies: (req: { rows: any[] }) => request("POST", "/estate/agency/import", { body: req }),
    agentTemplate: () => request("GET", "/estate/agent/template"),
    exportAgents: () => request("GET", "/estate/agent/export"),
    importAgents: (req: { rows: any[] }) => request("POST", "/estate/agent/import", { body: req }),
    propertyTemplate: () => request("GET", "/estate/property/template"),
    exportProperties: () => request("GET", "/estate/property/export"),
    importProperties: (req: { rows: any[] }) => request("POST", "/estate/property/import", { body: req }),
    publicAgencies: () => request("GET", "/estate/public/agencies"),
    publicAgents: () => request("GET", "/estate/public/agents"),
    publicProperties: () => request("GET", "/estate/public/properties"),
    publicAgency: (req: { code: string }) => request("GET", "/estate/public/agency", { query: req }),
    publicAgent: (req: { code: string }) => request("GET", "/estate/public/agent", { query: req }),
    publicProperty: (req: { id: number }) => request("GET", "/estate/public/property", { query: req }),
  },
  partnerApp: {
    // Public self-service partner application (no auth needed to submit).
    submit: (req: any) => request("POST", "/partner-application", { body: req }),
    list: (req: { category?: string; status?: string }) =>
      request("GET", "/partner-applications", { query: req }),
    setStatus: (req: { id: number; status: string }) =>
      request("POST", "/partner-application/status", { body: req }),
  },
  accounts: {
    invoices: () => request("GET", "/accounts/invoices"),
    summary: () => request("GET", "/accounts/summary"),
    setInvoiceStatus: (req: { id: number; status: string }) =>
      request("POST", "/accounts/invoice-status", { body: req }),
    commissions: () => request("GET", "/accounts/commissions"),
    bookings: () => request("GET", "/accounts/bookings"),
  },

  accommodation: {
    list: (req?: any) =>
      request("GET", "/accommodation", {
        query: { sortBy: req?.sortBy, sortOrder: req?.sortOrder },
      }),
    get: (req: any) => request("GET", "/accommodation/get", { query: { id: req?.id } }),
    create: (req: any) => request("POST", "/accommodation", { body: req }),
    update: (req: any) => request("PUT", "/accommodation", { body: req }),
    regenerateAccessCode: (req: any) =>
      request("POST", "/accommodation/access-code/regenerate", { body: req }),
    deleteAccommodation: (req: any) =>
      request("DELETE", "/accommodation", { body: req }),
    nearbyForLocals: (req: { latitude: number; longitude: number; radiusKm?: number; postalCode?: string }) =>
      request("GET", "/accommodation/nearby-locals", {
        query: {
          latitude: req.latitude,
          longitude: req.longitude,
          radiusKm: req.radiusKm,
          postalCode: req.postalCode,
        },
      }),
    template: () => request("GET", "/accommodation/template"),
    exportAccommodations: () => request("GET", "/accommodation/export"),
    importAccommodations: (req: any) =>
      request("POST", "/accommodation/import", { body: req }),
  },

  restaurant: partnerEntity("restaurant", {
    del: "deleteRestaurant",
    export: "exportRestaurants",
    import: "importRestaurants",
    getIdParam: "id",
  }),
  service: partnerEntity("service", {
    del: "deleteService",
    export: "exportServices",
    import: "importServices",
    getIdParam: "serviceId",
  }),
  retail: partnerEntity("retail", {
    del: "deleteRetail",
    export: "exportRetail",
    import: "importRetail",
    getIdParam: "serviceId",
  }),
  nonprofit: partnerEntity("nonprofit", {
    del: "deleteNonprofit",
    export: "exportNonprofit",
    import: "importNonprofit",
    getIdParam: "serviceId",
  }),
  marketsevents: partnerEntity("marketsevents", {
    del: "deleteMarketsevents",
    export: "exportMarketsevents",
    import: "importMarketsevents",
    getIdParam: "serviceId",
  }),
  attraction: partnerEntity("attraction", {
    del: "deleteAttraction",
    export: "exportAttractions",
    import: "importAttractions",
    getIdParam: "attractionId",
  }),

  storage: {
    upload: (req: any) => request("POST", "/storage/upload", { body: req }),
    getLogo: () => request("GET", "/storage/logo"),
    setLogo: (req: any) => request("POST", "/storage/logo", { body: req }),
    getProfileSettings: () => request("GET", "/storage/profile-settings"),
    setProfileSettings: (req: any) =>
      request("PUT", "/storage/profile-settings", { body: req }),
  },

  stats: {
    get: () => request("GET", "/stats"),
  },

  rating: {
    // One vote per guest per partner, enforced server-side — see
    // app/rating/rating.go. entityType is "restaurant" | "service" |
    // "attraction"; entityId is the numeric id (not the string
    // serviceId/attractionId used elsewhere).
    submitRating: (req: { entityType: string; entityId: number; stars: number }) =>
      request("POST", "/rating/submit", { body: req }),
    listSummaries: (req: { entityType: string; entityIds: number[] }) =>
      request("POST", "/rating/summaries", { body: req }),
  },

  booking: {
    create: (req: any) => request("POST", "/booking", { body: req }),
    mine: (req: any) => request("GET", "/booking/mine", { query: { email: req?.email } }),
    forPartner: (req: any) => request("GET", "/booking/for-partner", { query: { entityType: req?.entityType, entityId: req?.entityId } }),
    cancel: (req: any) => request("POST", "/booking/cancel", { body: req }),
    update: (req: any) => request("POST", "/booking/update", { body: req }),
  },

  preorder: {
    submit: (req: any) => request("POST", "/preorder", { body: req }),
  },

  // Partner "edit code" — a secret (separate from the partner/view code) that
  // lets a partner unlock editing of their own profile. get/regenerate are
  // admin-only; verify is what the partner calls before the edit form opens.
  editCode: {
    get: (req: any) => request("GET", "/edit-code", { query: { entityType: req?.entityType, entityId: req?.entityId } }),
    regenerate: (req: any) => request("POST", "/edit-code/regenerate", { body: req }),
    verify: (req: any) => request("POST", "/edit-code/verify", { body: req }),
  },
  rep: {
    partnersNear: (req: any) => request("GET", "/rep/partners-near", { query: { postalCode: req?.postalCode } }),
  },
  repInvoice: {
    preview: () => request("GET", "/rep-invoice/preview"),
    submit: (req: any) => request("POST", "/rep-invoice/submit", { body: req }),
  },
  // Reads a hand-filled onboarding PDF, or one or more WhatsApp/photo
  // screenshots, with Claude and returns structured fields to pre-fill the
  // onboarding form (a human reviews before saving).
  onboarding: {
    extract: (req: { category: string; files: { mediaType: string; data: string }[] }) =>
      request("POST", "/onboarding/extract", { body: req }),
  },
  // "My Suggestions": a profile recommends up to 10 other nearby businesses.
  suggestions: {
    nearby: (req: { ownerType: string; ownerId: number }) =>
      request("GET", "/suggestions/nearby", { query: req }),
    get: (req: { ownerType: string; ownerId: number }) =>
      request("GET", "/suggestions", { query: req }),
    save: (req: { ownerType: string; ownerId: number; editCode: string; items: { type: string; id: number }[] }) =>
      request("POST", "/suggestions/save", { body: req }),
  },
  // Emergency button: five key contacts for a postal code (guesthouse fields +
  // highest-rated Doctor/Vet partners).
  emergency: {
    contacts: (req: { postalCode: string; accommodationId?: number }) =>
      request("GET", "/emergency/contacts", { query: req }),
  },
};

export default backend;
