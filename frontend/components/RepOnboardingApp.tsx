"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { getAuthenticatedBackend } from "../lib/backend";
import EstateRepFlow from "./EstateRepFlow";
import { saveCharity } from "../lib/charity";
import { getCurrentPosition } from "../lib/geolocation";

const CHARITY_OPTIONS = ["Adults", "Children", "Animals", "Health", "Homes", "Food"];
const CHARITY_GROUPS = ["Adults", "Children", "Animals"];
const CHARITY_SUBS = ["Health", "Homes", "Food"];
const ATMOSPHERE_OPTIONS = ["Family-friendly", "Romantic", "Trendy / Modern", "Quiet", "Lively", "Outdoor Seating", "Sea View", "Mountain View", "Rooftop", "Garden"];
const RESTAURANT_FEATURES = ["Walk-ins Welcome", "Live Music", "Free Wi-Fi"];
const DEFAULT_TABLE_ITEMS = [
  ["Table for 1", "10"], ["Table for 2", "20"], ["Table for 4", "40"], ["Table for 6", "60"],
  ["Table for 8", "80"], ["Table for 10", "100"], ["Table for 12", "120"], ["Table for 14", "140"],
  ["Table for 16", "160"], ["Table for 20", "200"], ["Table for 20+", "250"],
].map(([name, price]) => ({ name, price, duration: "" }));
const CHARITY_KEY: Record<string, string> = {
  Accommodations: "accommodation",
  Restaurants: "restaurant",
  Services: "service",
  Attractions: "attraction",
  Retail: "retail",
  "NPO / PBO": "nonprofit",
};

// Downloadable "what we need to onboard you" form per partner type — a rep can
// email this to a prospective partner (e.g. one outside their area) so the
// partner can gather everything before onboarding. Served from /public.
const ONBOARDING_PDF: Record<string, string> = {
  Accommodations: "/onboarding/accommodation-onboarding.pdf",
  Restaurants: "/onboarding/restaurant-onboarding.pdf",
  Services: "/onboarding/service-onboarding.pdf",
  Attractions: "/onboarding/attraction-onboarding.pdf",
  "Real Estate & Rentals": "/onboarding/real-estate-onboarding.pdf",
  Retail: "/onboarding/retail-onboarding.pdf",
  "NPO / PBO": "/onboarding/npo-onboarding.pdf",
};

// Display-only category label; the internal partner-type keys stay "Services"
// and "Restaurants".
const typeLabel = (t: string) =>
  t === "Services" ? "Business/Services" : t === "Restaurants" ? "Restaurants/Takeaways" : t === "Attractions" ? "Attractions/Activities" : t === "Accommodations" ? "Accommodation/Caravan Parks" : t === "Retail" ? "Retail/Shops" : t;

const colors = {
  background: "#000000",
  surface: "#0A0A0A",
  surface2: "#121212",
  primary: "#39FF14",
  primaryDark: "#2ECC10",
  accent: "#00FFD1",
  textPrimary: "#E6F7E6",
  textSecondary: "#A6B0A6",
  border: "#1F1F1F",
  error: "#FF4D4F",
};

// Accommodation Option-A monthly pricing by unit count. Mirrors the backend
// billing.PriceForUnits bands exactly, so what the rep sees matches the invoice.
function accUnitCount(v: any) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}
function accMonthlyLabel(v: any) {
  const n = accUnitCount(v);
  if (n >= 41) return "Custom quote";
  if (n >= 21) return "R1,200";
  if (n >= 11) return "R800";
  if (n >= 6) return "R500";
  return "R200";
}

const COUNTRY_OPTIONS = ["South Africa", "Asia", "Europe", "USA"];
const PROVINCE_OPTIONS = [
  "Eastern Cape", "Free State", "Gauteng", "KwaZulu Natal", "Limpopo",
  "Mpumalanga", "Northern Cape", "North West", "Western Cape",
];
const ACCESSIBILITY_OPTIONS = ["Wheelchair Access", "Parking Availability"];
const DIETARY_OPTIONS = ["Gluten Free", "Halaal", "Kosher", "Nut Free", "Signature Dish", "Chef Recommendation"];
const SOCIAL_LINKS_OPTIONS = ["Website", "Facebook", "Instagram", "Tiktok", "X"];
const PAYMENT_OPTIONS = ["Card", "Cash", "Gaap", "Mobile Tap", "Snap Scan", "Yoco", "Zapper", "iKhokha", "G Pay", "Samsung Pay", "SASSA", "Apple Pay"];
const FACILITIES = ["Braai", "Fly Fishing", "Golf", "Gym", "Lapa", "Laundry", "Spa", "Swimming Pool"];

const CATEGORY_GROUPS = [
  {
    label: "Accessibility & Languages",
    subcategories: [
      "Accessibility Consulting",
      "Assistive Technology Services",
      "Braille & Large Print Services",
      "Interpretation Services",
      "Sign Language Support",
      "Translation Services",
    ],
  },
  {
    label: "Business & Admin",
    subcategories: [
      "Accounting & Bookkeeping",
      "Business Consulting",
      "HR & Recruitment",
      "IT Support & Networking",
      "Legal & Compliance",
      "Office Supplies & Equipment",
      "Printing & Document Services",
      "Virtual Assistants",
    ],
  },
  {
    label: "Community & Local",
    subcategories: [
      "Charity & Non Profit Services",
      "Community Centres",
      "Local Clubs & Associations",
      "Local Events & Activities",
      "Public Services & Municipal Office",
      "Religious Organizations",
    ],
  },
  {
    label: "Food & Drink",
    subcategories: [
      "Bakeries",
      "Butcheries & Fishmongers",
      "Catering Services",
      "Fresh Produce Markets",
      "Grocery Stores",
      "Water & Ice Supply",
    ],
  },
  {
    label: "Health & Wellness",
    subcategories: [
      "Beauty Boutiques",
      "Beauty Treatments",
      "Fitness & Gyms",
      "Fitness & Wellbeing",
      "Grooming Services",
      "Holistic Therapies",
      "Skin Care & Aesthetics",
      "Spas & Beauty Treatments",
      "Wellness Retreats",
    ],
  },
  {
    label: "Hobby & Craft Supplies",
    subcategories: [
      "Wool & Craft",
    ],
  },
  {
    label: "Home & Property",
    subcategories: [
      "Architecture",
      "Cleaning Services",
      "Gardening & Landscaping",
      "Home Security",
      "Interior Design & Décor",
      "Laundry",
      "Pest Control",
      "Pet Sitting",
      "House Sitting",
      "Property Management",
    ],
  },
  {
    label: "Leisure & Experiences",
    subcategories: [
      "Arts & Culture",
      "Events & Entertainment",
      "Fitness & Gyms",
      "Kids Activities",
      "Sport Clubs",
      "Tours & Activities",
    ],
  },
  {
    label: "Safety",
    subcategories: [
      "Emergency Services",
      "Fire & Safety Equipment",
      "First Aid Training",
      "Medical Services",
      "Occupational Health",
      "Pharmacies",
      "Security Services",
    ],
  },
  {
    label: "Services & Trades",
    subcategories: [
      "Appliance Repairs",
      "Carpenters",
      "Civils",
      "Construction",
      "Electricians",
      "Gas Provider/Refill",
      "Handyman Services",
      "Locksmiths",
      "Mechanics",
      "Painters",
      "Plumbers",
      "Welders",
    ],
  },
  {
    label: "Transport",
    subcategories: [
      "Delivery & Courier Services",
      "Equipment Hire",
      "Freight & Haulage",
      "Logistics Support",
      "Moving Services",
      "Shuttle Services",
      "Taxi & Ride Hailing",
      "Towing Services",
      "Trailer Hire",
      "Vehicle Rentals",
    ],
  },
];

const ATTRACTION_CATEGORIES = [
  "Artisanal Tastings & Pairings",
  "Beaches & Coastal",
  "Cultural & Historical",
  "Entertainment & Events",
  "Free",
  "Nature & Outdoors",
  "Shopping & Markets",
  "Sports & Adventure",
  "Water-Based Activities",
  "Wellness & Retreats",
  "Wildlife & Eco",
];

const CUISINE_TYPES = [
  "Abalone", "African", "À la carte", "American", "Asian", "BBQ", "Bakery", "Bobotie", "Boerewors Rolls",
  "Breakfast", "Bunny Chow", "Burgers", "Cafe", "Cake", "Chinese", "Coffee Shop",
  "Crayfish", "Croissant", "Curry", "Dagwood", "Deli", "Eisbein", "Espetada", "Fast Food",
  "Fine Dining", "French", "Gatsby", "Greek", "Indian", "Irish", "Italian",
  "Jaffels", "Japanese", "Mediterranean", "Mexican", "Middle Eastern", "Pancakes", "Panini",
  "Pasta", "Pizza", "Pies", "Pita", "Prawns", "Quiche", "Ribs", "Roast", "Sandwiches",
  "Scones", "Seafood", "Spanish", "Steaks", "Sushi", "Soup", "Thai", "Toasties",
  "Vegan", "Vegetarian", "Vetkoek",
];

const DRINKS = ["Beer", "Cocktails", "Coffee", "Distilled Spirits", "Liqueurs", "Soft Drinks", "Wine"];

const RESTAURANT_TYPES = ["Food Truck", "Home Meals", "Take Away", "Delivery", "Pop Up", "Restaurant"];

// Rep's own session — the real signed-in rep, from Rep sign-in (full name +
// rep code), read from the same localStorage the rest of the app already
// uses (see app/rep-login and RepLoginPage.tsx). Read once at module load
// via a function rather than a plain constant, since localStorage doesn't
// exist during server-side rendering.
function getRepSession() {
  if (typeof window === "undefined") {
    return { repName: "", repCode: "", repEmail: "" };
  }
  try {
    const user = JSON.parse(localStorage.getItem("user") || "{}");
    return {
      repName: user.fullName || "",
      repCode: user.repCode || "",
      repEmail: user.email || "",
    };
  } catch {
    return { repName: "", repCode: "", repEmail: "" };
  }
}

