"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Phone, X, Siren, Trash2, ChevronDown, Copy, MapPin, MessageCircle } from "lucide-react";

type Item = { label?: string; number: string; tel: string };
type Group = { cat: string; sub: string; items: Item[] };
type MyNum = { name: string; number: string };

// Curated St Helena Bay emergency numbers — the same set shown on the full-page
// emergency guide (/emergency.html), so the in-app modal and the printable page
// always match.
const EMERGENCY_GROUPS: Group[] = [
  { cat: "Ambulance", sub: "Public", items: [
    { label: "Public ambulance", number: "10177", tel: "10177" },
    { label: "Vredenburg Hospital", number: "022 709 7200", tel: "0227097200" },
  ] },
  { cat: "Ambulance", sub: "Private", items: [
    { label: "ER24", number: "084 124", tel: "084124" },
    { label: "Netcare 911", number: "082 911", tel: "082911" },
  ] },
  { cat: "Police", sub: "SAPS St Helena Bay", items: [
    { number: "022 736 8060", tel: "0227368060" },
    { number: "022 736 8061", tel: "0227368061" },
    { number: "022 736 8073", tel: "0227368073" },
    { label: "If busy", number: "082 443 8384", tel: "0824438384" },
  ] },
  { cat: "Fire", sub: "SBM Fire Services", items: [
    { number: "022 713 1815", tel: "0227131815" },
    { number: "086 007 3473", tel: "0860073473" },
  ] },
  { cat: "Emergency Vet", sub: "Langebaan and Vredenburg", items: [
    { number: "063 112 8693", tel: "0631128693" },
  ] },
  { cat: "NSRI", sub: "Sea Rescue", items: [
    { label: "Station Saldanha", number: "022 714 1726", tel: "0227141726" },
    { label: "NSRI national", number: "087 094 9774", tel: "0870949774" },
  ] },
  { cat: "National", sub: "anywhere in SA", items: [
    { label: "Police", number: "10111", tel: "10111" },
    { label: "Ambulance", number: "10177", tel: "10177" },
    { label: "Mobile emergency · works with no airtime or signal", number: "112", tel: "112" },
  ] },
];

const MY_NUMBERS_KEY = "aroundYouMyNumbers";
const telHref = (n: string) => "tel:" + n.replace(/[^0-9+]/g, "");

type GeoStatus = "idle" | "locating" | "ok" | "denied" | "error";

// Open Location Code (Plus Code) encoder — the 11-character full code (≈14 m),
// generated entirely on the phone (no API, no key, works offline). The output
// matches google/open-location-code exactly (verified against their library).
const OLC_ALPHABET = "23456789CFGHJMPQRVWX";
function plusCode(lat: number, lng: number): string {
  let la = Math.max(-90, Math.min(90, lat));
  const lo = ((lng % 360) + 540) % 360 - 180;
  if (la === 90) la = 89.9999999;
  let latR = la + 90, lngR = lo + 180, latP = 20, lngP = 20, code = "";
  for (let i = 0; i < 5; i++) {
    const d = Math.floor(latR / latP); code += OLC_ALPHABET[d]; latR -= d * latP; latP /= 20;
    const e = Math.floor(lngR / lngP); code += OLC_ALPHABET[e]; lngR -= e * lngP; lngP /= 20;
  }
  return code.slice(0, 8) + "+" + code.slice(8);
}

