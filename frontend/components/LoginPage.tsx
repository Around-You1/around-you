"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import backend from "~backend/client";
import { SA_PROVINCES } from "../lib/saRegions";
import AppLogo from "../components/AppLogo";
import InfoSquares from "../components/InfoSquares";
import { supabase } from "../lib/supabase";
import { useTutorial } from "../components/tutorial/TutorialProvider";
import { dashboardPathForRole } from "../lib/dashboard";
import { getCurrentPosition } from "../lib/geolocation";

const VALID_CODE_RE = /^[A-Za-z0-9]*$/;
const STRIP_RE = /[^A-Za-z0-9]/g;

const LUMO = "var(--brand)";
const LUMO_DARK = "color-mix(in srgb, var(--brand) 82%, #000)";

type NotifItem = { id: number; title: string; body: string; url: string; createdAt: string };

// "3h ago" / "Yesterday" / a date — compact relative time for the inbox.
function notifTimeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (isNaN(t)) return "";
  const diff = Date.now() - t;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return mins + "m ago";
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + "h ago";
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return days + "d ago";
  return new Date(t).toLocaleDateString();
}

type ActivePanel = "holiday" | "local" | "partner" | null;
type LoginMethod = "code" | "secondary";

function sanitizeCode(raw: string): string {
  return raw.replace(STRIP_RE, "");
}

// Normalise a SA mobile number for comparison only: digits-only, with a
// +27 / 27 country prefix folded to a leading 0, so "082 123 4567",
// "+27 82 123 4567" and "0821234567" all compare equal. Used to decide
// whether a returning local actually changed their number.
// A Local's identity is a stable, per-device id kept in this browser and shown
// to the backend as a synthetic email. It replaces the phone number: nothing to
// type, no confirmation, and a returning Local on this device is recognised
// automatically (and keeps their stamp cards).
function getLocalDeviceEmail(): string {
  try {
    let id = localStorage.getItem("aroundYouLocalDeviceId");
    if (!id) {
      id = (typeof crypto !== "undefined" && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem("aroundYouLocalDeviceId", id);
    }
    return `device-${id}@local.aroundyou.co.za`;
  } catch {
    return `device-${Date.now()}@local.aroundyou.co.za`;
  }
}

// Business categories for the Partner "Register" tab (mirror PartnerApplyForm).
const PARTNER_CATEGORIES: { key: string; label: string }[] = [
  { key: "restaurant", label: "Restaurant/Takeaway" },
  { key: "service", label: "Business/Service" },
  { key: "attraction", label: "Attraction/Activity" },
  { key: "retail", label: "Retail/Shops" },
  { key: "estate", label: "Real Estate & Rentals" },
  { key: "accommodation", label: "Accommodation/Caravan Parks" },
  { key: "nonprofit", label: "NPO / PBO" },
];

function normalizeCellForCompare(raw: string): string {
  let d = (raw || "").replace(/[^\d+]/g, "");
  if (d.startsWith("+27")) d = "0" + d.slice(3);
  else if (d.startsWith("27") && d.length === 11) d = "0" + d.slice(2);
  return d.replace(/\D/g, "");
}

function SignInSquareBtn({
  label,
  isOpen,
  onToggle,
}: {
  label: string;
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      style={{
        background: "var(--card)",
        border: `2px solid ${isOpen ? "color-mix(in srgb, var(--brand) 70%, #fff)" : LUMO}`,
        color: isOpen ? "color-mix(in srgb, var(--brand) 70%, #fff)" : LUMO,
        borderRadius: 10,
        fontWeight: 700,
        fontSize: "0.65rem",
        cursor: "pointer",
        textAlign: "center",
        letterSpacing: "0.03em",
        transition: "all 0.2s ease",
        aspectRatio: "2 / 1",
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "4px",
        minHeight: 0,
        lineHeight: 1.25,
      }}
      className="touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.filter = "brightness(1.2)"; }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.filter = "brightness(1)"; }}
      onMouseDown={(e) => { (e.currentTarget as HTMLButtonElement).style.transform = "scale(0.98)"; }}
      onMouseUp={(e) => { (e.currentTarget as HTMLButtonElement).style.transform = "scale(1)"; }}
    >
      {label}
    </button>
  );
}

function ThemedLabel({ children }: { children: React.ReactNode }) {
  return (
    <label className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--muted-foreground)" }}>
      {children}
    </label>
  );
}

function ThemedInput(props: React.InputHTMLAttributes<HTMLInputElement> & { className?: string }) {
  return (
    <input
      {...props}
      style={{
        background: "color-mix(in srgb, var(--foreground) 5%, transparent)",
        border: "1px solid color-mix(in srgb, var(--brand) 2%, transparent)",
        color: "var(--foreground)",
        borderRadius: 8,
        padding: "10px 14px",
        width: "100%",
        fontSize: "0.9rem",
        outline: "none",
        ...(props.style || {}),
      }}
      className={`transition-all focus:border-brand placeholder-gray-600 ${props.className || ""}`}
    />
  );
}

const canonProvince = (v: string): string => {
  if (!v) return "";
  const n = (s: string) => s.toLowerCase().replace(/[\s-]+/g, "");
  return SA_PROVINCES.find((p) => n(p) === n(v)) || v;
};

