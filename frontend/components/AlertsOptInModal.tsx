"use client";

import { useEffect, useState } from "react";
import type { PushContext } from "../lib/push";

// Around You "Don't miss out!" notifications opt-in. Shown to a Local ONLY when
// their alerts are off (pushOn === false) and the device can enable them. YES
// runs the real permission request (onEnable); "Not now" snoozes it for a few
// days so we never nag. Never shown once alerts are on.
const SNOOZE_KEY = "aroundYouAlertsSnoozeUntil";
const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000; // 3 days

export default function AlertsOptInModal({
  pushOn,
  pushCtx,
  onEnable,
}: {
  pushOn: boolean;
  pushCtx: PushContext | null;
  onEnable: () => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (pushOn) { setOpen(false); return; }
    if (!pushCtx || (!pushCtx.supported && !pushCtx.needsInstall)) return;
    let snoozed = false;
    try { snoozed = Date.now() < Number(localStorage.getItem(SNOOZE_KEY) || "0"); } catch { /* ignore */ }
    if (snoozed) return;
    const t = setTimeout(() => setOpen(true), 1200);
    return () => clearTimeout(t);
  }, [pushOn, pushCtx]);

  if (!open || pushOn) return null;

  const setSnooze = () => {
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS)); } catch { /* ignore */ }
  };
  const notNow = () => { setSnooze(); setOpen(false); };
  const yes = async () => {
    if (busy) return;
    setBusy(true);
    try { await onEnable(); } catch { /* ignore */ } finally { setSnooze(); setBusy(false); setOpen(false); }
  };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(3,16,18,0.72)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ position: "relative", width: "100%", maxWidth: 380, background: "linear-gradient(180deg,#0e2638 0%,#0b2f35 60%,#09332f 100%)", border: "2px solid rgba(0,199,190,0.55)", borderRadius: 26, padding: "34px 22px 22px", boxShadow: "0 24px 60px rgba(0,0,0,0.55), 0 0 40px rgba(0,199,190,0.16)" }}>
        <div style={{ position: "absolute", top: -46, left: "50%", transform: "translateX(-50%)", width: 92, height: 92, borderRadius: "50%", background: "radial-gradient(circle at 50% 38%, #16475f 0%, #0c2e37 70%)", border: "3px solid rgba(174,236,228,0.85)", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 10px 24px rgba(0,0,0,0.45)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/around-you-pin.png" alt="Around You" style={{ width: 64, height: "auto", filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.45))" }} />
          <span style={{ position: "absolute", top: 2, right: 0, width: 30, height: 30, borderRadius: "50%", background: "#39ff14", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, border: "2px solid #0e2638" }}>🔔</span>
        </div>

        <h2 style={{ marginTop: 54, textAlign: "center", fontWeight: 900, fontSize: 30, color: "#fff", letterSpacing: 0.5 }}>
          DON&apos;T <span style={{ color: "#39ff14" }}>MISS OUT!</span>
        </h2>

        <div style={{ margin: "18px 0 0", background: "#f3fbf7", borderRadius: 14, padding: "13px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontWeight: 800, fontSize: 17, color: "#0e2638" }}>Allow Notifications</span>
          <span style={{ width: 52, height: 28, borderRadius: 20, background: "linear-gradient(180deg,#45e27a,#23b24a)", position: "relative", flex: "none" }}>
            <span style={{ position: "absolute", top: 3, right: 3, width: 22, height: 22, borderRadius: "50%", background: "#fff" }} />
          </span>
        </div>

        <div style={{ marginTop: 18, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 11, background: "rgba(255,77,79,0.15)", border: "2px solid rgba(255,90,80,0.55)", borderRadius: 14, padding: "10px 12px" }}>
            <span style={{ flex: "none", width: 34, height: 34, borderRadius: "50%", background: "#ff3b30", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17 }}>🚨</span>
            <span style={{ fontWeight: 800, fontSize: 17, color: "#ffe3e1" }}>Emergency alerts for your area</span>
          </div>
          {["Markets & events near you", "Lucky-draw wins"].map((t) => (
            <div key={t} style={{ display: "flex", alignItems: "center", gap: 11, padding: "2px" }}>
              <span style={{ flex: "none", width: 34, height: 34, borderRadius: "50%", background: "rgba(57,255,20,0.16)", border: "2px solid rgba(57,255,20,0.5)", color: "#5cff3a", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17, fontWeight: 900 }}>✓</span>
              <span style={{ fontWeight: 700, fontSize: 17, color: "#eafff9" }}>{t}</span>
            </div>
          ))}
        </div>

        <p style={{ marginTop: 14, textAlign: "center", color: "#7fcabc", fontWeight: 600, fontSize: 12.5 }}>
          No spam, no tracking — just what&apos;s happening Around You.
        </p>

        <button type="button" onClick={yes} disabled={busy} style={{ marginTop: 16, width: "100%", border: "none", borderRadius: 16, padding: "16px 0", fontWeight: 900, fontSize: 22, letterSpacing: 1, color: "#05241d", background: "linear-gradient(180deg,#5cff3a 0%,#2fd317 55%,#23b411 100%)", boxShadow: "0 8px 0 #158a0c, 0 14px 26px rgba(57,255,20,0.32)", cursor: "pointer", opacity: busy ? 0.7 : 1 }}>
          {busy ? "…" : "YES"}
        </button>
      </div>

      <button type="button" onClick={notNow} style={{ marginTop: 20, background: "none", border: "none", color: "#b6e6dc", fontWeight: 800, fontSize: 16, letterSpacing: 1, textDecoration: "underline", textUnderlineOffset: 6, cursor: "pointer" }}>
        NOT NOW
      </button>
    </div>
  );
}
