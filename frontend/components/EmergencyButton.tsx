"use client";

import { useEffect, useState } from "react";
import { Phone, X, Siren, Trash2 } from "lucide-react";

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

// EmergencyButton shows a prominent red button that opens the curated St Helena
// Bay emergency numbers plus the person's own saved "My Numbers" (shared with
// the printable /emergency.html page via localStorage).
export default function EmergencyButton({
  postalCode,
  accommodationId,
}: {
  postalCode?: string;
  accommodationId?: number;
}) {
  const [open, setOpen] = useState(false);
  const [myNums, setMyNums] = useState<MyNum[]>([]);
  const [nmName, setNmName] = useState("");
  const [nmNumber, setNmNumber] = useState("");
  void postalCode;
  void accommodationId;

  useEffect(() => {
    try {
      const raw = localStorage.getItem(MY_NUMBERS_KEY);
      if (raw) setMyNums(JSON.parse(raw));
    } catch { /* ignore */ }
  }, []);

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

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-center gap-2 rounded-lg font-extrabold text-white"
        style={{ background: "#D21E1E", padding: "14px 16px", fontSize: 17, boxShadow: "0 2px 10px rgba(210,30,30,0.35)" }}
      >
        <Siren className="h-5 w-5" />
        Emergency
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.55)" }} onClick={() => setOpen(false)}>
          <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden" style={{ maxHeight: "85vh", display: "flex", flexDirection: "column" }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3" style={{ background: "#D21E1E", color: "#fff" }}>
              <div className="flex items-center gap-2 font-extrabold text-lg"><Siren className="h-5 w-5" /> Emergency Contacts</div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close"><X className="h-5 w-5" /></button>
            </div>

            <div className="overflow-y-auto p-3 space-y-3" style={{ color: "#111" }}>
              {EMERGENCY_GROUPS.map((g, gi) => (
                <div key={gi} className="rounded-xl border p-3" style={{ borderColor: "#e6e7e4" }}>
                  <div className="mb-1">
                    <span className="text-sm font-extrabold uppercase tracking-wide" style={{ color: "#D21E1E" }}>{g.cat}</span>
                    <span className="text-xs ml-2" style={{ color: "#6b7280" }}>{g.sub}</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {g.items.map((it, ii) => (
                      <div key={ii} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2" style={{ borderColor: "rgba(210,30,30,0.28)" }}>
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
                </div>
              ))}

              <div className="rounded-xl border p-3" style={{ borderColor: "#e6e7e4" }}>
                <div className="mb-1">
                  <span className="text-sm font-extrabold uppercase tracking-wide" style={{ color: "#D21E1E" }}>My Numbers</span>
                  <span className="text-xs ml-2" style={{ color: "#6b7280" }}>your own contacts</span>
                </div>
                <div className="flex flex-col gap-2">
                  {myNums.map((m, i) => (
                    <div key={i} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2" style={{ borderColor: "rgba(210,30,30,0.28)" }}>
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wide truncate" style={{ color: "#D21E1E" }}>{m.name}</div>
                        <div className="text-base font-bold">{m.number}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <a href={telHref(m.number)} className="flex items-center gap-1 rounded-md text-white font-bold" style={{ background: "#D21E1E", padding: "9px 14px" }}>
                          <Phone className="h-4 w-4" /> Call
                        </a>
                        <button type="button" aria-label={`Remove ${m.name}`} onClick={() => delNum(i)} className="rounded-md border p-2" style={{ borderColor: "#e6e7e4", color: "#6b7280" }}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <input value={nmName} onChange={(e) => setNmName(e.target.value)} placeholder="Name (e.g. My Doctor)" maxLength={40}
                      className="flex-1 min-w-[120px] rounded-md border px-3 py-2 text-sm" style={{ borderColor: "#e6e7e4" }} />
                    <input value={nmNumber} onChange={(e) => setNmNumber(e.target.value)} placeholder="Number" inputMode="tel" maxLength={24}
                      className="flex-1 min-w-[120px] rounded-md border px-3 py-2 text-sm" style={{ borderColor: "#e6e7e4" }} />
                    <button type="button" onClick={addNum} className="rounded-md text-white font-bold px-4 py-2 text-sm" style={{ background: "#D21E1E" }}>Add</button>
                  </div>
                  <p className="text-[11px] text-gray-400">Saved on this phone only. Add your own doctor, ambulance, vet, or anyone you&apos;d want to reach fast.</p>
                </div>
              </div>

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