function ThemedSelect({
  value,
  onValueChange,
  placeholder,
  disabled,
  children,
}: {
  value: string;
  onValueChange: (v: string) => void;
  placeholder: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger
        style={{
          background: "color-mix(in srgb, var(--foreground) 5%, transparent)",
          border: "1px solid color-mix(in srgb, var(--brand) 2%, transparent)",
          color: value ? "var(--foreground)" : "var(--muted-foreground)",
          borderRadius: 8,
          height: 42,
        }}
        className="transition-all focus:border-brand"
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent style={{ background: "var(--popover)", border: "1px solid color-mix(in srgb, var(--brand) 25%, transparent)", color: "var(--foreground)" }}>
        {children}
      </SelectContent>
    </Select>
  );
}

function ProfileAccessCodeField({
  value,
  charError,
  onChange,
  onPaste,
}: {
  value: string;
  charError: boolean;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => void;
}) {
  const [showCode, setShowCode] = useState(false);
  return (
    <div className="space-y-1.5">
      <ThemedLabel>Profile Access Code</ThemedLabel>
      <div style={{ position: "relative" }}>
      <ThemedInput
        type={showCode ? "text" : "password"}
        value={value}
        onChange={onChange}
        onPaste={onPaste}
        placeholder="Enter your 12-character code"
        maxLength={12}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        autoCapitalize="none"
        inputMode="text"
        enterKeyHint="go"
        translate="no"
        data-form-type="other"
        data-lpignore="true"
        className="font-mono tracking-widest text-center text-lg"
        style={{
          background: "color-mix(in srgb, var(--brand) 6%, transparent)",
          border: "1px solid color-mix(in srgb, var(--brand) 35%, transparent)",
          color: LUMO,
          letterSpacing: "0.15em",
          textAlign: "center",
          fontSize: "1.1rem",
          fontFamily: "monospace",
          paddingRight: 42,
        }}
      />
        <button
          type="button"
          onClick={() => setShowCode((v) => !v)}
          aria-label={showCode ? "Hide" : "Show"}
          title={showCode ? "Hide" : "Show"}
          tabIndex={-1}
          style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", background: "transparent", border: "none", padding: 4, cursor: "pointer", color: "var(--muted-foreground)", lineHeight: 0 }}
        >
          {showCode ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 8 10 8a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/></svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3-8 10-8 10 8 10 8-3 8-10 8-10-8-10-8z"/><circle cx="12" cy="12" r="3"/></svg>
          )}
        </button>
      </div>
      {charError ? (
        <p className="text-xs text-red-400 text-center">Invalid characters removed — letters and numbers only</p>
      ) : (
        <p className="text-xs text-center" style={{ color: "var(--muted-foreground)" }}>12-character code provided to you</p>
      )}
    </div>
  );
}

function LumoButton({ children, disabled }: { children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="submit"
      disabled={disabled}
      style={{
        background: disabled ? "var(--muted)" : `linear-gradient(135deg, ${LUMO}, ${LUMO_DARK})`,
        color: "var(--brand-foreground)",
        border: "none",
        borderRadius: 10,
        padding: "14px 0",
        width: "100%",
        fontWeight: 700,
        fontSize: "1rem",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
        transition: "all 0.2s",
        minHeight: 48,
        letterSpacing: "0.02em",
      }}
      className="touch-manipulation"
    >
      {children}
    </button>
  );
}

function AlertsIntroNote() {
  return (
    <div
      style={{
        borderRadius: 12,
        border: `1px solid ${LUMO}`,
        background: "color-mix(in srgb, var(--brand) 8%, transparent)",
        padding: "14px 16px",
      }}
    >
      <p style={{ color: LUMO, fontSize: "0.95rem", fontWeight: 800, margin: 0 }}>
        📣 Turn on Alerts once you are in
      </p>
      <p style={{ color: "var(--foreground)", fontSize: "0.85rem", lineHeight: 1.45, margin: "6px 0 0" }}>
        Be first to see new deals only on this app, markets &amp; events and lucky-draw wins &mdash; we send an alert straight to your phone, with a reminder so you never miss out.
      </p>
      <details style={{ marginTop: 12 }}>
        <summary style={{ cursor: "pointer", color: LUMO, fontSize: "1rem", fontWeight: 800 }}>
          How To
        </summary>
        <ol style={{ color: "var(--foreground)", fontSize: "0.95rem", lineHeight: 1.6, margin: "8px 0 0", paddingLeft: 20 }}>
          <li>Tap <strong>Enter</strong> below to go into the app.</li>
          <li>Under the yellow <strong>Messages &amp; Alerts</strong> button, tap the red <strong>🔔 Turn on Alerts</strong> button.</li>
          <li>When your phone asks, tap <strong>Allow</strong>.</li>
          <li>Done! New deals, markets &amp; events and lucky-draw wins arrive straight to your phone — tap <strong>Messages &amp; Alerts</strong> any time to read them.</li>
        </ol>
        <p style={{ color: "var(--muted-foreground)", fontSize: "0.85rem", lineHeight: 1.5, margin: "8px 0 0" }}>
          <strong>Don&apos;t see the 🔔 Turn on Alerts button?</strong> Your alerts may already be on — or add Around You to your Home Screen first, then it appears:
        </p>
        <ul style={{ color: "var(--muted-foreground)", fontSize: "0.85rem", lineHeight: 1.5, margin: "4px 0 0", paddingLeft: 20 }}>
          <li><strong>Android:</strong> tap <strong>Android</strong> above (or your browser menu → Add to Home screen), open Around You from your Home Screen, then tap <strong>🔔 Turn on Alerts</strong>.</li>
          <li><strong>iPhone:</strong> tap <strong>Share</strong> (⬆️) in Safari → <strong>Add to Home Screen</strong>, open Around You from your Home Screen, then tap <strong>🔔 Turn on Alerts</strong>.</li>
        </ul>
      </details>
    </div>
  );
}