// EmergencyButton shows a prominent red button that opens the curated St Helena
// Bay emergency numbers. The screen leads with the caller's LIVE location — a
// Plus Code (shown large and in a high-legibility font to read or send to the
// operator) + GPS + map link — then the numbers as tap-to-open categories
// (Ambulance open first), plus the person's own saved "My Numbers".
export default function EmergencyButton({
  postalCode,
  accommodationId,
  onOpen,
}: {
  postalCode?: string;
  accommodationId?: number;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [myNums, setMyNums] = useState<MyNum[]>([]);
  const [nmName, setNmName] = useState("");
  const [nmNumber, setNmNumber] = useState("");
  void postalCode;
  void accommodationId;

  // Live location state.
  const [geoStatus, setGeoStatus] = useState<GeoStatus>("idle");
  const [coords, setCoords] = useState<{ lat: string; lng: string } | null>(null);
  const [plus, setPlus] = useState("");
  const [addr, setAddr] = useState("");  // best-effort nearest-area text (never required)
  const [copied, setCopied] = useState(false);

  // Which category panels are expanded (Ambulance / Public open by default).
  const [openCats, setOpenCats] = useState<Record<number, boolean>>({ 0: true });
  const [myOpen, setMyOpen] = useState(false);

  // Size the Plus Code as large as will fit the card width (all 11 characters).
  const codeRef = useRef<HTMLSpanElement>(null);
  const fitCode = useCallback(() => {
    const el = codeRef.current;
    if (!el || !el.parentElement || !el.textContent) return;
    el.style.fontSize = "16px";
    const avail = el.parentElement.clientWidth - 4;
    const natural = el.scrollWidth || 1;
    const size = Math.max(22, Math.min(80, Math.floor((16 * avail) / natural)));
    el.style.fontSize = size + "px";
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(MY_NUMBERS_KEY);
      if (raw) setMyNums(JSON.parse(raw));
    } catch { /* ignore */ }
  }, []);

  const getLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) { setGeoStatus("error"); return; }
    setGeoStatus("locating"); setPlus(""); setAddr("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        setCoords({ lat, lng });
        setPlus(plusCode(pos.coords.latitude, pos.coords.longitude));
        setGeoStatus("ok");
        // Best-effort nearest-area lookup. Runs AFTER the coordinates are already
        // shown and never blocks them; if it is offline/blocked we just show coords.
        fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d: any) => {
            if (!d) return;
            const town = d.locality || d.city || "";
            if (!town) return; // suppress province-only / too-vague results
            const parts = [town, d.principalSubdivision].filter((x: string, i: number, a: string[]) => x && a.indexOf(x) === i);
            setAddr(parts.join(", "));
          })
          .catch(() => { /* offline or blocked - coordinates are still shown above */ });
      },
      () => { setGeoStatus("denied"); },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  };

  // Start locating as soon as the screen opens.
  useEffect(() => {
    if (open && geoStatus === "idle") getLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Re-fit the Plus Code whenever it changes / the screen opens / on resize.
  useEffect(() => { const t = setTimeout(fitCode, 0); return () => clearTimeout(t); }, [plus, open, fitCode]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.addEventListener("resize", fitCode);
    return () => window.removeEventListener("resize", fitCode);
  }, [fitCode]);

  const mapUrl = coords ? `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}` : "";
  const locText = () => {
    const lines: string[] = ["My emergency location:"];
    if (addr) lines.push("Near: " + addr + " (approx)");
    if (coords) { lines.push("GPS coordinates: " + coords.lat + ", " + coords.lng); lines.push(mapUrl); }
    if (plus) lines.push("Google Plus Code: " + plus);
    return lines.join("\n");
  };
  const copyLoc = async () => {
    try { await navigator.clipboard.writeText(locText()); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { /* clipboard blocked — ignore */ }
  };

  const persist = (arr: MyNum[]) => {
    setMyNums(arr);
    try { localStorage.setItem(MY_NUMBERS_KEY, JSON.stringify(arr)); } catch { /* ignore */ }
  };
  const addNum = () => {
    const name = nmName.trim(), number = nmNumber.trim();
    if (!name || !number) return;
    persist([...myNums, { name, number }]);
    setNmName(""); setNmNumber("");
  };
  const delNum = (i: number) => persist(myNums.filter((_, j) => j !== i));

  const catBorder = "#e6e7e4";
  const rowBorder = "rgba(210,30,30,0.28)";

  return (
    <>
      <style>{`
        details.ay-acc > summary { list-style: none; }
        details.ay-acc > summary::-webkit-details-marker { display: none; }
        details.ay-acc[open] .ay-chev { transform: rotate(180deg); }
        .ay-chev { transition: transform .2s ease; }
        .ay-plus { font-family: 'Atkinson Hyperlegible', system-ui, -apple-system, sans-serif; }
      `}</style>

      <button
        type="button"
        onClick={() => { setOpen(true); onOpen?.(); }}
        className="w-full flex items-center justify-center gap-2 rounded-lg font-extrabold text-white"
        style={{ background: "#D21E1E", padding: "14px 16px", fontSize: 17, boxShadow: "0 2px 10px rgba(210,30,30,0.35)" }}
      >
        <Siren className="h-5 w-5" />
        Emergency Call
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setOpen(false)}>
          <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden" style={{ maxHeight: "88vh", display: "flex", flexDirection: "column" }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3" style={{ background: "#D21E1E", color: "#fff" }}>
              <div className="flex items-center gap-2 font-extrabold text-lg"><Siren className="h-5 w-5" /> Make an Emergency Call</div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close"><X className="h-5 w-5" /></button>
            </div>

            <div className="overflow-y-auto p-3 space-y-3" style={{ color: "#111" }}>

              {/* LIVE LOCATION — stays pinned at the top while you scroll and call */}
              <div className="rounded-xl border p-3" style={{ borderColor: "rgba(210,30,30,0.5)", background: "#fff", position: "sticky", top: 0, zIndex: 5, boxShadow: "0 4px 12px rgba(0,0,0,0.08)" }}>
                <div className="flex items-center gap-1.5 mb-1">
                  <MapPin className="h-4 w-4" style={{ color: "#D21E1E" }} />
                  <span className="text-[11px] font-extrabold uppercase tracking-wide" style={{ color: "#6b7280" }}>Your location — read or send to the operator</span>
                </div>

                {geoStatus === "locating" && (
                  <div className="text-sm font-semibold" style={{ color: "#6b7280" }}>Getting your location…</div>
                )}

                {geoStatus === "denied" && (
                  <div>
                    <div className="text-sm font-semibold" style={{ color: "#b91c1c" }}>Location is off — turn it on to show your location to the operator.</div>
                    <button type="button" onClick={getLocation} className="mt-1 text-sm font-bold underline" style={{ color: "#D21E1E" }}>Try again</button>
                  </div>
                )}

                {geoStatus === "error" && (
                  <div className="text-sm" style={{ color: "#6b7280" }}>Location isn&apos;t available on this device — you can still call below.</div>
                )}

                {geoStatus === "ok" && (
                  <>
                    {coords ? (
                      <>
                        {addr && (
                          <div className="text-center" style={{ marginTop: 2 }}>
                            <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "#6b7280" }}>Nearest area (approximate)</div>
                            <div className="text-base font-bold" style={{ color: "#0a0a0a" }}>{addr}</div>
                          </div>
                        )}
                        <div className="mt-2 rounded-lg" style={{ background: "#fff5f5", border: "1px solid rgba(210,30,30,0.25)", padding: "8px 10px" }}>
                          <div className="text-[11px] font-extrabold uppercase tracking-wide text-center" style={{ color: "#D21E1E" }}>GPS coordinates — read these to the operator</div>
                          <div className="mt-1 text-center" style={{ fontVariantNumeric: "tabular-nums" }}>
                            <div><span style={{ fontSize: 12, fontWeight: 600, color: "#6b7280" }}>Latitude </span><span style={{ fontSize: 22, fontWeight: 800, color: "#0a0a0a" }}>{coords.lat}</span></div>
                            <div><span style={{ fontSize: 12, fontWeight: 600, color: "#6b7280" }}>Longitude </span><span style={{ fontSize: 22, fontWeight: 800, color: "#0a0a0a" }}>{coords.lng}</span></div>
                          </div>
                        </div>
                        {plus && (
                          <div className="text-center text-xs mt-2" style={{ color: "#6b7280" }}>Google Plus Code (if they use Google Maps): <span style={{ fontWeight: 700, color: "#111" }}>{plus}</span></div>
                        )}
                      </>
                    ) : (
                      <div className="text-sm font-semibold" style={{ color: "#111" }}>Location found.</div>
                    )}
                    <div className="flex gap-2 mt-2">
                      <button type="button" onClick={copyLoc} className="flex-1 flex items-center justify-center gap-1 rounded-md border font-bold text-sm" style={{ borderColor: catBorder, padding: "9px 8px", color: "#111" }}>
                        <Copy className="h-4 w-4" /> {copied ? "Copied" : "Copy"}
                      </button>
                      <a href={`https://wa.me/?text=${encodeURIComponent(locText())}`} target="_blank" rel="noopener noreferrer" className="flex-1 flex items-center justify-center gap-1 rounded-md border font-bold text-sm" style={{ borderColor: "#1faa53", padding: "9px 8px", color: "#1faa53" }}>
                        <MessageCircle className="h-4 w-4" /> WhatsApp
                      </a>
                      {mapUrl && (
                        <a href={mapUrl} target="_blank" rel="noopener noreferrer" className="flex-1 flex items-center justify-center gap-1 rounded-md border font-bold text-sm" style={{ borderColor: catBorder, padding: "9px 8px", color: "#111" }}>
                          <MapPin className="h-4 w-4" /> Map
                        </a>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* CATEGORIES — tap a heading to open; Ambulance (Public) open first */}
              {EMERGENCY_GROUPS.map((g, gi) => (
                <details
                  key={gi}
                  className="ay-acc rounded-xl border"
                  style={{ borderColor: catBorder }}
                  open={!!openCats[gi]}
                  onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setOpenCats((s) => (s[gi] === o ? s : { ...s, [gi]: o })); }}
                >
                  <summary className="flex items-center justify-between px-3 py-3 cursor-pointer">
                    <span>
                      <span className="text-sm font-extrabold uppercase tracking-wide" style={{ color: "#D21E1E" }}>{g.cat}</span>
                      <span className="text-xs ml-2" style={{ color: "#6b7280" }}>{g.sub}</span>
                    </span>
                    <ChevronDown className="h-5 w-5 ay-chev" style={{ color: "#9ca3af" }} />
                  </summary>
                  <div className="flex flex-col gap-2 px-3 pb-3">
                    {g.items.map((it, ii) => (
                      <div key={ii} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2" style={{ borderColor: rowBorder }}>
                        <div className="min-w-0">
                          {it.label ? <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "#D21E1E" }}>{it.label}</div> : null}
                          <div className="text-base font-bold">{it.number}</div>
                        </div>
                        <a href={telHref(it.tel)} className="flex items-center gap-1 rounded-md text-white font-bold shrink-0" style={{ background: "#D21E1E", padding: "9px 14px" }}>
                          <Phone className="h-4 w-4" /> Call
                        </a>
                      </div>
                    ))}
                  </div>
                </details>
              ))}

              {/* MY NUMBERS — your own saved contacts */}
              <details
                className="ay-acc rounded-xl border"
                style={{ borderColor: catBorder }}
                open={myOpen}
                onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; if (o !== myOpen) setMyOpen(o); }}
              >
                <summary className="flex items-center justify-between px-3 py-3 cursor-pointer">
                  <span>
                    <span className="text-sm font-extrabold uppercase tracking-wide" style={{ color: "#D21E1E" }}>My Numbers</span>
                    <span className="text-xs ml-2" style={{ color: "#6b7280" }}>your own contacts</span>
                  </span>
                  <ChevronDown className="h-5 w-5 ay-chev" style={{ color: "#9ca3af" }} />
                </summary>
                <div className="flex flex-col gap-2 px-3 pb-3">
                  {myNums.map((m, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2" style={{ borderColor: rowBorder }}>
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wide truncate" style={{ color: "#D21E1E" }}>{m.name}</div>
                        <div className="text-base font-bold">{m.number}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <a href={telHref(m.number)} className="flex items-center gap-1 rounded-md text-white font-bold" style={{ background: "#D21E1E", padding: "9px 14px" }}>
                          <Phone className="h-4 w-4" /> Call
                        </a>
                        <button type="button" aria-label={`Remove ${m.name}`} onClick={() => delNum(i)} className="rounded-md border p-2" style={{ borderColor: catBorder, color: "#6b7280" }}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <input value={nmName} onChange={(e) => setNmName(e.target.value)} placeholder="Name (e.g. My Doctor)" maxLength={40}
                      className="flex-1 min-w-[120px] rounded-md border px-3 py-2 text-sm" style={{ borderColor: catBorder }} />
                    <input value={nmNumber} onChange={(e) => setNmNumber(e.target.value)} placeholder="Number" inputMode="tel" maxLength={24}
                      className="flex-1 min-w-[120px] rounded-md border px-3 py-2 text-sm" style={{ borderColor: catBorder }} />
                    <button type="button" onClick={addNum} className="rounded-md text-white font-bold px-4 py-2 text-sm" style={{ background: "#D21E1E" }}>Add</button>
                  </div>
                  <p className="text-[11px] text-gray-400">Saved on this phone only. Add your own doctor, ambulance, vet, or anyone you&apos;d want to reach fast.</p>
                </div>
              </details>

              <p className="text-[11px] text-gray-400 px-1 pt-1">
                Numbers are supplied by local listings — always confirm before relying on them in a real emergency.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
