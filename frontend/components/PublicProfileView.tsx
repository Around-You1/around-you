"use client";

import { useEffect, useState } from "react";
import { currentDashboardPath } from "../lib/dashboard";
import { useRouter } from "next/navigation";
import { ArrowLeft, MapPin, Phone, Globe, Wifi, Navigation } from "lucide-react";
import { getAuthenticatedBackend } from "../lib/backend";
import WhatsAppButton from "../components/WhatsAppButton";
import SupportBadge from "../components/SupportBadge";
import WifiConnect from "../components/WifiConnect";

const TYPE_LABEL: Record<string, string> = {
  restaurant: "Restaurant / Takeaway",
  service: "Business / Service",
  retail: "Retail / Shops",
  nonprofit: "NPO / PBO",
  attraction: "Attraction / Activity",
  accommodation: "Stay",
};

const GREEN = "var(--brand)";

function asArray(v: any): string[] {
  return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()) : [];
}

// Read-only profile shown when a visitor taps a recommendation in the
// "My Suggestions" banner. Params (type, id, back, backName) come from the URL.
export default function PublicProfileView({ presetEntity, presetType, showBack = true }: { presetEntity?: any; presetType?: string; showBack?: boolean } = {}) {
  const router = useRouter();
  const [entity, setEntity] = useState<any | null>(presetEntity ?? null);
  const [type, setType] = useState<string>((presetType || "").toLowerCase());
  const [loading, setLoading] = useState(!presetEntity);
  const [notFound, setNotFound] = useState(false);
  const [back, setBack] = useState("/guest-dashboard"); // replaced at mount by the role-correct default
  const [backName, setBackName] = useState("");

  useEffect(() => {
    if (presetEntity) { setEntity(presetEntity); setType((presetType || "").toLowerCase()); setLoading(false); return; }
    const q = new URLSearchParams(window.location.search);
    setBack(q.get("back") || currentDashboardPath());
    setBackName(q.get("backName") || "");
    (async () => {
      try {
        const backend = getAuthenticatedBackend();
        // The poster QR carries the partner's profile code; resolve it to a
        // type + id (no sign-in needed). A ?type=&id= link is honoured directly.
        let t = (q.get("type") || "").toLowerCase();
        let id = Number(q.get("id") || "0");
        const code = (q.get("code") || "").trim();
        if ((!t || !id) && code) {
          const r: any = await backend.publicView.resolve({ code });
          if (r && r.found) { t = String(r.type).toLowerCase(); id = Number(r.id); }
        }
        setType(t);
        let data: any = null;
        if (id > 0) {
          if (t === "restaurant") data = await backend.publicView.restaurant({ id });
          else if (t === "service") data = await backend.publicView.service({ id });
          else if (t === "attraction") data = await backend.publicView.attraction({ id });
          else if (t === "retail") data = await backend.publicView.retail({ id });
          else if (t === "nonprofit") data = await backend.publicView.nonprofit({ id });
          else if (t === "accommodation") data = await backend.publicView.accommodation({ id });
        }
        if (!data) setNotFound(true);
        else setEntity(data);
      } catch {
        setNotFound(true);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const goBack = () => router.push(back);

  const BackBar = (
    <button
      type="button"
      onClick={goBack}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "9px 14px",
        borderRadius: 999,
        border: `2px solid ${GREEN}`,
        background: "transparent",
        color: GREEN,
        fontWeight: 700,
        fontSize: 13,
        cursor: "pointer",
        marginBottom: 14,
      }}
    >
      <ArrowLeft className="h-4 w-4" />
      {backName ? `Back to ${backName}` : "Back"}
    </button>
  );

  const wrap: React.CSSProperties = { minHeight: "100vh", background: "var(--background)", padding: "20px 12px" };
  const card: React.CSSProperties = {
    maxWidth: 640,
    margin: "0 auto",
    background: "var(--card)",
    color: "var(--card-foreground)",
    borderRadius: 14,
    padding: "18px 18px 24px",
    border: "1px solid var(--border)",
  };

  if (loading) {
    return (
      <div style={wrap}>
        <div style={card}>Loading…</div>
      </div>
    );
  }
  if (notFound || !entity) {
    return (
      <div style={wrap}>
        <div style={card}>
          {BackBar}
          <p style={{ color: "var(--muted-foreground)" }}>Sorry, that listing couldn’t be found — it may have been removed.</p>
        </div>
      </div>
    );
  }

  const name = entity.name || "";
  const contact = entity.contactNumber || entity.primaryContact || "";
  const worksFromClient = !!entity.worksFromClientAddress;
  const addressParts = [worksFromClient ? "" : entity.address, entity.area, entity.province].filter((x: any) => x && String(x).trim());
  const address = addressParts.join(", ");
  const mapsQuery = encodeURIComponent(address || name);

  const payLabels: [string, string][] = [
    ["paymentCard", "Card"], ["paymentCash", "Cash"], ["paymentMobile", "Mobile Tap"],
    ["paymentSnapScan", "SnapScan"], ["paymentZapper", "Zapper"], ["paymentYoco", "Yoco"],
    ["paymentIkhokha", "iKhokha"], ["paymentGaap", "Gaap"], ["paymentEft", "EFT"],
    ["paymentGpay", "Google Pay"], ["paymentApplepay", "Apple Pay"], ["paymentSamsungpay", "Samsung Pay"],
    ["paymentSassa", "SASSA"],
  ];
  const paymentItems = payLabels.filter(([k]) => (entity as any)[k]).map(([, l]) => l);
  const serviceItems = [
    entity.serviceDineIn ? "Dine-in" : "",
    entity.serviceTakeaway ? "Takeaway" : "",
    entity.serviceDelivery ? (entity.deliveryPrice ? `Delivery (${entity.deliveryPrice})` : "Delivery") : "",
  ].filter(Boolean) as string[];
  const accessItems = [
    entity.wheelchairAccess ? "Wheelchair access" : "",
    entity.parkingAvailability ? "Parking available" : "",
  ].filter(Boolean) as string[];
  const menuPdfs = asArray(entity.menuPdfUrls);

  const tagGroups: { label: string; items: string[] }[] = [
    { label: "Type", items: asArray(entity.restaurantType) },
    { label: "Cuisine", items: asArray(entity.cuisineTypes) },
    { label: "Atmosphere", items: asArray(entity.atmosphere) },
    { label: "Features", items: asArray(entity.features) },
    { label: "Dietary", items: asArray(entity.dietaryOptions || entity.dietary) },
    { label: "Service options", items: serviceItems },
    { label: "Categories", items: (entity as any).isNonProfit ? [] : asArray(entity.serviceCategories) },
    { label: "Categories", items: asArray(entity.attractionType) },
    { label: "Facilities", items: asArray(entity.facilities) },
    { label: "Amenities", items: asArray(entity.amenities) },
    { label: "Payment options", items: paymentItems },
    { label: "Accessibility", items: accessItems },
  ].filter((g) => g.items.length);

  const sectionTitle: React.CSSProperties = { fontSize: 13, fontWeight: 800, color: GREEN, margin: "16px 0 6px" };
  const linkBtn: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "8px 12px",
    borderRadius: 8,
    border: "1px solid var(--brand)",
    color: GREEN,
    background: "transparent",
    fontSize: 13,
    fontWeight: 600,
    textDecoration: "none",
  };

  const guestDisc = entity.discountOffered || entity.discount || "";
  const localDisc = entity.localDiscountOffered || "";

  return (
    <div style={showBack ? wrap : { padding: 0 }}>
      <div style={showBack ? card : { ...card, maxWidth: "100%", border: "none", background: "transparent", padding: 0 }}>
        {showBack ? BackBar : null}

        {entity.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={entity.imageUrl}
            alt={name}
            style={{ width: "100%", maxHeight: 220, objectFit: "cover", borderRadius: 10, marginBottom: 12 }}
          />
        ) : null}

        <div style={{ fontSize: 12, color: "var(--muted-foreground)", fontWeight: 600 }}>{TYPE_LABEL[type] || ""}</div>
        <h1 style={{ color: "var(--foreground)", fontSize: 22, margin: "2px 0 6px" }}>{name}</h1>
        {entity.supportOrgName ? (
          <div style={{ margin: "0 0 8px" }}><SupportBadge orgName={entity.supportOrgName} /></div>
        ) : null}
        {(entity as any).isNonProfit && (((entity as any).npoNumber || (entity as any).pboNumber)) ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 13, color: "var(--muted-foreground)", margin: "0 0 8px" }}>
            {(entity as any).npoNumber ? <span>NPO: {(entity as any).npoNumber}</span> : null}
            {(entity as any).pboNumber ? <span>PBO: {(entity as any).pboNumber}</span> : null}
          </div>
        ) : null}

        {address ? (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 6, color: "var(--muted-foreground)", fontSize: 13 }}>
            <MapPin className="h-4 w-4" style={{ color: GREEN, flexShrink: 0, marginTop: 2 }} />
            <span>{address}</span>
          </div>
        ) : null}
        {worksFromClient ? (
          <div style={{ color: "var(--muted-foreground)", fontSize: 13, fontStyle: "italic", marginTop: 4 }}>
            Travels to you — no fixed address.
          </div>
        ) : null}

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          {contact ? (
            <a href={`tel:${contact}`} style={linkBtn}>
              <Phone className="h-4 w-4" /> Call
            </a>
          ) : null}
          {contact ? <WhatsAppButton number={contact} /> : null}
          {address && !worksFromClient ? (
            <a href={`https://www.google.com/maps/search/?api=1&query=${mapsQuery}`} target="_blank" rel="noopener noreferrer" style={linkBtn}>
              <Navigation className="h-4 w-4" /> Directions
            </a>
          ) : null}
        </div>

        {entity.description ? (
          <>
            <div style={sectionTitle}>About</div>
            <p style={{ fontSize: 14, lineHeight: 1.5, color: "var(--foreground)", whiteSpace: "pre-wrap" }}>{entity.description}</p>
          </>
        ) : null}

        {entity.tradingHours ? (
          <>
            <div style={sectionTitle}>Trading hours</div>
            <p style={{ fontSize: 14, color: "var(--foreground)", whiteSpace: "pre-wrap" }}>{entity.tradingHours}</p>
          </>
        ) : null}

        {entity.publicHolidays ? (
          <>
            <div style={sectionTitle}>Public holidays</div>
            <p style={{ fontSize: 14, color: "var(--foreground)", whiteSpace: "pre-wrap" }}>{entity.publicHolidays}</p>
          </>
        ) : null}

        {entity.chefRecommendation ? (
          <>
            <div style={sectionTitle}>Chef's recommendation</div>
            <p style={{ fontSize: 14, color: "var(--foreground)", whiteSpace: "pre-wrap" }}>{entity.chefRecommendation}</p>
          </>
        ) : null}

        {(guestDisc || localDisc) ? (
          <>
            <div style={sectionTitle}>Around You offers</div>
            {guestDisc ? <p style={{ fontSize: 14, color: "var(--foreground)", margin: "2px 0" }}>Guests: {guestDisc}</p> : null}
            {localDisc ? <p style={{ fontSize: 14, color: "var(--foreground)", margin: "2px 0" }}>Locals: {localDisc}</p> : null}
          </>
        ) : null}

        {tagGroups.map((g, i) => (
          <div key={`${g.label}-${i}`}>
            <div style={sectionTitle}>{g.label}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {g.items.map((it) => (
                <span
                  key={it}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    background: "color-mix(in srgb, var(--brand) 15%, transparent)",
                    color: "var(--brand)",
                    fontSize: 12,
                  }}
                >
                  {it}
                </span>
              ))}
            </div>
          </div>
        ))}

        {(entity.menuLink || menuPdfs.length) ? (
          <>
            <div style={sectionTitle}>Menu</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {entity.menuLink ? (
                <a href={entity.menuLink} target="_blank" rel="noopener noreferrer" style={linkBtn}>
                  View menu
                </a>
              ) : null}
              {menuPdfs.map((u, i) => (
                <a key={u} href={u} target="_blank" rel="noopener noreferrer" style={linkBtn}>
                  {menuPdfs.length > 1 ? `Menu ${i + 1} (PDF)` : "Menu (PDF)"}
                </a>
              ))}
            </div>
          </>
        ) : null}

        {(entity.wifiNetwork || entity.wifiName) ? (
          <>
            <div style={sectionTitle}>Wi-Fi</div>
            <WifiConnect name={entity.wifiNetwork || entity.wifiName} password={entity.wifiPassword} />
          </>
        ) : null}

        {(entity.socialsWebsite || entity.website || entity.socialsFacebook || entity.facebook || entity.socialsInstagram || entity.instagram) ? (
          <>
            <div style={sectionTitle}>Links</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {(entity.socialsWebsite || entity.website) ? (
                <a href={entity.socialsWebsite || entity.website} target="_blank" rel="noopener noreferrer" style={linkBtn}>
                  <Globe className="h-4 w-4" /> Website
                </a>
              ) : null}
              {(entity.socialsFacebook || entity.facebook) ? (
                <a href={entity.socialsFacebook || entity.facebook} target="_blank" rel="noopener noreferrer" style={linkBtn}>
                  Facebook
                </a>
              ) : null}
              {(entity.socialsInstagram || entity.instagram) ? (
                <a href={entity.socialsInstagram || entity.instagram} target="_blank" rel="noopener noreferrer" style={linkBtn}>
                  Instagram
                </a>
              ) : null}
            </div>
          </>
        ) : null}

        {showBack ? <div style={{ marginTop: 22 }}>{BackBar}</div> : null}
      </div>
    </div>
  );
}