function MethodToggle({ method, onChange }: { method: LoginMethod; onChange: (m: LoginMethod) => void }) {
  return (
    <div className="flex gap-2">
      {(["code", "secondary"] as LoginMethod[]).map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => onChange(m)}
          style={{
            flex: 1,
            background: method === m ? "color-mix(in srgb, var(--brand) 15%, transparent)" : "transparent",
            border: `1px solid ${method === m ? LUMO : "color-mix(in srgb, var(--brand) 2%, transparent)"}`,
            color: method === m ? LUMO : "var(--muted-foreground)",
            borderRadius: 6,
            padding: "6px 0",
            fontSize: "0.75rem",
            fontWeight: 600,
            cursor: "pointer",
            transition: "all 0.2s",
          }}
        >
          {m === "code" ? "Access Code" : "Business Details"}
        </button>
      ))}
    </div>
  );
}

function PanelWrap({ id, activePanel, children }: { id: ActivePanel; activePanel: ActivePanel; children: React.ReactNode }) {
  const isOpen = activePanel === id;
  return (
    <div
      style={{
        maxHeight: isOpen ? "1200px" : "0px",
        overflow: "hidden",
        transition: "max-height 0.35s cubic-bezier(0.4,0,0.2,1), opacity 0.25s ease",
        opacity: isOpen ? 1 : 0,
      }}
    >
      <div
        className="px-4 py-4 space-y-4 text-sm"
        style={{
          background: "color-mix(in srgb, var(--brand) 4%, transparent)",
          borderRadius: 10,
          border: "1px solid color-mix(in srgb, var(--brand) 18%, transparent)",
        }}
      >
        {children}
      </div>
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const navigate = (to: string, opts?: { replace?: boolean }) =>
    opts?.replace ? router.replace(to) : router.push(to);
  const searchParams = useSearchParams();
  const { toast, dismiss } = useToast();
  const [loading, setLoading] = useState(false);
  const pathname = usePathname();
  const scannedCode = searchParams.get("code");
  const scannedRole = searchParams.get("role");
  // When arriving from a scanned QR (a code is present in the URL) we skip the
  // Holiday/Local/Partner chooser and open the matching sign-in form directly.
  const [activePanel, setActivePanel] = useState<ActivePanel>(
    scannedCode
      ? (scannedRole === "partner" ? "partner" : "holiday")
      : (searchParams.get("panel") === "local" || searchParams.get("role") === "local" ? "local" : null),
  );
  const [showChooser, setShowChooser] = useState(false);
  const qrMode = Boolean(scannedCode) && !showChooser;

  const [holidayCode, setHolidayCode] = useState("");
  const [holidayCodeError, setHolidayCodeError] = useState(false);
  const [holidayMethod, setHolidayMethod] = useState<LoginMethod>("code");
  const [holidayName, setHolidayName] = useState("");
  const [holidayAddress, setHolidayAddress] = useState("");
  const [holidayProvince, setHolidayProvince] = useState("");
  const [holidayArea, setHolidayArea] = useState("");

  const [localCoords, setLocalCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationSet, setLocationSet] = useState(false);
  const [localUseForm, setLocalUseForm] = useState(false);
  const [rememberedCell, setRememberedCell] = useState("");
  const [localPostalCode, setLocalPostalCode] = useState("");
  const [localCell, setLocalCell] = useState("");
  // True once this Local has finished first-time registration (info + mobile +
  // email verified). Persisted per-browser so the button stays "Sign In" after.
  const [localRegistered, setLocalRegistered] = useState(false);
  // "Learn More …" sub-view: the six info squares behind a back arrow.
  const [showLearnMore, setShowLearnMore] = useState(false);
  // In-app notifications inbox.
  const [showNotifications, setShowNotifications] = useState(false);
  const [notifItems, setNotifItems] = useState<NotifItem[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);

  // Open the inbox when a tapped push lands on /?notifications=1.
  useEffect(() => {
    if (searchParams.get("notifications") === "1") {
      setActivePanel(null);
      setShowLearnMore(false);
      setShowNotifications(true);
    }
  }, [searchParams]);

  // Load recent broadcasts whenever the inbox opens.
  useEffect(() => {
    if (!showNotifications) return;
    let cancelled = false;
    setNotifLoading(true);
    backend.notifications
      .recent()
      .then((res: any) => { if (!cancelled) setNotifItems((res?.notifications || []) as NotifItem[]); })
      .catch(() => { if (!cancelled) setNotifItems([]); })
      .finally(() => { if (!cancelled) setNotifLoading(false); });
    return () => { cancelled = true; };
  }, [showNotifications]);

  const [partnerMode, setPartnerMode] = useState<"signin" | "register">("signin");
  const [partnerCode, setPartnerCode] = useState("");
  const [partnerCodeError, setPartnerCodeError] = useState(false);
  const [partnerMethod, setPartnerMethod] = useState<LoginMethod>("code");
  const [partnerName, setPartnerName] = useState("");
  const [partnerAddress, setPartnerAddress] = useState("");
  const [partnerProvince, setPartnerProvince] = useState("");
  const [partnerArea, setPartnerArea] = useState("");

  useEffect(() => {
    const code = searchParams.get("code");
    if (code) {
      // Accept a scanned code of any reasonable length (generated codes are 12,
      // but older/seeded profiles may differ) — prefill it and open the right
      // panel so the guest/partner only has to tap Sign In.
      const clean = code.replace(/[^A-Za-z0-9]/g, "").slice(0, 16);
      if (clean.length > 0) {
        const role = searchParams.get("role");
        if (role === "partner") {
          setPartnerCode(clean);
          setPartnerMethod("code");
          setActivePanel("partner");
        } else {
          setHolidayCode(clean);
          setHolidayMethod("code");
          setActivePanel("holiday");
        }
      }
    }
  }, [searchParams]);

  // Auto-fill each sign-in form from what this device entered last time, so a
  // returning guest/partner doesn't re-type. Saved on a successful sign-in via
  // rememberLogin(); stored only in this browser. A scanned QR (?code=) always
  // wins for the code/panel, so we skip the code fields when one is present.
  useEffect(() => {
    let saved: any = {};
    try { saved = JSON.parse(localStorage.getItem("aroundYouLogin") || "{}"); } catch { saved = {}; }
    try { if (localStorage.getItem("aroundYouLocalRegistered") === "1") setLocalRegistered(true); } catch { /* best-effort */ }
    const hasQrCode = !!searchParams.get("code");

    if (saved.local) {
      if (saved.local.postalCode) setLocalPostalCode(saved.local.postalCode);
      if (saved.local.cell) { setLocalCell(saved.local.cell); setRememberedCell(saved.local.cell); }
      if (saved.local.coords && typeof saved.local.coords.lat === "number") {
        setLocalCoords(saved.local.coords);
        setLocationSet(true);
      }
    }
    // Fallback for older sign-ins that only stored localGuestInfo — so a returning
    // Local's postal code is remembered and never needs re-typing.
    try {
      const gi = JSON.parse(localStorage.getItem("localGuestInfo") || "{}");
      if (gi.postalCode) setLocalPostalCode((p) => p || gi.postalCode);
    } catch { /* best-effort */ }
    if (saved.holiday && !hasQrCode) {
      if (saved.holiday.method) setHolidayMethod(saved.holiday.method);
      if (saved.holiday.code) setHolidayCode(saved.holiday.code);
      if (saved.holiday.name) setHolidayName(saved.holiday.name);
      if (saved.holiday.address) setHolidayAddress(saved.holiday.address);
      if (saved.holiday.province) setHolidayProvince(canonProvince(saved.holiday.province));
      if (saved.holiday.area) setHolidayArea(saved.holiday.area);
    }
    if (saved.partner && !hasQrCode) {
      if (saved.partner.method) setPartnerMethod(saved.partner.method);
      if (saved.partner.code) setPartnerCode(saved.partner.code);
      if (saved.partner.name) setPartnerName(saved.partner.name);
      if (saved.partner.address) setPartnerAddress(saved.partner.address);
      if (saved.partner.province) setPartnerProvince(canonProvince(saved.partner.province));
      if (saved.partner.area) setPartnerArea(saved.partner.area);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A printed QR/decal can deep-link straight to the Local Guest form and
  // pre-fill province/postal for a specific area, so the customer only enters
  // their email and taps Sign In. Runs after the localStorage auto-fill so the
  // URL values win for this device.
  useEffect(() => {
    if (searchParams.get("code")) return; // a scanned partner/holiday code wins
    const wantLocal =
      searchParams.get("panel") === "local" || searchParams.get("role") === "local";
    if (!wantLocal) return;
    setActivePanel("local");
    const pc = searchParams.get("postalCode");
    if (pc) setLocalPostalCode(pc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Returning from an email confirmation (the "check your email" link or code)
  // lands here with a live Supabase session. Only Local Guests use email auth,
  // so open the Local Guest panel with their email filled in — instead of
  // dropping them on the generic "Sign in as a…" chooser. They then tap Sign In
  // (province/postal are pre-filled from last time if we have them), and the
  // already-verified path finishes the sign-in.
  useEffect(() => {
    // Only the post-email-confirmation portal should auto-open the Local panel
    // from a live session. The landing page ("/") always starts with every tab
    // closed, even when a returning Local still has a lingering session.
    if (pathname !== "/portal") return;
    if (searchParams.get("code")) return; // a scanned QR wins
    if (searchParams.get("pendingRole") === "local") return; // /verify code flow handles this
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const email = session?.user?.email;
      if (email) {
        setActivePanel("local");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Guided tutorial: play the matching voice-over as each sign-in view appears.
  const tutorial = useTutorial();
  useEffect(() => {
    if (!tutorial) return;
    if (activePanel === null) tutorial.play("VO2_1"); // VO2 auto-follows
    else if (activePanel === "holiday") tutorial.play("VO3");
    else if (activePanel === "local") tutorial.play("VO5"); // VO6 auto-follows
    else if (activePanel === "partner") tutorial.play("VO7");
  }, [activePanel, tutorial]);

  function togglePanel(panel: ActivePanel) {
    setActivePanel((prev) => (prev === panel ? null : panel));
  }

  // When the Local panel opens, scroll its Enter button into view so the user
  // doesn't have to scroll down to find it.
  const localEnterRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (activePanel === "local") {
      const t = setTimeout(() => {
        localEnterRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 180);
      return () => clearTimeout(t);
    }
  }, [activePanel]);

  function makeCodeHandlers(setter: (v: string) => void, errSetter: (v: boolean) => void) {
    return {
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        const raw = e.target.value;
        const clean = sanitizeCode(raw);
        setter(clean);
        errSetter(clean !== raw);
      },
      onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => {
        e.preventDefault();
        const pasted = e.clipboardData.getData("text/plain");
        const clean = sanitizeCode(pasted).slice(0, 12);
        setter(clean);
        errSetter(!VALID_CODE_RE.test(pasted));
      },
    };
  }

  const holidayCodeHandlers = makeCodeHandlers(setHolidayCode, setHolidayCodeError);
  const partnerCodeHandlers = makeCodeHandlers(setPartnerCode, setPartnerCodeError);

  function validateCode(code: string): boolean {
    if (!VALID_CODE_RE.test(code)) {
      toast({ title: "Validation Error", description: "Access code must contain letters and numbers only", variant: "destructive" });
      return false;
    }
    if (code.length < 8 || code.length > 16) {
      toast({ title: "Validation Error", description: `Access code looks ${code.length < 8 ? "too short" : "too long"} (${code.length} characters)`, variant: "destructive" });
      return false;
    }
    return true;
  }

  // Route to the dashboard that matches the session the backend actually
  // issued — never the panel the code was typed into. Accommodation
  // profile-reference codes resolve to a Guest session (/guest-dashboard);
  // restaurant / service / attraction codes resolve to a Partner session
  // (/partner-dashboard). This stops a valid code from dead-ending on a
  // dashboard guard that rejects its role (e.g. an accommodation / guesthouse
  // code entered on the Business/Service Partner panel).
  function dashboardPathFor(user: { role?: string }): string {
    return dashboardPathForRole(user?.role);
  }

  function storeAndNavigate(token: string, user: object, path: string, welcomeName: string, roleLabel?: string) {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(user));
    dismiss();
    // welcomeName is often the backend's internal placeholder email (e.g.
    // "guest@Test BnB" / "partner@Test Grub" — see findByAccessCode in
    // auth.go, which has no dedicated display-name field to draw from
    // instead) — strip that prefix so the toast shows just the real name.
    // roleLabel (e.g. "a Local") is used instead of a name where the sign-in
    // name is just an email prefix that would read oddly (e.g. "partners").
    const displayName = welcomeName.replace(/^(guest|partner)@/, "");
    if (roleLabel === "a Local") {
      // First-time registration is now complete (verified email just finished);
      // the Local button becomes "Sign In" from here on.
      try { localStorage.setItem("aroundYouLocalRegistered", "1"); } catch { /* best-effort */ }
      setLocalRegistered(true);
    }
    toast({ title: "Welcome!", description: roleLabel ? `Welcome as ${roleLabel}` : `Signed in as ${displayName}` });
    navigate(path);
  }

  // Persist what was just used to sign in, so the form pre-fills next time on
  // this device. Merges into a single per-browser record.
  function rememberLogin(patch: Record<string, any>) {
    try {
      const cur = JSON.parse(localStorage.getItem("aroundYouLogin") || "{}");
      localStorage.setItem("aroundYouLogin", JSON.stringify({ ...cur, ...patch }));
    } catch {
      /* best-effort — never block sign-in on storage */
    }
  }

  async function handleHolidayLogin(e: React.FormEvent) {
    e.preventDefault();
    if (holidayMethod === "code") {
      const code = holidayCode.trim();
      if (!validateCode(code)) return;
      setLoading(true);
      try {
        const res = await backend.auth.accessCodeLogin({ accessCode: code });
        const path = dashboardPathFor(res.user);
        rememberLogin({ holiday: { method: "code", code } });
        storeAndNavigate(res.token, res.user, path, res.user.email);
      } catch (err: any) {
        console.error(err);
        toast({ title: "Login Failed", description: err?.message || "Invalid access code", variant: "destructive" });
      } finally { setLoading(false); }
    } else {
      if (!holidayName.trim() || !holidayAddress.trim() || !holidayProvince || !holidayArea.trim()) {
        toast({ title: "Validation Error", description: "All fields are required", variant: "destructive" });
        return;
      }
      setLoading(true);
      try {
        const res = await backend.auth.secondaryLogin({
          partnerName: holidayName.trim(),
          address: holidayAddress.trim(),
          province: holidayProvince,
          area: holidayArea.trim(),
        });
        const path = dashboardPathFor(res.user);
        rememberLogin({ holiday: { method: "secondary", name: holidayName.trim(), address: holidayAddress.trim(), province: holidayProvince, area: holidayArea.trim() } });
        storeAndNavigate(res.token, res.user, path, res.user.email);
      } catch (err: any) {
        console.error(err);
        toast({ title: "Login Failed", description: err?.message || "Partner not found", variant: "destructive" });
      } finally { setLoading(false); }
    }
  }

  // Core Local sign-in. Called from the form submit and from the returning-user
  // one-tap button. Locals register with just a mobile number; postal code and
  // location are optional aids for finding nearby places.
  async function doLocalLogin(cellRaw: string, opts?: { skipConfirm?: boolean }) {
    // No phone number: a per-device synthetic email is the Local's identity.
    const email = getLocalDeviceEmail();
    setLoading(true);
    try {
      const postalCode = localPostalCode.trim();
      const res = await backend.auth.localGuestLogin({ email, postalCode });
      const info: Record<string, any> = { postalCode, email };
      if (localCoords) { info.latitude = localCoords.lat; info.longitude = localCoords.lng; }
      localStorage.setItem("localGuestInfo", JSON.stringify(info));
      rememberLogin({ local: { postalCode, email, ...(localCoords ? { coords: localCoords } : {}) } });
      storeAndNavigate(res.token, res.user, "/local-dashboard", "Local", "a Local");
    } catch (err: any) {
      console.error(err);
      toast({ title: "Login Failed", description: err?.message || "Unable to sign in. Please try again.", variant: "destructive" });
    } finally { setLoading(false); }
  }

  async function handleLocalLogin(e: React.FormEvent) {
    e.preventDefault();
    await doLocalLogin(localCell);
  }

  // "Use my location" — optional. Grabs GPS coordinates so nearby places are
  // found precisely, so the local doesn't have to know their postal code.
  async function handleUseMyLocation() {
    setLocating(true);
    try {
      const pos = await getCurrentPosition();
      setLocalCoords({ lat: pos.latitude, lng: pos.longitude });
      setLocationSet(true);
      toast({ title: "Location set", description: "We'll use your location to find places near you." });
    } catch {
      toast({ title: "Couldn't get your location", description: "No problem — you can type your postal code instead.", variant: "destructive" });
    } finally { setLocating(false); }
  }

  // After returning from /verify having just confirmed a one-time code,
  // finish the Local Guest sign-in automatically using the province/postal
  // code carried through in the URL — the person shouldn't have to type
  // those in twice.
  useEffect(() => {
    const pendingRole = searchParams.get("pendingRole");
    if (pendingRole !== "local") return;

    const province = searchParams.get("pendingProvince") || "";
    const postalCode = searchParams.get("pendingPostalCode") || "";

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const email = session?.user?.email;
      if (!email) return; // shouldn't happen — /verify already confirmed the session

      setLoading(true);
      try {
        const res = await backend.auth.localGuestLogin({ email, province, postalCode });
        localStorage.setItem("localGuestInfo", JSON.stringify({ province, postalCode }));
        rememberLogin({ local: { email, province, postalCode } });
        storeAndNavigate(res.token, res.user, "/local-dashboard", email.split("@")[0], "a Local");
      } catch (err: any) {
        toast({ title: "Login Failed", description: err?.message || "Unable to sign in. Please try again.", variant: "destructive" });
      } finally { setLoading(false); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handlePartnerLogin(e: React.FormEvent) {
    e.preventDefault();
    if (partnerMethod === "code") {
      const code = partnerCode.trim();
      if (!validateCode(code)) return;
      setLoading(true);
      try {
        const res = await backend.auth.accessCodeLogin({ accessCode: code, asPartner: true });
        rememberLogin({ partner: { method: "code", code } });
        storeAndNavigate(res.token, res.user, dashboardPathFor(res.user), res.user.email);
      } catch (err: any) {
        console.error(err);
        toast({ title: "Login Failed", description: err?.message || "Invalid access code", variant: "destructive" });
      } finally { setLoading(false); }
    } else {
      if (!partnerName.trim() || !partnerAddress.trim() || !partnerProvince || !partnerArea.trim()) {
        toast({ title: "Validation Error", description: "All fields are required", variant: "destructive" });
        return;
      }
      setLoading(true);
      try {
        const res = await backend.auth.secondaryLogin({
          partnerName: partnerName.trim(),
          address: partnerAddress.trim(),
          province: partnerProvince,
          area: partnerArea.trim(),
        });
        rememberLogin({ partner: { method: "secondary", name: partnerName.trim(), address: partnerAddress.trim(), province: partnerProvince, area: partnerArea.trim() } });
        storeAndNavigate(res.token, res.user, dashboardPathFor(res.user), res.user.email);
      } catch (err: any) {
        console.error(err);
        toast({ title: "Login Failed", description: err?.message || "Partner not found", variant: "destructive" });
      } finally { setLoading(false); }
    }
  }

  return (
    <div className="min-h-screen flex items-start justify-center p-4" style={{ background: "var(--background)" }}>
      <div className="w-full max-w-md">
        <div className="mb-4 pt-2">
          <AppLogo />
        </div>

        <div
          className="rounded-2xl p-6 space-y-3"
          style={{ background: "var(--card)", border: "1px solid color-mix(in srgb, var(--brand) 18%, transparent)", boxShadow: "0 0 40px color-mix(in srgb, var(--brand) 6%, transparent)" }}
        >
          {!qrMode && !showLearnMore && !showNotifications && (
          <>
          <div className="grid grid-cols-3 gap-1.5">
            <SignInSquareBtn label="Holiday Guest" isOpen={activePanel === "holiday"} onToggle={() => togglePanel("holiday")} />
            <SignInSquareBtn label="Local" isOpen={activePanel === "local"} onToggle={() => togglePanel("local")} />
            <SignInSquareBtn label="Partner" isOpen={activePanel === "partner"} onToggle={() => togglePanel("partner")} />
          </div>

          <button
            type="button"
            onClick={() => { setActivePanel(null); setShowLearnMore(true); }}
            className="w-full text-center text-sm font-semibold uppercase tracking-widest rounded-xl py-3 transition-colors"
            style={{ color: "var(--brand)", border: "1px solid color-mix(in srgb, var(--brand) 35%, transparent)", background: "color-mix(in srgb, var(--brand) 6%, transparent)" }}
          >
            Learn More …
          </button>

          <a
            href="/emergency.html"
            className="touch-manipulation"
            style={{
              display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
              width: "100%", minHeight: 52,
              background: "#dc2626", color: "#ffffff", borderRadius: 12,
              fontWeight: 800, fontSize: "1.05rem", textDecoration: "none", letterSpacing: "0.02em",
            }}
          >
            <span aria-hidden="true">🆘</span> Emergency Numbers
          </a>
          </>
          )}

          {!qrMode && showLearnMore && (
          <>
          <button
            type="button"
            onClick={() => setShowLearnMore(false)}
            aria-label="Back"
            className="inline-flex items-center gap-1 text-sm font-semibold"
            style={{ color: "var(--brand)", background: "transparent", border: "none", padding: "2px 0", cursor: "pointer" }}
          >
            <span aria-hidden="true" style={{ fontSize: "1.25rem", lineHeight: 1 }}>←</span> Back
          </button>

          <InfoSquares />
          </>
          )}

          {!qrMode && showNotifications && (
          <>
          <button
            type="button"
            onClick={() => setShowNotifications(false)}
            aria-label="Back"
            className="inline-flex items-center gap-1 text-sm font-semibold"
            style={{ color: "var(--brand)", background: "transparent", border: "none", padding: "2px 0", cursor: "pointer" }}
          >
            <span aria-hidden="true" style={{ fontSize: "1.25rem", lineHeight: 1 }}>←</span> Back
          </button>

          <p className="text-center text-sm font-bold" style={{ color: "var(--foreground)" }}>Notifications</p>

          {notifLoading ? (
            <p className="text-sm text-center" style={{ color: "var(--muted-foreground)" }}>Loading…</p>
          ) : notifItems.length === 0 ? (
            <p className="text-sm text-center" style={{ color: "var(--muted-foreground)" }}>No messages yet.</p>
          ) : (
            <div className="space-y-2">
              {notifItems.map((n) => (
                <div
                  key={n.id}
                  className="rounded-xl p-3 text-left"
                  style={{ background: "color-mix(in srgb, var(--brand) 5%, transparent)", border: "1px solid color-mix(in srgb, var(--brand) 20%, transparent)" }}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-bold" style={{ color: "var(--foreground)" }}>{n.title}</p>
                    <span className="text-xs shrink-0" style={{ color: "var(--muted-foreground)" }}>{notifTimeAgo(n.createdAt)}</span>
                  </div>
                  {n.body && (
                    <p className="text-sm mt-1" style={{ color: "var(--muted-foreground)", whiteSpace: "pre-wrap" }}>{n.body}</p>
                  )}
                </div>
              ))}
            </div>
          )}
          </>
          )}
          {qrMode && (
            <button
              type="button"
              onClick={() => setShowChooser(true)}
              className="w-full text-center text-xs underline"
              style={{ color: "var(--muted-foreground)" }}
            >
              Not you? Choose a different sign-in option
            </button>
          )}

          <PanelWrap id="holiday" activePanel={activePanel}>
            <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: LUMO }}>Holiday Guest</p>
            <MethodToggle method={holidayMethod} onChange={setHolidayMethod} />
            <form onSubmit={handleHolidayLogin} className="space-y-4">
              {holidayMethod === "code" ? (
                <ProfileAccessCodeField value={holidayCode} charError={holidayCodeError} onChange={holidayCodeHandlers.onChange} onPaste={holidayCodeHandlers.onPaste} />
              ) : (
                <>
                  <div className="space-y-1.5">
                    <ThemedLabel>Partner / Business Name</ThemedLabel>
                    <ThemedInput type="text" value={holidayName} onChange={(e) => setHolidayName(e.target.value)} placeholder="Exact business name" />
                  </div>
                  <div className="space-y-1.5">
                    <ThemedLabel>Address</ThemedLabel>
                    <ThemedInput type="text" value={holidayAddress} onChange={(e) => setHolidayAddress(e.target.value)} placeholder="Street address" />
                  </div>
                  <div className="space-y-1.5">
                    <ThemedLabel>Province</ThemedLabel>
                    <ThemedSelect value={holidayProvince} onValueChange={setHolidayProvince} placeholder="Select province">
                      {SA_PROVINCES.map((p) => (
                        <SelectItem key={p} value={p} style={{ color: "var(--foreground)" }}>{p}</SelectItem>
                      ))}
                    </ThemedSelect>
                  </div>
                  <div className="space-y-1.5">
                    <ThemedLabel>Area</ThemedLabel>
                    <ThemedInput type="text" value={holidayArea} onChange={(e) => setHolidayArea(e.target.value)} placeholder="e.g. Cape Town, Stellenbosch" />
                  </div>
                </>
              )}
              <AlertsIntroNote />
              <LumoButton disabled={loading}>{loading ? "Signing in…" : "Sign In"}</LumoButton>
            </form>
          </PanelWrap>

          <PanelWrap id="local" activePanel={activePanel}>
            <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: LUMO }}>Local</p>

            <form onSubmit={handleLocalLogin} className="space-y-5">
              <div className="space-y-2">
                <label style={{ color: "var(--foreground)", fontSize: "1.05rem", fontWeight: 700 }}>Postal Code</label>
                <ThemedInput
                  type="text"
                  value={localPostalCode}
                  onChange={(e) => setLocalPostalCode(e.target.value)}
                  placeholder="e.g. 7395"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  enterKeyHint="done"
                  style={{ fontSize: "1.25rem", padding: "16px", height: "auto" }}
                />
              </div>

              <p style={{ color: "var(--muted-foreground)", fontSize: "0.95rem", textAlign: "center", fontWeight: 600 }}>OR if you prefer</p>

              <div className="space-y-2">
                <p style={{ color: "var(--muted-foreground)", fontSize: "0.9rem" }}>Tap to use your GPS so we can show places near you. If your GPS is off, use the postal code above instead.</p>
                <button
                  type="button"
                  onClick={handleUseMyLocation}
                  disabled={locating}
                  style={{
                    width: "100%",
                    background: locationSet ? "color-mix(in srgb, var(--brand) 15%, transparent)" : "color-mix(in srgb, var(--foreground) 5%, transparent)",
                    border: `1px solid ${locationSet ? LUMO : "color-mix(in srgb, var(--brand) 35%, transparent)"}`,
                    color: locationSet ? LUMO : "var(--foreground)",
                    borderRadius: 12, padding: "16px", fontSize: "1.1rem", fontWeight: 600,
                    cursor: locating ? "wait" : "pointer", minHeight: 56,
                  }}
                  className="touch-manipulation"
                >
                  {locating ? "Getting your location…" : locationSet ? "✓ Location set" : "Use my location"}
                </button>
              </div>

              <AlertsIntroNote />

              <button
                ref={localEnterRef}
                type="submit"
                disabled={loading}
                style={{
                  background: loading ? "var(--muted)" : `linear-gradient(135deg, ${LUMO}, ${LUMO_DARK})`,
                  color: "var(--brand-foreground)", border: "none", borderRadius: 14, padding: "22px 16px",
                  width: "100%", fontWeight: 800, fontSize: "1.3rem", cursor: loading ? "not-allowed" : "pointer",
                  opacity: loading ? 0.6 : 1, minHeight: 68, letterSpacing: "0.02em",
                }}
                className="touch-manipulation"
              >
                {loading ? "Please wait…" : "Enter"}
              </button>

            </form>
          </PanelWrap>

          <PanelWrap id="partner" activePanel={activePanel}>
            <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: LUMO }}>Partner</p>

            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setPartnerMode("signin")}
                className={`rounded-lg py-2 text-xs font-semibold uppercase tracking-wide border transition-colors ${partnerMode === "signin" ? "bg-brand text-brand-foreground border-brand" : "bg-transparent text-foreground border-border hover:border-brand"}`}>
                Partner Sign In
              </button>
              <button type="button" onClick={() => setPartnerMode("register")}
                className={`rounded-lg py-2 text-xs font-semibold uppercase tracking-wide border transition-colors ${partnerMode === "register" ? "bg-brand text-brand-foreground border-brand" : "bg-transparent text-foreground border-border hover:border-brand"}`}>
                Register
              </button>
            </div>

            {partnerMode === "signin" ? (
            <>
            <MethodToggle method={partnerMethod} onChange={setPartnerMethod} />
            <form onSubmit={handlePartnerLogin} className="space-y-4">
              {partnerMethod === "code" ? (
                <ProfileAccessCodeField value={partnerCode} charError={partnerCodeError} onChange={partnerCodeHandlers.onChange} onPaste={partnerCodeHandlers.onPaste} />
              ) : (
                <>
                  <div className="space-y-1.5">
                    <ThemedLabel>Partner / Business Name</ThemedLabel>
                    <ThemedInput type="text" value={partnerName} onChange={(e) => setPartnerName(e.target.value)} placeholder="Exact business name" />
                  </div>
                  <div className="space-y-1.5">
                    <ThemedLabel>Address</ThemedLabel>
                    <ThemedInput type="text" value={partnerAddress} onChange={(e) => setPartnerAddress(e.target.value)} placeholder="Street address" />
                  </div>
                  <div className="space-y-1.5">
                    <ThemedLabel>Province</ThemedLabel>
                    <ThemedSelect value={partnerProvince} onValueChange={setPartnerProvince} placeholder="Select province">
                      {SA_PROVINCES.map((p) => (
                        <SelectItem key={p} value={p} style={{ color: "var(--foreground)" }}>{p}</SelectItem>
                      ))}
                    </ThemedSelect>
                  </div>
                  <div className="space-y-1.5">
                    <ThemedLabel>Area</ThemedLabel>
                    <ThemedInput type="text" value={partnerArea} onChange={(e) => setPartnerArea(e.target.value)} placeholder="e.g. Cape Town, Stellenbosch" />
                  </div>
                </>
              )}
              <LumoButton disabled={loading}>{loading ? "Signing in…" : "Sign In"}</LumoButton>
            </form>
            </>
            ) : (
            <div className="space-y-3">
              <p className="text-sm" style={{ color: "var(--muted-foreground)" }}>Select your business type, complete the fields and click &ldquo;Submit application&rdquo;. You will then receive a mail with your invoice and codes so that you can populate your profile.</p>
              <div className="grid grid-cols-1 gap-2">
                {PARTNER_CATEGORIES.map((c) => (
                  <button key={c.key} type="button" onClick={() => navigate(`/apply?type=${c.key}`)}
                    className="w-full min-h-[48px] rounded-lg flex items-center justify-center text-sm px-3 font-medium bg-muted text-foreground dark:text-foreground border-2 border-foreground hover:border-brand hover:bg-muted/80 transition-colors">
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
            )}
          </PanelWrap>

          {!showLearnMore && (
          <>
          <p className="text-xs leading-relaxed px-1 pt-1 text-center" style={{ color: "var(--muted-foreground)" }}>
            Your go-to guide for Locals and Holiday guests to explore local businesses, restaurants, take-aways, activities, and services—unlocking exclusive discounts and promotions ONLY available on the AroundYou app.
          </p>

          <div className="pt-2 flex justify-center gap-4">
            <button
              type="button"
              onClick={() => navigate("/admin-login")}
              className="text-sm transition-colors hover:underline underline-offset-4"
              style={{ color: LUMO }}
            >
              SuperAdmin
            </button>
            <button
              type="button"
              onClick={() => navigate("/rep-login")}
              className="text-sm transition-colors hover:underline underline-offset-4"
              style={{ color: LUMO }}
            >
              Agent
            </button>
            <button
              type="button"
              onClick={() => navigate("/acc-login")}
              className="text-sm transition-colors hover:underline underline-offset-4"
              style={{ color: LUMO }}
            >
              Acc
            </button>
          </div>
          </>
          )}
        </div>
      </div>
    </div>
  );
}