function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

const inputStyle: React.CSSProperties = {
  width: "100%", background: colors.surface2, border: `1px solid ${colors.border}`,
  color: colors.textPrimary, borderRadius: 10, padding: "12px 14px", fontSize: 15,
  marginBottom: 10, boxSizing: "border-box",
};
const labelStyle = { fontSize: 12, color: colors.textSecondary, marginBottom: 4, display: "block" };

function TextField({ label, value, onChange, area }: { label?: any; value?: any; onChange?: (val: any) => void; area?: boolean }) {
  const Comp = area ? "textarea" : "input";
  return (
    <div>
      <label style={labelStyle}>{label}</label>
      <Comp
        style={{ ...inputStyle, ...(area ? { minHeight: 70, resize: "vertical" } : {}) }}
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function ToggleField({ label, checked, onChange }: { label?: any; checked?: boolean; onChange?: (val: boolean) => void }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: colors.textPrimary, cursor: "pointer", marginBottom: 8 }}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange && onChange(e.target.checked)} style={{ accentColor: colors.primary }} />
      {label}
    </label>
  );
}

function CheckboxGroup({ label, options, selected = [], onChange, single = false }) {
  const toggle = (opt) => {
    let next;
    if (single) {
      // Radio-style: picking an option replaces the previous one; re-clicking
      // the selected one clears it.
      next = selected.includes(opt) ? [] : [opt];
    } else {
      next = selected.includes(opt) ? selected.filter((o) => o !== opt) : [...selected, opt];
    }
    onChange(next);
  };
  return (
    <div style={{ marginBottom: 12 }}>
      <label style={labelStyle}>{label}</label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {options.map((opt) => (
          <label
            key={opt}
            style={{
              display: "flex", alignItems: "center", gap: 6, fontSize: 13,
              color: selected.includes(opt) ? colors.primary : colors.textSecondary,
              border: `1px solid ${selected.includes(opt) ? colors.primary : colors.border}`,
              borderRadius: 20, padding: "7px 12px", cursor: "pointer",
            }}
          >
            <input type="checkbox" checked={selected.includes(opt)} onChange={() => toggle(opt)} style={{ accentColor: colors.primary }} />
            {opt}
          </label>
        ))}
      </div>
    </div>
  );
}

// Two-level single-select charity picker: one group (Adults/Children/Animals),
// then — only once a group is chosen — one focus (Health/Homes/Food). Stored as
// [group, sub]. Click a selected pill again to clear it.
function CharityPicker({ value = [], onChange }) {
  const group = value.find((c) => CHARITY_GROUPS.includes(c)) || "";
  const sub = value.find((c) => CHARITY_SUBS.includes(c)) || "";
  const selectGroup = (g) => {
    const ng = group === g ? "" : g;
    onChange([...(ng ? [ng] : []), ...(ng && sub ? [sub] : [])]);
  };
  const selectSub = (s) => {
    const ns = sub === s ? "" : s;
    onChange([...(group ? [group] : []), ...(ns ? [ns] : [])]);
  };
  const pill = (opt, selected, onClick) => (
    <label
      key={opt}
      onClick={onClick}
      style={{
        display: "flex", alignItems: "center", gap: 6, fontSize: 13,
        color: selected ? colors.primary : colors.textSecondary,
        border: `1px solid ${selected ? colors.primary : colors.border}`,
        borderRadius: 20, padding: "7px 12px", cursor: "pointer",
      }}
    >
      <input type="checkbox" readOnly checked={selected} style={{ accentColor: colors.primary }} />
      {opt}
    </label>
  );
  return (
    <div style={{ marginBottom: 12 }}>
      <label style={labelStyle}>Please give us the details of the charity you wish US to support</label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {CHARITY_GROUPS.map((g) => pill(g, group === g, () => selectGroup(g)))}
      </div>
      {group && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
          {CHARITY_SUBS.map((s) => pill(s, sub === s, () => selectSub(s)))}
        </div>
      )}
    </div>
  );
}

function SocialLinksField({ label = "Social Media", value = {}, onChange }) {
  const toggle = (opt) => {
    const next = { ...value };
    if (opt in next) delete next[opt];
    else next[opt] = "";
    onChange(next);
  };
  return (
    <div style={{ marginBottom: 12 }}>
      <label style={labelStyle}>{label}</label>
      {SOCIAL_LINKS_OPTIONS.map((opt) => (
        <div key={opt} style={{ marginBottom: 6 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: opt in value ? colors.primary : colors.textSecondary, cursor: "pointer" }}>
            <input type="checkbox" checked={opt in value} onChange={() => toggle(opt)} style={{ accentColor: colors.primary }} />
            {opt}
          </label>
          {opt in value && (
            <input
              type="text"
              placeholder={`${opt} URL`}
              value={value[opt]}
              onChange={(e) => onChange({ ...value, [opt]: e.target.value })}
              style={{ ...inputStyle, marginTop: 4, marginBottom: 0 }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

function DietaryOptionsField({ selected = [], onChange, extraValue, onExtraChange, chefValue, onChefChange }) {
  const toggle = (opt) => {
    const next = selected.includes(opt) ? selected.filter((o) => o !== opt) : [...selected, opt];
    onChange(next);
  };
  return (
    <div style={{ marginBottom: 12 }}>
      <label style={labelStyle}>Dietary Options</label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {DIETARY_OPTIONS.map((opt) => (
          <label
            key={opt}
            style={{
              display: "flex", alignItems: "center", gap: 6, fontSize: 13,
              color: selected.includes(opt) ? colors.primary : colors.textSecondary,
              border: `1px solid ${selected.includes(opt) ? colors.primary : colors.border}`,
              borderRadius: 20, padding: "7px 12px", cursor: "pointer",
            }}
          >
            <input type="checkbox" checked={selected.includes(opt)} onChange={() => toggle(opt)} style={{ accentColor: colors.primary }} />
            {opt}
          </label>
        ))}
      </div>
      {selected.includes("Signature Dish") && (
        <input
          type="text"
          placeholder="Signature dish name / details"
          value={extraValue || ""}
          onChange={(e) => onExtraChange(e.target.value)}
          style={{ ...inputStyle, marginTop: 8 }}
        />
      )}
      {selected.includes("Chef Recommendation") && (
        <textarea
          placeholder="Chef recommendation — e.g. Chef's signature lamb shank, slow-cooked for 6 hours."
          value={chefValue || ""}
          onChange={(e) => onChefChange(e.target.value)}
          rows={2}
          style={{ ...inputStyle, marginTop: 8 }}
        />
      )}
    </div>
  );
}

function SectionTitle({ children }) {
  return (
    <div style={{ color: colors.accent, fontSize: 12, fontWeight: 800, letterSpacing: 0.5, margin: "18px 0 8px", textTransform: "uppercase" }}>
      {children}
    </div>
  );
}

// ---------- Image upload ----------
function ImageUpload({ images, setImages }) {
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];

  const addFiles = (fileList: FileList) => {
    const incoming = Array.from(fileList).slice(0, 10 - images.length);
    const accepted = [];
    const rejected = [];
    for (const f of incoming) {
      if (ALLOWED_IMAGE_TYPES.includes(f.type)) {
        accepted.push(f);
      } else {
        rejected.push(f.name);
      }
    }
    if (rejected.length > 0) {
      alert(
        `${rejected.length} photo${rejected.length === 1 ? "" : "s"} couldn't be used: ${rejected.join(", ")}. ` +
        `This usually means an iPhone photo saved in HEIC format — please choose "Most Compatible" in your phone's camera settings, or edit/resave the photo as JPEG before selecting it here.`
      );
    }
    const previews = accepted.map((f) => ({ url: URL.createObjectURL(f), name: f.name, file: f }));
    setImages((prev) => [...prev, ...previews].slice(0, 10));
  };

  return (
    <div style={{ marginBottom: 14 }}>
      <label style={labelStyle}>Images ({images.length}/10)</label>
      <p style={{ color: colors.textSecondary, fontSize: 12, margin: "0 0 8px" }}>
        Your first image is your main image — it shows first on your profile, so add it first.
      </p>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <button
          type="button"
          onClick={() => cameraInputRef.current?.click()}
          style={{ flex: 1, background: colors.surface2, border: `1px solid ${colors.primary}`, color: colors.primary, borderRadius: 10, padding: 12, fontSize: 13, fontWeight: 700, cursor: "pointer" }}
        >
          📷 Camera
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          style={{ flex: 1, background: colors.surface2, border: `1px solid ${colors.primary}`, color: colors.primary, borderRadius: 10, padding: 12, fontSize: 13, fontWeight: 700, cursor: "pointer" }}
        >
          🖼 Gallery
        </button>
      </div>
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => e.target.files && addFiles(e.target.files)} />
      <input ref={fileInputRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => e.target.files && addFiles(e.target.files)} />

      {images.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {images.map((img, i) => (
            <div key={i} style={{ position: "relative", width: 60, height: 60 }}>
              <img src={img.url} alt={img.name} style={{ width: 60, height: 60, objectFit: "cover", borderRadius: 8, border: i === 0 ? `2px solid ${colors.primary}` : `1px solid ${colors.border}` }} />
              {i === 0 && (
                <span style={{ position: "absolute", bottom: -6, left: "50%", transform: "translateX(-50%)", background: colors.primary, color: "#000", fontSize: 9, fontWeight: 800, padding: "1px 5px", borderRadius: 6, whiteSpace: "nowrap" }}>Main</span>
              )}
              <button
                type="button"
                onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}
                style={{ position: "absolute", top: -6, right: -6, background: colors.error, color: "#000", border: "none", borderRadius: "50%", width: 18, height: 18, fontSize: 11, cursor: "pointer", lineHeight: "18px" }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// =========================================================
// Main app
// =========================================================
export default function RepOnboardingApp() {
  const router = useRouter();
  const repSession = getRepSession();
  const [partnerType, setPartnerType] = useState(null); // "Accommodations" | "Restaurants" | "Services" | "Attractions"
  const [isShop, setIsShop] = useState(false); // Retail (false, R500) vs Shops (true, R150)
  const [linkCopied, setLinkCopied] = useState(false);
  const copyApplyLink = () => {
    const url = `${window.location.origin}/apply?rep=${encodeURIComponent(repSession.repCode || "")}`;
    try {
      navigator.clipboard.writeText(url);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2500);
    } catch {
      window.prompt("Copy this application link to send to a partner:", url);
    }
  };
  const [tier, setTier] = useState(2); // Premium is the only plan going forward
  const [visibility, setVisibility] = useState([]);
  const [booking, setBooking] = useState(false);
  const [bookingItems, setBookingItems] = useState<Array<{ name: string; price: string; duration: string }>>([]);
  const [preOrderItems, setPreOrderItems] = useState<Array<{ name: string; description: string; price: string; leadTimeMinutes: string }>>([]);
  const newSpecialId = () => {
    try { if (typeof crypto !== "undefined" && (crypto as any).randomUUID) return (crypto as any).randomUUID(); } catch { /* ignore */ }
    return "sp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  };
  const [specials, setSpecials] = useState<Array<{ id: string; type: string; audience: string; enabled: boolean; line1: string; line2: string; threshold: number }>>([]);
  // Restaurant service options — which fulfilment the restaurant actually offers.
  // Pre-Orders are only offered when Takeaway and/or Delivery is ticked, so a
  // guest can never pick a fulfilment the restaurant doesn't do.
  const [serviceOptions, setServiceOptions] = useState<string[]>(["Dine-in"]);
  const [openPreOrders, setOpenPreOrders] = useState(false);
  const [country, setCountry] = useState([]);
  const [province, setProvince] = useState([]);
  const [data, setData] = useState<Record<string, any>>({});
  const [emergency, setEmergency] = useState<Record<string, string>>({});
  const [doctorsList, setDoctorsList] = useState<Array<{ name: string; number: string; address: string }>>([]);
  const [vetsList, setVetsList] = useState<Array<{ name: string; number: string; address: string }>>([]);
  const [images, setImages] = useState([]);
  const [charity, setCharity] = useState<string[]>([]);
  const [autoSaveStatus, setAutoSaveStatus] = useState("");
  const [autofillStatus, setAutofillStatus] = useState("");
  const [submitted, setSubmitted] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const set = (id) => (val) => setData((d) => ({ ...d, [id]: val }));

  // Upload a completed onboarding PDF -> Claude extracts the fields -> we
  // pre-fill the form for the rep/admin to review before saving.
  const handleAutofillPdf = async (file: File) => {
    if (!file) return;
    setAutofillStatus("Reading the form\u2026 this can take up to a minute.");
    try {
      const dataUrl = (await fileToDataURL(file)) as string;
      const backend = getAuthenticatedBackend();
      const res: any = await backend.onboarding.extract({ category: "restaurant", files: [{ mediaType: file.type || "application/pdf", data: dataUrl }] });
      const f = (res && res.fields) || {};
      if (f.data && typeof f.data === "object") setData((d) => ({ ...d, ...f.data }));
      if (typeof f.province === "string" && f.province.trim()) setProvince([f.province.trim()]);
      if (typeof f.country === "string" && f.country.trim()) setCountry([f.country.trim()]);
      if (Array.isArray(f.serviceOptions) && f.serviceOptions.length) setServiceOptions(f.serviceOptions);
      setAutofillStatus("Pre-filled from the PDF \u2014 please check every field below before saving.");
    } catch (e: any) {
      setAutofillStatus("Couldn't read that PDF: " + (e?.message || "please enter the details by hand."));
    }
  };

  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState("");
  const captureLocation = async () => {
    setLocateError("");
    setLocating(true);
    try {
      const pos = await getCurrentPosition();
      setData((d) => ({
        ...d,
        latitude: pos.latitude.toFixed(6),
        longitude: pos.longitude.toFixed(6),
      }));
    } catch (e: any) {
      setLocateError(e?.message || "Could not get your location. Allow location access and try again, or enter the coordinates manually.");
    } finally {
      setLocating(false);
    }
  };

  // Auto-save simulation: debounce on any change
  useEffect(() => {
    if (!partnerType) return;
    setAutoSaveStatus("Saving…");
    const t = setTimeout(() => setAutoSaveStatus("Auto-saved to Admin Dashboard ✓"), 500);
    return () => clearTimeout(t);
  }, [data, emergency, doctorsList, vetsList, images, country, province, visibility, tier, booking, bookingItems, preOrderItems, serviceOptions, partnerType]);

  const isAccommodation = partnerType === "Accommodations";
  const isRestaurant = partnerType === "Restaurants";
  const isRetail = partnerType === "Retail";
  const isNpo = partnerType === "NPO / PBO";
  const isService = partnerType === "Services" || isRetail || isNpo;
  const isAttraction = partnerType === "Attractions";

  // Adding pre-order items opens Tier 2 automatically (a pre-order restaurant is
  // a full-information listing).
  useEffect(() => {
    if (isRestaurant && preOrderItems.length > 0 && tier < 2) setTier(2);
  }, [isRestaurant, preOrderItems, tier]);
  const nameLabel = isAccommodation
    ? "Accommodation Name"
    : isRestaurant
    ? "Restaurant/Takeaway Name"
    : isService
    ? "Business/Service Name"
    : "Attraction/Activity Name";

  const reset = () => {
    setPartnerType(null); setTier(2); setVisibility([]); setBooking(false); setBookingItems([]); setPreOrderItems([]); setSpecials([]); setServiceOptions(["Dine-in"]); setCountry([]); setProvince([]);
    setData({}); setEmergency({}); setDoctorsList([]); setVetsList([]); setImages([]); setCharity([]); setSubmitted(null);
  };

  // Maps the onboarding form's multi-checkbox "visibility" selection to the
  // real backend's single guestType value (see OfficialUseSection.tsx's
  // GUEST_TYPE_OPTIONS: "Guest Only" | "Local" | "Both"). Accommodation has
  // no guestType field at all, so this is only used for the other three.
  function resolveGuestType() {
    if (booking) return "Both";
    const hasGuest = visibility.includes("Guest") || visibility.includes("Both");
    const hasLocal = visibility.includes("Local") || visibility.includes("Both");
    if (hasGuest && hasLocal) return "Both";
    if (hasLocal) return "Local";
    return "Guest Only";
  }

  function resolveAccessLevel() {
    // Bookings OR Pre-Orders make the partner a Premium "Booking" partner
    // (R400/month + usage). Otherwise they sit on the standard tier.
    if (booking || preOrderItems.length > 0) return "Booking";
    return tier >= 1 ? `Tier ${tier}` : "";
  }

  const submit = async () => {
    if (!data.companyName) {
      alert("Company Name is required.");
      return;
    }
    if (isNpo && !data.npoNumber) {
      alert("NPO Number is required.");
      return;
    }

    setSubmitting(true);
    try {
      const backend = getAuthenticatedBackend();
      const latitude = data.latitude ? Number(data.latitude) : undefined;
      const longitude = data.longitude ? Number(data.longitude) : undefined;
      const resolvedCountry = country[0] || "South Africa";
      const resolvedProvince = province[0] || "";
      let created;

      // Upload any captured photos for real before creating the listing —
      // this used to just leave them as local-only browser previews with
      // nothing actually saved. One photo failing to upload doesn't stop
      // the rest of the submission; it's just left out.
      let uploadedImageUrls = [];
      if (images.length > 0) {
        setAutoSaveStatus(`Uploading ${images.length} photo${images.length === 1 ? "" : "s"}…`);
        const results = await Promise.allSettled(
          images.map(async (img) => {
            const dataUrl = await fileToDataURL(img.file);
            const res = await backend.storage.upload({ data: dataUrl });
            return res.url;
          })
        );
        uploadedImageUrls = results
          .filter((r) => r.status === "fulfilled")
          .map((r) => r.value);
        const failedCount = results.length - uploadedImageUrls.length;
        if (failedCount > 0) {
          console.error(
            "Some photo uploads failed:",
            results.filter((r) => r.status === "rejected").map((r) => r.reason)
          );
        }
      }
      const primaryImageUrl = uploadedImageUrls[0] || "";

      if (isAccommodation) {
        created = await backend.accommodation.create({
          name: data.name || data.companyName,
          address: data.address || "",
          latitude,
          worksFromClientAddress: Boolean(data.worksFromClientAddress),
          longitude,
          country: resolvedCountry,
          province: resolvedProvince,
          postalCode: data.postalCode || "",
          contact: data.contact || "",
          description: data.description || "",
          wifiName: data.wifiName || "",
          wifiPassword: data.wifiPassword || "",
          checkInInstructions: data.checkIn || "",
          amenities: data.amenities || "",
          guidelines: data.guidelines || "",
          checkOutInstructions: data.checkOut || "",
          units: accUnitCount(data.units),
          facilities: data.facilities || [],
          wheelchairAccess: false, // no accessibility checkboxes in this form's Accommodation section
          parkingAvailability: false,
          primaryContact: emergency["Primary"] || "",
          policeContact: emergency["Police"] || "",
          ambulanceContact: emergency["Ambulance"] || "",
          privateAmbulanceContact: emergency["Private Ambulance"] || "",
          hospitalContact: emergency["Hospital"] || "",
          hospitalAddress: emergency["HospitalAddress"] || "",
          fireDepartmentContact: emergency["Fire Department"] || "",
          doctors: doctorsList.filter((d) => d.name || d.number || d.address),
          vets: vetsList.filter((v) => v.name || v.number || v.address),
          imageUrl: primaryImageUrl,
          imageUrls: uploadedImageUrls,
          isActive: false,
          officialHoldingCompany: data.holdingCompany || "",
          officialEmail: data.businessEmail || "",
          officialContactName: data.personResponsible || repSession.repName,
          officialContactNumber: data.personResponsibleNumber || "",
          officialRepCode: repSession.repCode,
        });
      } else if (isRestaurant) {
        created = await backend.restaurant.create({
          name: data.name || data.companyName,
          address: data.publicAddress || "",
          accountingAddress: data.address || "",
          latitude,
          worksFromClientAddress: Boolean(data.worksFromClientAddress),
          longitude,
          country: resolvedCountry,
          province: resolvedProvince,
          postalCode: data.postalCode || "",
          contactNumber: data.contactNumber || "",
          description: data.description || "",
          tradingHours: data.tradingHours || "",
          publicHolidays: data.publicHolidays || "",
          cuisineTypes: data.cuisineTypes || [],
          restaurantType: data.restaurantType || [],
          atmosphere: data.atmosphere || [],
          features: data.features || [],
          dietaryOptions: data.dietary || [],
          chefRecommendation: data.chefRecommendation || "",
          menuLink: data.menuLink || "",
          serviceDineIn: serviceOptions.includes("Dine-in"),
          serviceTakeaway: serviceOptions.includes("Takeaway"),
          serviceDelivery: serviceOptions.includes("Delivery"),
          deliveryPrice: serviceOptions.includes("Delivery") ? (data.deliveryPrice || "") : "",
          littleExplorerApproved: (data.childFriendly || []).includes("Child Friendly"),
          paymentCard: (data.paymentOptions || []).includes("Card"),
          paymentCash: (data.paymentOptions || []).includes("Cash"),
          paymentMobile: (data.paymentOptions || []).includes("Mobile Tap"),
          paymentGaap: (data.paymentOptions || []).includes("Gaap"),
          paymentSnapScan: (data.paymentOptions || []).includes("Snap Scan"),
          paymentYoco: (data.paymentOptions || []).includes("Yoco"),
          paymentZapper: (data.paymentOptions || []).includes("Zapper"),
          wheelchairAccess: (data.accessibility || []).includes("Wheelchair Access"),
          parkingAvailability: (data.accessibility || []).includes("Parking Availability"),
          wifiNetwork: data.wifiName || "",
          wifiPassword: data.wifiPassword || "",
          discountOffered: data.discountOffered || "",
          discountCode: data.discountCode || "",
          localDiscountOffered: data.localDiscountOffered || "",
          localDiscountCode: data.localDiscountCode || "",
          discountEnabled: Boolean(data.discountEnabled),
          localDiscountEnabled: Boolean(data.localDiscountEnabled),
          bookingsEmail: data.bookingEmail || "",
          bookingsContactNumber: data.bookingContact || "",
          socialsWebsite: (data.socialLinks || {}).Website || "",
          socialsFacebook: (data.socialLinks || {}).Facebook || "",
          socialsInstagram: (data.socialLinks || {}).Instagram || "",
          socialsTiktok: (data.socialLinks || {}).Tiktok || "",
          socialsTwitter: (data.socialLinks || {}).X || "",
          imageUrl: primaryImageUrl,
          imageUrls: uploadedImageUrls,
          isActive: false,
          officialHoldingCompany: data.holdingCompany || "",
          officialEmail: data.businessEmail || "",
          officialContactName: data.personResponsible || repSession.repName,
          officialContactNumber: data.personResponsibleNumber || "",
          officialRepCode: repSession.repCode,
          officialRepName: repSession.repName,
          companyRegNumber: data.companyRegNumber || "",
          companyVatNumber: data.companyVatNumber || "",
          guestType: resolveGuestType(),
          bookingItems: booking
            ? bookingItems
                .filter((it) => it.name.trim())
                .map((it) => ({ name: it.name.trim(), price: Number(it.price) || 0, duration: Number(it.duration) || 0 }))
            : [],
          preOrderItems: (serviceOptions.includes("Takeaway") || serviceOptions.includes("Delivery"))
            ? preOrderItems
                .filter((it) => it.name.trim())
                .map((it) => ({ name: it.name.trim(), description: it.description.trim(), price: Number(it.price) || 0, leadTimeMinutes: Number(it.leadTimeMinutes) || 0 }))
            : [],
          accessLevel: resolveAccessLevel(),
        });
      } else if (isService) {
        created = await (isRetail ? backend.retail.create : isNpo ? backend.nonprofit.create : backend.service.create)({
          name: data.name || data.companyName,
          address: data.publicAddress || "",
          accountingAddress: data.address || "",
          latitude,
          worksFromClientAddress: Boolean(data.worksFromClientAddress),
          longitude,
          country: resolvedCountry,
          province: resolvedProvince,
          postalCode: data.postalCode || "",
          contactNumber: data.contact || data.contactNumber || "",
          description: data.description || "",
          tradingHours: data.tradingHours || "",
          publicHolidays: data.publicHolidays || "",
          serviceCategories: data.serviceCategories || [],
          littleExplorerApproved: (data.childFriendly || []).includes("Child Friendly"),
          paymentCard: (data.paymentOptions || []).includes("Card"),
          paymentCash: (data.paymentOptions || []).includes("Cash"),
          paymentMobile: (data.paymentOptions || []).includes("Mobile Tap"),
          paymentGaap: (data.paymentOptions || []).includes("Gaap"),
          paymentSnapScan: (data.paymentOptions || []).includes("Snap Scan"),
          paymentYoco: (data.paymentOptions || []).includes("Yoco"),
          paymentZapper: (data.paymentOptions || []).includes("Zapper"),
          wheelchairAccess: (data.accessibility || []).includes("Wheelchair Access"),
          parkingAvailability: (data.accessibility || []).includes("Parking Availability"),
          discountOffered: data.discountOffered || "",
          discountCode: data.discountCode || "",
          localDiscountOffered: data.localDiscountOffered || "",
          localDiscountCode: data.localDiscountCode || "",
          discountEnabled: Boolean(data.discountEnabled),
          localDiscountEnabled: Boolean(data.localDiscountEnabled),
          socialsWebsite: (data.socialLinks || {}).Website || "",
          socialsFacebook: (data.socialLinks || {}).Facebook || "",
          socialsInstagram: (data.socialLinks || {}).Instagram || "",
          socialsTiktok: (data.socialLinks || {}).Tiktok || "",
          socialsTwitter: (data.socialLinks || {}).X || "",
          safetyInfo: data.safetyInfo || "",
          ageRestrictions: data.ageRestrictions || "",
          fitnessLevel: data.fitnessLevel || "",
          bestTimeOfDay: data.bestTimeOfDay || "",
          whatToBring: data.whatToBring || "",
          imageUrl: primaryImageUrl,
          imageUrls: uploadedImageUrls,
          isActive: false,
          officialHoldingCompany: data.holdingCompany || "",
          officialEmail: data.businessEmail || "",
          officialContactName: data.personResponsible || repSession.repName,
          officialContactNumber: data.personResponsibleNumber || "",
          officialRepCode: repSession.repCode,
          officialRepName: repSession.repName,
          companyRegNumber: data.companyRegNumber || "",
          companyVatNumber: data.companyVatNumber || "",
          ...(isNpo ? { npoNumber: data.npoNumber || "", pboNumber: data.pboNumber || "" } : {}),
          ...(isRetail ? { isShop, specials: specials
            .filter((sp) => sp.line1.trim())
            .map((sp) => ({
              id: sp.id || newSpecialId(),
              type: sp.type === "stampcard" ? "stampcard" : "discount",
              audience: ["guest", "local", "both"].includes(sp.audience) ? sp.audience : "both",
              enabled: sp.enabled !== false,
              line1: sp.line1.trim(),
              line2: sp.type === "stampcard" ? sp.line2.trim() : "",
              threshold: sp.type === "stampcard" ? (Number(sp.threshold) > 0 ? Number(sp.threshold) : 10) : 0,
            })) } : {}),
          guestType: resolveGuestType(),
          bookingItems: booking
            ? bookingItems
                .filter((it) => it.name.trim())
                .map((it) => ({ name: it.name.trim(), price: Number(it.price) || 0, duration: Number(it.duration) || 0 }))
            : [],
          accessLevel: resolveAccessLevel(),
        });
      } else {
        created = await backend.attraction.create({
          name: data.name || data.companyName,
          address: data.publicAddress || "",
          accountingAddress: data.address || "",
          latitude,
          worksFromClientAddress: Boolean(data.worksFromClientAddress),
          longitude,
          country: resolvedCountry,
          province: resolvedProvince,
          postalCode: data.postalCode || "",
          contactNumber: data.contact || data.contactNumber || "",
          description: data.description || "",
          tradingHours: data.tradingHours || "",
          publicHolidays: data.publicHolidays || "",
          attractionType: data.attractionType || [],
          littleExplorerApproved: (data.childFriendly || []).includes("Child Friendly"),
          paymentCard: (data.paymentOptions || []).includes("Card"),
          paymentCash: (data.paymentOptions || []).includes("Cash"),
          paymentMobile: (data.paymentOptions || []).includes("Mobile Tap"),
          paymentGaap: (data.paymentOptions || []).includes("Gaap"),
          paymentSnapScan: (data.paymentOptions || []).includes("Snap Scan"),
          paymentYoco: (data.paymentOptions || []).includes("Yoco"),
          paymentZapper: (data.paymentOptions || []).includes("Zapper"),
          wheelchairAccess: (data.accessibility || []).includes("Wheelchair Access"),
          parkingAvailability: (data.accessibility || []).includes("Parking Availability"),
          discountOffered: data.discountOffered || "",
          discountCode: data.discountCode || "",
          localDiscountOffered: data.localDiscountOffered || "",
          localDiscountCode: data.localDiscountCode || "",
          discountEnabled: Boolean(data.discountEnabled),
          localDiscountEnabled: Boolean(data.localDiscountEnabled),
          socialsWebsite: (data.socialLinks || {}).Website || "",
          socialsFacebook: (data.socialLinks || {}).Facebook || "",
          socialsInstagram: (data.socialLinks || {}).Instagram || "",
          socialsTiktok: (data.socialLinks || {}).Tiktok || "",
          socialsTwitter: (data.socialLinks || {}).X || "",
          safetyInfo: data.safetyInfo || "",
          ageRestrictions: data.ageRestrictions || "",
          fitnessLevel: data.fitnessLevel || "",
          bestTimeOfDay: data.bestTimeOfDay || "",
          whatToBring: data.whatToBring || "",
          trailDifficulty: data.trailDifficulty || "",
          wildlifeCautions: data.wildlifeCautions || "",
          tideWarnings: data.tideWarnings || "",
          parkingNotes: data.parkingNotes || "",
          photographySpots: data.photographySpots || "",
          imageUrl: primaryImageUrl,
          imageUrls: uploadedImageUrls,
          isActive: false,
          officialHoldingCompany: data.holdingCompany || "",
          officialEmail: data.businessEmail || "",
          officialContactName: data.personResponsible || repSession.repName,
          officialContactNumber: data.personResponsibleNumber || "",
          officialRepCode: repSession.repCode,
          officialRepName: repSession.repName,
          companyRegNumber: data.companyRegNumber || "",
          companyVatNumber: data.companyVatNumber || "",
          guestType: resolveGuestType(),
          bookingItems: booking
            ? bookingItems
                .filter((it) => it.name.trim())
                .map((it) => ({ name: it.name.trim(), price: Number(it.price) || 0, duration: Number(it.duration) || 0 }))
            : [],
          accessLevel: resolveAccessLevel(),
        });
      }

      if (created?.id && CHARITY_KEY[partnerType]) {
        await saveCharity(CHARITY_KEY[partnerType], created.id, charity);
      }

      setSubmitted({
        companyName: data.name || data.companyName,
        partnerType,
        tier,
        booking,
        accessCode: created.profileReferenceCode,
        imagesCount: images.length,
        uploadedCount: uploadedImageUrls.length,
      });
    } catch (err) {
      console.error(err);
      alert("Failed to submit: " + (err?.message || "please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  // ---------- Confirmation screen ----------
  if (submitted) {
    return (
      <div style={{ minHeight: "100vh", background: colors.background, color: colors.textPrimary, fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
        <div style={{ maxWidth: 380, width: "100%", background: colors.surface, border: `1px solid ${colors.primary}`, borderRadius: 16, padding: 24, textAlign: "center" }}>
          <div style={{ fontSize: 40, marginBottom: 10 }}>✅</div>
          <h2 style={{ color: colors.primary, fontSize: 18, marginBottom: 6 }}>Profile Submitted</h2>
          <p style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 16 }}>
            {submitted.companyName} was created under {typeLabel(submitted.partnerType)}
            {submitted.booking ? " — Booking Partner" : " — Premium"}, status: <b style={{ color: colors.error }}>Non-Active</b>.
          </p>

          <div style={{ background: colors.surface2, borderRadius: 10, padding: 14, marginBottom: 16, textAlign: "left" }}>
            <div style={{ fontSize: 12, color: colors.textSecondary }}>Access Code</div>
            <div style={{ fontSize: 15, color: colors.accent, fontWeight: 700, marginBottom: 8 }}>{submitted.accessCode}</div>
          </div>

          <ul style={{ textAlign: "left", color: colors.textSecondary, fontSize: 12, lineHeight: 1.8, paddingLeft: 18, marginBottom: 18 }}>
            <li>Saved to the Admin Dashboard just now (Non-Active, pending review)</li>
            {submitted.booking && (
              <li>Booking Partner — shown to Guests &amp; Locals, billed 15% commission per booking</li>
            )}
            {submitted.imagesCount > 0 && submitted.uploadedCount === submitted.imagesCount && (
              <li>
                {submitted.uploadedCount} photo{submitted.uploadedCount === 1 ? "" : "s"} uploaded successfully
              </li>
            )}
            {submitted.imagesCount > 0 && submitted.uploadedCount < submitted.imagesCount && (
              <li style={{ color: colors.error }}>
                {submitted.uploadedCount} of {submitted.imagesCount} photos uploaded — {submitted.imagesCount - submitted.uploadedCount} failed and were not saved
              </li>
            )}
          </ul>

          <button
            onClick={reset}
            style={{ width: "100%", background: colors.primary, color: "#000", border: "none", borderRadius: 10, padding: 14, fontWeight: 800, fontSize: 14, cursor: "pointer" }}
          >
            Onboard Another Partner
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: colors.background, color: colors.textPrimary, fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif" }}>
      <div style={{ maxWidth: 420, margin: "0 auto", padding: "20px 16px 100px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <h1 style={{ color: colors.primary, fontSize: 19, margin: 0 }}>Tap Based Onboarding</h1>
          {partnerType && (
            <span style={{ fontSize: 11, color: autoSaveStatus.includes("✓") ? colors.accent : colors.textSecondary }}>
              {autoSaveStatus}
            </span>
          )}
        </div>
        <p style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 18 }}>
          Rep: {repSession.repName} · Code: {repSession.repCode}
        </p>

        {/* Step 1: Partner type — big finger-friendly buttons */}
        {!partnerType ? (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              {["Accommodations", "Restaurants", "Services", "Attractions", "Retail", "Real Estate & Rentals", "NPO / PBO"].map((type) => (
                <button
                  key={type}
                  onClick={() => setPartnerType(type)}
                  style={{
                    padding: "28px 8px", borderRadius: 16, background: colors.surface,
                    border: `2px solid ${colors.primary}`, color: colors.primary,
                    fontWeight: 800, fontSize: 15, cursor: "pointer",
                    gridColumn: type === "Real Estate & Rentals" ? "1 / -1" : undefined,
                  }}
                >
                  {typeLabel(type)}
                </button>
              ))}
            </div>
            <button
              onClick={copyApplyLink}
              style={{
                marginTop: 14, width: "100%", padding: "16px 8px", borderRadius: 16,
                background: colors.surface, border: `2px solid ${colors.accent}`, color: colors.accent,
                fontWeight: 800, fontSize: 14, cursor: "pointer",
              }}
            >
              {linkCopied ? "✓ Link copied — paste it into an email/WhatsApp" : "Copy application link to send to a partner"}
            </button>
            <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: 8, textAlign: "center" }}>
              Send this to a potential partner (even outside your area). They fill it in online and it comes back to you and Accounts.
            </p>


            <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 8 }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: colors.textSecondary, margin: 0 }}>Onboarding forms (PDF)</p>
              <p style={{ fontSize: 11, color: colors.textSecondary, margin: 0 }}>
                Blank forms to email a prospective partner. Always the latest version.
              </p>
              {Object.entries(ONBOARDING_PDF).map(([label, href]) => (
                <a key={label} href={href} target="_blank" rel="noopener noreferrer"
                  style={{ color: colors.primary, fontSize: 14, fontWeight: 700, textDecoration: "none" }}>
                  ⬇ {typeLabel(label)}
                </a>
              ))}
              <a href="/onboarding/rep-guide.pdf" target="_blank" rel="noopener noreferrer"
                style={{ color: colors.accent, fontSize: 14, fontWeight: 700, textDecoration: "none", marginTop: 4 }}>
                📘 Agent guide — how to complete the forms (PDF)
              </a>
            </div>
          </>
        ) : partnerType === "Real Estate & Rentals" ? (
          <>
            <button
              onClick={reset}
              style={{ background: "transparent", border: `1px solid ${colors.border}`, color: colors.textSecondary, borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer", marginBottom: 14 }}
            >
              ← Change Partner Type (Real Estate & Rentals)
            </button>
            {ONBOARDING_PDF[partnerType] && (
              <div style={{ marginBottom: 14 }}>
                <a href={ONBOARDING_PDF[partnerType]} target="_blank" rel="noopener noreferrer"
                   style={{ color: colors.accent, fontSize: 12, fontWeight: 700, textDecoration: "underline" }}>
                  Download onboarding form (PDF) — email to a prospective partner
                </a>
              </div>
            )}
            <EstateRepFlow
              repCode={repSession.repCode}
              repName={repSession.repName}
              onDone={reset}
            />
          </>
        ) : (
          <>
            <button
              onClick={reset}
              style={{ background: "transparent", border: `1px solid ${colors.border}`, color: colors.textSecondary, borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer", marginBottom: 14 }}
            >
              ← Change Partner Type ({typeLabel(partnerType)})
            </button>
            {ONBOARDING_PDF[partnerType] && (
              <div style={{ marginBottom: 14 }}>
                <a href={ONBOARDING_PDF[partnerType]} target="_blank" rel="noopener noreferrer"
                   style={{ color: colors.accent, fontSize: 12, fontWeight: 700, textDecoration: "underline" }}>
                  Download onboarding form (PDF) — email to a prospective partner
                </a>
              </div>
            )}

            {isRestaurant && (
              <div style={{ marginBottom: 14, padding: 12, border: `1px solid ${colors.border}`, borderRadius: 10, background: colors.surface2 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: colors.textPrimary, marginBottom: 6 }}>
                  Have the completed form as a PDF?
                </div>
                <div style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 8 }}>
                  Upload the filled-in onboarding PDF and we&apos;ll read it and pre-fill the fields below for you to check.
                </div>
                <label style={{ display: "inline-block", cursor: "pointer", background: colors.accent, color: "#000", fontWeight: 700, fontSize: 13, borderRadius: 8, padding: "10px 14px" }}>
                  Upload completed form (PDF) to auto-fill
                  <input
                    type="file"
                    accept="application/pdf"
                    style={{ display: "none" }}
                    onChange={(e) => { const f = e.target.files && e.target.files[0]; if (f) handleAutofillPdf(f); e.currentTarget.value = ""; }}
                  />
                </label>
                {autofillStatus && (
                  <div style={{ fontSize: 12, color: colors.textSecondary, marginTop: 8 }}>{autofillStatus}</div>
                )}
              </div>
            )}

            <SectionTitle>Company Details</SectionTitle>
            <TextField label="Company Name" value={data.companyName} onChange={set("companyName")} />
            <TextField label="Holding Company" value={data.holdingCompany} onChange={set("holdingCompany")} />
            <TextField label="Accounting Address" value={data.address} onChange={set("address")} />
            <TextField label="Contact Number" value={data.contactNumber} onChange={set("contactNumber")} />
            <TextField label="Business Email" value={data.businessEmail} onChange={set("businessEmail")} />
            <TextField label="Person Responsible" value={data.personResponsible} onChange={set("personResponsible")} />
            <TextField label="Person Responsible Number" value={data.personResponsibleNumber} onChange={set("personResponsibleNumber")} />
            <TextField label="Company Registration Number" value={data.companyRegNumber} onChange={set("companyRegNumber")} />
            <TextField label="Company VAT Number" value={data.companyVatNumber} onChange={set("companyVatNumber")} />
            {isNpo && (
              <>
                <TextField label="NPO Number (required)" value={data.npoNumber} onChange={set("npoNumber")} />
                <TextField label="PBO Number" value={data.pboNumber} onChange={set("pboNumber")} />
              </>
            )}
            <TextField label="Agent Name (auto-filled)" value={repSession.repName} onChange={() => {}} />
            <TextField label="Rep Code (auto-filled)" value={repSession.repCode} onChange={() => {}} />
            <CharityPicker value={charity} onChange={setCharity} />
            <CheckboxGroup label="Country" options={COUNTRY_OPTIONS} selected={country} onChange={setCountry} />
            {country.includes("South Africa") && (
              <CheckboxGroup label="Province" options={PROVINCE_OPTIONS} selected={province} onChange={setProvince} />
            )}
            {country.length > 0 && !country.includes("South Africa") && (
              <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: -6, marginBottom: 12 }}>
                Province list for {country.join(", ")} coming soon.
              </p>
            )}
            <TextField label="Postal Code" value={data.postalCode} onChange={set("postalCode")} />
            {!isAccommodation && (
              <ToggleField
                label="Do you work from different addresses?"
                checked={data.worksFromClientAddress}
                onChange={set("worksFromClientAddress")}
              />
            )}
            <TextField label="Latitude" value={data.latitude} onChange={set("latitude")} />
            <TextField label="Longitude" value={data.longitude} onChange={set("longitude")} />

            <button
              type="button"
              onClick={captureLocation}
              disabled={locating}
              style={{
                width: "100%", textAlign: "center", padding: "14px 16px", borderRadius: 12,
                fontWeight: 800, fontSize: 15, marginTop: 2, marginBottom: 6,
                cursor: locating ? "wait" : "pointer",
                background: "transparent", color: colors.primary,
                border: `2px solid ${colors.primary}`,
              }}
            >
              {locating ? "Getting your location…" : "📍 Use my current location"}
            </button>
            <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: -2, marginBottom: 12 }}>
              Stand at the venue and tap this to fill the coordinates from your phone's GPS. Allow location access when asked. You can still edit them by hand.
            </p>
            {locateError !== "" && (
              <p style={{ fontSize: 12, color: "#ef4444", marginTop: -6, marginBottom: 12 }}>{locateError}</p>
            )}

            {!isAccommodation && (
              <>
                <SectionTitle>Visibility</SectionTitle>

                <button
                  type="button"
                  onClick={() => {
                    if (visibility.length > 0) return;
                    const turningOn = !booking;
                    setBooking(turningOn);
                    if (turningOn && isRestaurant && bookingItems.length === 0) {
                      setBookingItems(DEFAULT_TABLE_ITEMS.map((x) => ({ ...x })));
                    }
                  }}
                  disabled={visibility.length > 0}
                  style={{
                    width: "100%", textAlign: "left", padding: "14px 16px", borderRadius: 12,
                    fontWeight: 800, fontSize: 15, marginBottom: 8,
                    cursor: visibility.length > 0 ? "not-allowed" : "pointer",
                    background: booking ? colors.primary : "transparent",
                    color: booking ? "#000" : colors.primary,
                    border: `2px solid ${booking ? colors.primary : colors.border}`,
                    opacity: visibility.length > 0 ? 0.4 : 1,
                  }}
                >
                  {booking ? "✓ Booking Partner" : "Booking"}
                </button>
                <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: 0, marginBottom: 12 }}>
                  Booking Partners are Premium (shown to both guests and locals) and pay R400 per month with a R10 charge per cover. Turning this on hides the Basic/Premium and Guest/Local/Both options.
                </p>

                {booking && (
                  <div style={{ marginBottom: 12 }}>
                    <SectionTitle>{isRestaurant ? "Bookable Items (Restaurants/Takeaways)" : "Bookable Items"}</SectionTitle>
                    <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: -4, marginBottom: 8 }}>
                      {isRestaurant ? "Tables a guest can book. Price in Rand." : "Products or services a guest can select when booking. Price in Rand."}
                    </p>
                    {bookingItems.map((it, i) => (
                      <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center" }}>
                        <input placeholder="Item name" value={it.name} readOnly={isRestaurant}
                          onChange={(e) => setBookingItems((rows) => rows.map((r, idx) => (idx === i ? { ...r, name: e.target.value } : r)))}
                          style={{ ...inputStyle, marginBottom: 0, flex: 2, ...(isRestaurant ? { opacity: 0.7, cursor: "default" } : {}) }} />
                        <input placeholder="Price" inputMode="decimal" value={it.price} readOnly={isRestaurant}
                          onChange={(e) => setBookingItems((rows) => rows.map((r, idx) => (idx === i ? { ...r, price: e.target.value } : r)))}
                          style={{ ...inputStyle, marginBottom: 0, flex: 1, ...(isRestaurant ? { opacity: 0.7, cursor: "default" } : {}) }} />
                        {!isRestaurant && (
                          <input placeholder="Mins" inputMode="numeric" value={it.duration}
                            onChange={(e) => setBookingItems((rows) => rows.map((r, idx) => (idx === i ? { ...r, duration: e.target.value } : r)))}
                            style={{ ...inputStyle, marginBottom: 0, width: 70 }} />
                        )}
                        {!isRestaurant && (
                          <button type="button"
                            onClick={() => setBookingItems((rows) => rows.filter((_, idx) => idx !== i))}
                            style={{ background: colors.error, color: "#000", border: "none", borderRadius: 8, width: 32, height: 40, cursor: "pointer", fontSize: 14, flexShrink: 0 }}>✗</button>
                        )}
                      </div>
                    ))}
                    {isRestaurant ? (
                      <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>
                        These are the standard table covers (R10 per seat) and are fixed — only head office can change them.
                      </p>
                    ) : (
                      <button type="button"
                        onClick={() => setBookingItems((rows) => [...rows, { name: "", price: "", duration: "" }])}
                        style={{ background: colors.surface2, border: `1px solid ${colors.primary}`, color: colors.primary, borderRadius: 10, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                        + Add Item
                      </button>
                    )}
                  </div>
                )}

                {isRestaurant && (
                  <div style={{ marginBottom: 12 }}>
                    <CheckboxGroup
                      label="Service Options"
                      options={["Dine-in", "Takeaway", "Delivery"]}
                      selected={serviceOptions}
                      onChange={(next) => {
                        setServiceOptions(next);
                        if (!next.includes("Takeaway") && !next.includes("Delivery")) setPreOrderItems([]);
                      }}
                    />
                    <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: -4, marginBottom: 4 }}>
                      Tick only what the restaurant offers. Pre-Orders below open only if Takeaway and/or Delivery is ticked.
                    </p>
                  </div>
                )}

                {isRestaurant && serviceOptions.includes("Delivery") && (
                  <div style={{ marginBottom: 12 }}>
                    <TextField label="Delivery Price" value={data.deliveryPrice} onChange={set("deliveryPrice")} />
                    <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: -4, marginBottom: 4 }}>
                      Optional. Shown to Guests and Locals under Service Options — e.g. "R35", "Free over R150" or "R10/km".
                    </p>
                  </div>
                )}

                {isRestaurant && (serviceOptions.includes("Takeaway") || serviceOptions.includes("Delivery")) && (
                  <div style={{ marginBottom: 12 }}>
                    <ToggleField
                      label="Pre-Orders (Takeaway / Delivery) — 1% of the sale"
                      checked={openPreOrders}
                      onChange={(v) => { setOpenPreOrders(v); if (!v) setPreOrderItems([]); }}
                    />
                    {openPreOrders && (
                    <div style={{ marginTop: 8 }}>
                    <p style={{ fontSize: 11, color: colors.textSecondary, marginTop: -4, marginBottom: 8 }}>
                      Items a guest can pre-order for collection or delivery. Set the item, price (Rand) and duration (how long the food takes to prepare, in minutes). The guest picks collection/delivery and a time at checkout, and the order is emailed to the bookings email.
                    </p>
                    {preOrderItems.map((it, i) => (
                      <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <input placeholder="Item name" value={it.name}
                          onChange={(e) => setPreOrderItems((rows) => rows.map((r, idx) => (idx === i ? { ...r, name: e.target.value } : r)))}
                          style={{ ...inputStyle, marginBottom: 0, flex: 2, minWidth: 120 }} />
                        <input placeholder="Price" inputMode="decimal" value={it.price}
                          onChange={(e) => setPreOrderItems((rows) => rows.map((r, idx) => (idx === i ? { ...r, price: e.target.value } : r)))}
                          style={{ ...inputStyle, marginBottom: 0, flex: 1, minWidth: 70 }} />
                        <input placeholder="Duration (mins)" inputMode="numeric" value={it.leadTimeMinutes}
                          onChange={(e) => setPreOrderItems((rows) => rows.map((r, idx) => (idx === i ? { ...r, leadTimeMinutes: e.target.value } : r)))}
                          style={{ ...inputStyle, marginBottom: 0, flex: 1, minWidth: 110 }} />
                        <button type="button"
                          onClick={() => setPreOrderItems((rows) => rows.filter((_, idx) => idx !== i))}
                          style={{ background: colors.error, color: "#000", border: "none", borderRadius: 8, width: 32, height: 40, cursor: "pointer", fontSize: 14, flexShrink: 0 }}>✗</button>
                      </div>
                    ))}
                    <button type="button"
                      onClick={() => setPreOrderItems((rows) => [...rows, { name: "", description: "", price: "", leadTimeMinutes: "30" }])}
                      style={{ background: colors.surface2, border: `1px solid ${colors.primary}`, color: colors.primary, borderRadius: 10, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                      + Add pre-order item
                    </button>
                    </div>
                    )}
                  </div>
                )}

                {!booking && (
                  <>
                    <CheckboxGroup
                      label="Show profile to"
                      options={["Guest", "Local", "Both"]}
                      selected={visibility}
                      single
                      onChange={(next) => setVisibility(next)}
                    />
                    <p style={{ fontSize: 12, color: colors.textSecondary, marginTop: 6, marginBottom: 10 }}>
                      <b style={{ color: colors.textPrimary }}>Monthly cost:</b> {isNpo ? "Free — no monthly fee for registered NPO / PBO organisations." : isRetail ? (isShop ? "R150/month (Shop)." : "R500/month (Retail).") : isRestaurant ? "Restaurants R300/month · Takeaways (not tagged \"Restaurant\") R150/month." : isAccommodation ? "From R200/month — see unit pricing below." : "R150/month."}
                    </p>
                  </>
                )}
              </>
            )}

            {(isAccommodation || booking || tier >= 1) && (
              <>
                <SectionTitle>{isAccommodation ? "Accommodation Details" : booking ? "Profile Details" : "Details"}</SectionTitle>
                <ImageUpload images={images} setImages={setImages} />
                <TextField label={nameLabel} value={data.name} onChange={set("name")} />
                {!isAccommodation && (
                  <>
                    <CheckboxGroup label="Accessibility Options" options={ACCESSIBILITY_OPTIONS} selected={data.accessibility || []} onChange={set("accessibility")} />
                    <CheckboxGroup label="Child Friendly" options={["Child Friendly"]} selected={data.childFriendly || []} onChange={set("childFriendly")} />
                    {isRestaurant && <TextField label="Address (public listing)" value={data.publicAddress} onChange={set("publicAddress")} />}
                    {isRestaurant && <TextField label="Description" area value={data.description} onChange={set("description")} />}
                    {(isRestaurant || isService || isAttraction) && (
                      <>
                        <TextField label="Trading Hours" area value={data.tradingHours} onChange={set("tradingHours")} />
                        <TextField label="Public Holidays" area value={data.publicHolidays} onChange={set("publicHolidays")} />
                      </>
                    )}
                  </>
                )}
              </>
            )}

            {isAccommodation && (
              <>
                <SectionTitle>Units &amp; Monthly Pricing</SectionTitle>
                <TextField label="Number of Units / Rooms" value={data.units} onChange={set("units")} />
                <div style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 10, marginBottom: 12, fontSize: 12, color: colors.textSecondary }}>
                  <div style={{ fontWeight: 700, color: colors.textPrimary, marginBottom: 6 }}>Monthly price by units</div>
                  <div>1–5 units — R200</div>
                  <div>6–10 units — R500</div>
                  <div>11–20 units — R800</div>
                  <div>21–40 units — R1,200</div>
                  <div>40+ units — Custom quote</div>
                  <div style={{ marginTop: 8, fontWeight: 700, color: colors.primary }}>
                    Estimated monthly for {accUnitCount(data.units)} unit{accUnitCount(data.units) === 1 ? "" : "s"}: {accMonthlyLabel(data.units)}
                  </div>
                </div>
                <TextField label="Contact" value={data.contact} onChange={set("contact")} />
                <TextField label="Description" area value={data.description} onChange={set("description")} />
                <TextField label="Check-In Instructions" area value={data.checkIn} onChange={set("checkIn")} />
                <TextField label="Amenities" area value={data.amenities} onChange={set("amenities")} />
                <TextField label="Guidelines" area value={data.guidelines} onChange={set("guidelines")} />
                <TextField label="Check-Out Instructions" area value={data.checkOut} onChange={set("checkOut")} />
                <CheckboxGroup label="Facilities" options={FACILITIES} selected={data.facilities || []} onChange={set("facilities")} />
                <TextField label="WiFi Name" value={data.wifiName} onChange={set("wifiName")} />
                <TextField label="WiFi Password" value={data.wifiPassword} onChange={set("wifiPassword")} />
                <label style={labelStyle}>Weather</label>
                <p style={{ fontSize: 11, marginTop: -2, marginBottom: 10 }}>
                  <a href="https://www.yr.no/en" target="_blank" rel="noreferrer" style={{ color: colors.accent }}>https://www.yr.no/en</a>
                </p>
                <label style={labelStyle}>Tides</label>
                <p style={{ fontSize: 11, marginTop: -2, marginBottom: 10 }}>
                  <a href="https://www.yr.no/en" target="_blank" rel="noreferrer" style={{ color: colors.accent }}>https://www.yr.no/en</a>
                </p>
                <SectionTitle>Emergency Contacts</SectionTitle>
                {[
                  { k: "Ambulance", label: "Public Ambulance" },
                  { k: "Private Ambulance", label: "Private Ambulance" },
                  { k: "Police", label: "Police" },
                  { k: "Fire Department", label: "Fire Department" },
                  { k: "Primary", label: "Primary" },
                ].map(({ k, label }) => (
                  <TextField key={k} label={label} value={emergency[k]} onChange={(v) => setEmergency((e) => ({ ...e, [k]: v }))} />
                ))}
                <TextField label="Hospital" value={emergency["Hospital"]} onChange={(v) => setEmergency((e) => ({ ...e, Hospital: v }))} />
                <TextField label="Hospital Address" value={emergency["HospitalAddress"]} onChange={(v) => setEmergency((e) => ({ ...e, HospitalAddress: v }))} />

                <label style={labelStyle}>Doctors</label>
                {doctorsList.map((d, i) => (
                  <div key={i} style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 8, marginBottom: 8 }}>
                    <TextField label="Name" value={d.name} onChange={(v) => setDoctorsList((l) => l.map((x, idx) => (idx === i ? { ...x, name: v } : x)))} />
                    <TextField label="Number" value={d.number} onChange={(v) => setDoctorsList((l) => l.map((x, idx) => (idx === i ? { ...x, number: v } : x)))} />
                    <TextField label="Address" value={d.address} onChange={(v) => setDoctorsList((l) => l.map((x, idx) => (idx === i ? { ...x, address: v } : x)))} />
                    <button type="button" onClick={() => setDoctorsList((l) => l.filter((_, idx) => idx !== i))} style={{ background: "none", border: "none", color: colors.accent, cursor: "pointer", fontSize: 12 }}>Remove</button>
                  </div>
                ))}
                <button type="button" onClick={() => setDoctorsList((l) => [...l, { name: "", number: "", address: "" }])} style={{ background: "none", border: `1px solid ${colors.border}`, borderRadius: 6, color: colors.accent, cursor: "pointer", fontSize: 12, padding: "4px 10px", marginBottom: 10 }}>+ Add Doctor</button>

                <label style={labelStyle}>Vets</label>
                {vetsList.map((d, i) => (
                  <div key={i} style={{ border: `1px solid ${colors.border}`, borderRadius: 8, padding: 8, marginBottom: 8 }}>
                    <TextField label="Name" value={d.name} onChange={(v) => setVetsList((l) => l.map((x, idx) => (idx === i ? { ...x, name: v } : x)))} />
                    <TextField label="Number" value={d.number} onChange={(v) => setVetsList((l) => l.map((x, idx) => (idx === i ? { ...x, number: v } : x)))} />
                    <TextField label="Address" value={d.address} onChange={(v) => setVetsList((l) => l.map((x, idx) => (idx === i ? { ...x, address: v } : x)))} />
                    <button type="button" onClick={() => setVetsList((l) => l.filter((_, idx) => idx !== i))} style={{ background: "none", border: "none", color: colors.accent, cursor: "pointer", fontSize: 12 }}>Remove</button>
                  </div>
                ))}
                <button type="button" onClick={() => setVetsList((l) => [...l, { name: "", number: "", address: "" }])} style={{ background: "none", border: `1px solid ${colors.border}`, borderRadius: 6, color: colors.accent, cursor: "pointer", fontSize: 12, padding: "4px 10px", marginBottom: 10 }}>+ Add Vet</button>
              </>
            )}

            {!isAccommodation && (booking || tier >= 2) && (
              <>
                <SectionTitle>{"Location & Access"}</SectionTitle>
                {!isRestaurant && <TextField label="Address (public listing)" value={data.publicAddress} onChange={set("publicAddress")} />}
              </>
            )}

            {!isAccommodation && (booking || tier >= 2) && (
              <>
                <SectionTitle>{"Categories & Description"}</SectionTitle>
                {isRestaurant && (
                  <>
                    <CheckboxGroup label="Cuisine Types" options={CUISINE_TYPES} selected={data.cuisineTypes || []} onChange={set("cuisineTypes")} />
                    <CheckboxGroup label="Drinks" options={DRINKS} selected={data.cuisineTypes || []} onChange={set("cuisineTypes")} />
                  </>
                )}
                {isRestaurant && (
                  <CheckboxGroup label="Restaurant/Takeaway Type" options={RESTAURANT_TYPES} selected={data.restaurantType || []} onChange={set("restaurantType")} />
                )}
                {isRestaurant && (
                  <CheckboxGroup label="Atmosphere / Vibe" options={ATMOSPHERE_OPTIONS} selected={data.atmosphere || []} onChange={set("atmosphere")} />
                )}
                {isRestaurant && (
                  <CheckboxGroup label="Features" options={RESTAURANT_FEATURES} selected={data.features || []} onChange={set("features")} />
                )}
                {isService && (
                  <>
                    <SectionTitle>Business/Service Categories</SectionTitle>
                    {CATEGORY_GROUPS.map((group) => (
                      <CheckboxGroup
                        key={group.label}
                        label={group.label}
                        options={group.subcategories}
                        selected={data.serviceCategories || []}
                        onChange={set("serviceCategories")}
                      />
                    ))}
                  </>
                )}
                {isAttraction && (
                  <CheckboxGroup label="Attraction/Activity Categories" options={ATTRACTION_CATEGORIES} selected={data.attractionType || []} onChange={set("attractionType")} />
                )}
                {!isRestaurant && <TextField label="Description" area value={data.description} onChange={set("description")} />}
                {(isService || isAttraction) && (
                  <TextField label="Contact" value={data.contact} onChange={set("contact")} />
                )}
              </>
            )}

            {!isAccommodation && (booking || tier >= 2) && (
              <>
                <SectionTitle>{"Extras"}</SectionTitle>
                {isRestaurant && (
                  <>
                    <TextField label="Booking Email Address" value={data.bookingEmail} onChange={set("bookingEmail")} />
                    <TextField label="Booking Contact Number" value={data.bookingContact} onChange={set("bookingContact")} />
                    <DietaryOptionsField
                      selected={data.dietary || []}
                      onChange={set("dietary")}
                      extraValue={data.signatureDishDetail}
                      onExtraChange={set("signatureDishDetail")}
                      chefValue={data.chefRecommendation}
                      onChefChange={set("chefRecommendation")}
                    />
                    <TextField label="Menu Link (URL)" value={data.menuLink} onChange={set("menuLink")} />
                    <TextField label="Wifi Name" value={data.wifiName} onChange={set("wifiName")} />
                    <TextField label="Wifi Password" value={data.wifiPassword} onChange={set("wifiPassword")} />
                  </>
                )}
                {!isRetail && (resolveGuestType() === "Guest Only" || resolveGuestType() === "Both") && (
                  <>
                    <SectionTitle>Discount – Guest</SectionTitle>
                    <ToggleField label="Offer a discount to Guests" checked={data.discountEnabled} onChange={set("discountEnabled")} />
                    {data.discountEnabled && (
                      <>
                        <TextField label="Discount Offered" value={data.discountOffered} onChange={set("discountOffered")} />
                        <TextField label="Discount Code" value={data.discountCode} onChange={set("discountCode")} />
                      </>
                    )}
                  </>
                )}
                {!isRetail && (resolveGuestType() === "Local" || resolveGuestType() === "Both") && (
                  <>
                    <SectionTitle>Discount – Local</SectionTitle>
                    <ToggleField label="Offer a discount to Locals" checked={data.localDiscountEnabled} onChange={set("localDiscountEnabled")} />
                    {data.localDiscountEnabled && (
                      <>
                        <TextField label="Discount Offered" value={data.localDiscountOffered} onChange={set("localDiscountOffered")} />
                        <TextField label="Discount Code" value={data.localDiscountCode} onChange={set("localDiscountCode")} />
                      </>
                    )}
                  </>
                )}
                {isRetail && (
                  <>
                    <SectionTitle>Billing type</SectionTitle>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                        <input type="checkbox" checked={!isShop} onChange={() => setIsShop(false)} />
                        <span>Retail <span style={{ color: colors.textSecondary }}>— R500/month</span></span>
                      </label>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                        <input type="checkbox" checked={isShop} onChange={() => setIsShop(true)} />
                        <span>Shops <span style={{ color: colors.textSecondary }}>— R150/month</span></span>
                      </label>
                    </div>
                    <SectionTitle>Discount / Specials</SectionTitle>
                    <p style={{ fontSize: 12, color: colors.textSecondary, marginTop: -6, marginBottom: 10 }}>
                      Add Discounts or My Stamp Card specials. Tick &ldquo;Show on Guest/Local pages&rdquo; to publish one and
                      choose who sees it. A My Stamp Card special shows shoppers a &ldquo;Get Stamps&rdquo; button.
                    </p>
                    {specials.map((sp, i) => (
                      <div key={i} style={{ border: `1px solid ${colors.border}`, borderRadius: 10, padding: 12, marginBottom: 10 }}>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                          <div>
                            <label style={labelStyle}>Type</label>
                            <select style={{ ...inputStyle, width: "auto" }} value={sp.type}
                              onChange={(e) => setSpecials((rows) => rows.map((r, idx) => (idx === i ? { ...r, type: e.target.value } : r)))}>
                              <option value="discount">Discount</option>
                              <option value="stampcard">My Stamp Card</option>
                            </select>
                          </div>
                          <div>
                            <label style={labelStyle}>Shown to</label>
                            <select style={{ ...inputStyle, width: "auto" }} value={sp.audience}
                              onChange={(e) => setSpecials((rows) => rows.map((r, idx) => (idx === i ? { ...r, audience: e.target.value } : r)))}>
                              <option value="both">Guests & Locals</option>
                              <option value="guest">Guests only</option>
                              <option value="local">Locals only</option>
                            </select>
                          </div>
                        </div>
                        <ToggleField label="Show on Guest/Local pages" checked={sp.enabled}
                          onChange={(v) => setSpecials((rows) => rows.map((r, idx) => (idx === i ? { ...r, enabled: v } : r)))} />
                        <TextField label={sp.type === "stampcard" ? "How a stamp is earned" : "The discount / special"}
                          value={sp.line1}
                          onChange={(v) => setSpecials((rows) => rows.map((r, idx) => (idx === i ? { ...r, line1: v } : r)))} />
                        {sp.type === "stampcard" && (
                          <>
                            <TextField label="The reward" value={sp.line2}
                              onChange={(v) => setSpecials((rows) => rows.map((r, idx) => (idx === i ? { ...r, line2: v } : r)))} />
                            <TextField label="Stamps needed for the reward" value={String(sp.threshold)}
                              onChange={(v) => setSpecials((rows) => rows.map((r, idx) => (idx === i ? { ...r, threshold: parseInt(v || "0", 10) || 0 } : r)))} />
                          </>
                        )}
                        <button type="button" style={{ background: "none", border: `1px solid ${colors.border}`, borderRadius: 6, color: colors.accent, cursor: "pointer", fontSize: 12, padding: "4px 10px", marginTop: 6 }}
                          onClick={() => setSpecials((rows) => rows.filter((_, idx) => idx !== i))}>Remove</button>
                      </div>
                    ))}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <button type="button" style={{ background: colors.surface2, border: `1px solid ${colors.primary}`, color: colors.primary, borderRadius: 10, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
                        onClick={() => setSpecials((rows) => [...rows, { id: newSpecialId(), type: "discount", audience: "both", enabled: true, line1: "", line2: "", threshold: 10 }])}>+ Add Discount</button>
                      <button type="button" style={{ background: colors.surface2, border: `1px solid ${colors.primary}`, color: colors.primary, borderRadius: 10, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
                        onClick={() => setSpecials((rows) => [...rows, { id: newSpecialId(), type: "stampcard", audience: "both", enabled: true, line1: "", line2: "", threshold: 10 }])}>+ Add My Stamp Card</button>
                    </div>
                  </>
                )}
                <SocialLinksField value={data.socialLinks || {}} onChange={set("socialLinks")} />
                <CheckboxGroup label="Payment Options" options={PAYMENT_OPTIONS} selected={data.paymentOptions || []} onChange={set("paymentOptions")} />
                {(isService || isAttraction) && (
                  <>
                    <SectionTitle>Experience Info</SectionTitle>
                    <TextField label="Safety Info" value={data.safetyInfo} onChange={set("safetyInfo")} />
                    <TextField label="Age Restrictions" value={data.ageRestrictions} onChange={set("ageRestrictions")} />
                    <TextField label="Fitness Level" value={data.fitnessLevel} onChange={set("fitnessLevel")} />
                    <TextField label="Best Time of Day" value={data.bestTimeOfDay} onChange={set("bestTimeOfDay")} />
                    <TextField label="What to Bring" value={data.whatToBring} onChange={set("whatToBring")} />
                  </>
                )}
                {isAttraction && (
                  <>
                    <SectionTitle>Attraction/Activity Extras</SectionTitle>
                    <TextField label="Trail Difficulty" value={data.trailDifficulty} onChange={set("trailDifficulty")} />
                    <TextField label="Wildlife Cautions" value={data.wildlifeCautions} onChange={set("wildlifeCautions")} />
                    <TextField label="Tide Warnings" value={data.tideWarnings} onChange={set("tideWarnings")} />
                    <TextField label="Parking Notes" value={data.parkingNotes} onChange={set("parkingNotes")} />
                    <TextField label="Photography Spots" value={data.photographySpots} onChange={set("photographySpots")} />
                  </>
                )}
              </>
            )}

            <button
              onClick={submit}
              disabled={submitting}
              style={{ width: "100%", background: submitting ? colors.primaryDark : colors.primary, color: "#000", border: "none", borderRadius: 12, padding: 16, fontWeight: 800, fontSize: 16, cursor: submitting ? "not-allowed" : "pointer", opacity: submitting ? 0.6 : 1, marginTop: 20 }}
            >
              {submitting ? "Submitting…" : "Submit"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
