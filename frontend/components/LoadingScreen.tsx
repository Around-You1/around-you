"use client";

import { useEffect, useRef, useState } from "react";

const LUMO = "#39FF14";

// Seasonal splash selector. 16-26 Dec shows the painted Christmas scene; the
// New Year scene (27 Dec - 3 Jan) is added later; otherwise the car loader.
function seasonalMode(): "xmas" | "newyear" | "default" {
  const d = new Date();
  const m = d.getMonth(); // 0 = Jan ... 11 = Dec
  const day = d.getDate();
  if (m === 11 && day >= 16 && day <= 26) return "xmas";
  if ((m === 11 && day >= 27) || (m === 0 && day <= 3)) return "newyear";
  return "default";
}

// How long the car takes to travel from 0% to 90% when the app is ready
// before this time is up. Tuned so the whole animation — skylines, bar,
// car — is actually visible rather than flashing past. The `ready` prop
// itself is already gated on a minimum display time in app/page.tsx, so by
// the time `ready` flips true here the bar is normally right around 90%
// already, giving a smooth final fill rather than an abrupt jump.
const RAMP_DURATION_MS = 800;

// Layout constants (percent of the stage). The combined skyline (Joburg on
// the left, Table Mountain on the right, meeting in a continuous neon line)
// spans the top. The loading bar runs from roughly the MIDDLE of the JHB
// skyline to the MIDDLE of the Table Mountain skyline, and the car rides
// along that same span at a constant size.
const BAR_LEFT = 24; // ~ horizontal centre of the JHB skyline
const BAR_WIDTH = 52; // ~24%..76% (centre of JHB .. centre of Table Mountain)
// The whole composition sits in the upper two-thirds of the screen: the skyline
// + logo rest on a baseline about a third from the top, and the loading bar sits
// two-thirds of the way down. Internal spacing (car above bar, % below bar) is
// preserved relative to the bar.
const BASELINE_BOTTOM = "63%"; // neon baseline the skyline + logo sit on (~1/3 from top)
const BAR_BOTTOM = "33%";      // loading bar sits ~2/3 of the way down the page
const PCT_BOTTOM = "27%";      // percentage sits just below the bar

interface Props {
  // True once whatever the app is actually waiting on (session check, code
  // chunk load, MINIMUM display time, etc.) has genuinely finished. The bar
  // will animate but will NEVER reach 100% until this flips true.
  ready: boolean;
  // Called after the bar has visibly completed and the fade-out finishes.
  // Use this to actually unmount the loading screen.
  onFinished: () => void;
}

export default function LoadingScreen({ ready, onFinished }: Props) {
  const [progress, setProgress] = useState(0);
  const [fadingOut, setFadingOut] = useState(false);
  const startRef = useRef<number | null>(null);

  // Smooth, time-based ramp up to 90% — linear, driven by requestAnimationFrame
  // so it plays at a steady, watchable pace regardless of how fast the network
  // actually is.
  useEffect(() => {
    if (ready) return;
    if (startRef.current === null) startRef.current = performance.now();
    let frame: number;
    const tick = (now: number) => {
      const elapsed = now - (startRef.current ?? now);
      let pct: number;
      if (elapsed < RAMP_DURATION_MS) {
        pct = (elapsed / RAMP_DURATION_MS) * 90;
      } else {
        // Keep inching 90% -> ~99% so the bar never looks frozen while the app
        // finishes loading on a slow connection.
        const over = elapsed - RAMP_DURATION_MS;
        pct = Math.min(99, 90 + 9 * (1 - Math.exp(-over / 2500)));
      }
      setProgress(pct);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ready]);

  // Once genuinely ready, snap to 100% then fade out and unmount.
  useEffect(() => {
    if (!ready) return;
    setProgress(100);
    const fadeTimer = setTimeout(() => setFadingOut(true), 150);
    const doneTimer = setTimeout(() => onFinished(), 150 + 350);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const p = progress / 100;
  const carLeft = BAR_LEFT + BAR_WIDTH * p; // car NOSE rides the bar's leading (fill) edge
  const mode = seasonalMode();

  return (
    <div
      className="ay-loading"
      style={{
        position: "fixed",
        inset: 0,
        background: "#000",
        overflow: "hidden",
        zIndex: 9999,
        opacity: fadingOut ? 0 : 1,
        transition: "opacity 300ms ease",
        pointerEvents: fadingOut ? "none" : "auto",
      }}
    >
      {mode === "xmas" ? (
        <XmasScene p={p} />
      ) : (
      <>
      <style>{`
        .ay-loading { --ay-sky-bottom: ${BASELINE_BOTTOM}; }
        @media (min-width: 768px) {
          .ay-loading { --ay-sky-bottom: 52%; }
        }
      `}</style>
      <div style={{ position: "relative", width: "100%", height: "100%" }}>
        {/* Combined skyline — Joburg (left) + Table Mountain (right) meeting in
            one continuous neon line, sitting on the shared baseline. */}
        <img
          src="/loading/skyline-v3.png"
          alt=""
          draggable={false}
          style={{
            position: "absolute",
            bottom: "var(--ay-sky-bottom)",
            left: "50%",
            transform: "translateX(-50%)",
            width: "94%",
            maxHeight: "46%",
            objectFit: "contain",
            objectPosition: "bottom",
          }}
        />

        {/* Around You logo — centred at the junction of the two skylines, its
            bottom point resting on the neon baseline. Transparent PNG. */}
        <img
          src="/loading/logo2.png"
          alt="Around You"
          draggable={false}
          style={{
            position: "absolute",
            bottom: "var(--ay-sky-bottom)",
            left: "50%",
            transform: "translateX(-50%)",
            height: "clamp(52px, 9vw, 132px)",
            width: "auto",
          }}
        />

        {/* The car — rides along the bar span, constant size */}
        <img
          src="/loading/car.png"
          alt=""
          draggable={false}
          style={{
            position: "absolute",
            bottom: `calc(${BAR_BOTTOM} + 26px)`,
            left: `${carLeft}%`,
            transform: "translateX(-100%)",
            width: "clamp(90px, 13%, 190px)",
            height: "auto",
            transition: "left 120ms linear",
          }}
        />

        {/* Loading bar — spans JHB centre to Table Mountain centre */}
        <div
          style={{
            position: "absolute",
            left: `${BAR_LEFT}%`,
            width: `${BAR_WIDTH}%`,
            bottom: BAR_BOTTOM,
            height: 26,
            borderRadius: 999,
            border: `2px solid ${LUMO}`,
            background: "rgba(57,255,20,0.08)",
            boxShadow: `0 0 14px rgba(57,255,20,0.5), inset 0 0 10px rgba(57,255,20,0.25)`,
            overflow: "hidden",
            boxSizing: "border-box",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 3,
              bottom: 3,
              left: 3,
              width: `calc((100% - 6px) * ${p})`,
              background: LUMO,
              borderRadius: 999,
              boxShadow: `0 0 16px 3px ${LUMO}`,
              transition: "width 120ms linear",
            }}
          />
        </div>

        {/* Percentage under the bar */}
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: PCT_BOTTOM,
            textAlign: "center",
            color: LUMO,
            fontWeight: 700,
            fontSize: "clamp(18px, 3vw, 28px)",
            fontFamily: "system-ui, sans-serif",
            textShadow: "0 0 10px rgba(57,255,20,0.7)",
          }}
        >
          {Math.round(progress)}%
        </div>
      </div>
      </>
      )}
    </div>
  );
}

// Painted Christmas loading scene (16-26 Dec). The gold bar is driven by the
// same `p` (0..1) as the car loader, so it fills with real load progress.
function XmasScene({ p }: { p: number }) {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
      <style>{`
        @keyframes ayx-bob{0%,100%{transform:translateX(-50%) translateY(0) rotate(-1.5deg)}50%{transform:translateX(-50%) translateY(-12px) rotate(1.5deg)}}
        @keyframes ayx-shine{0%{left:-60px}100%{left:100%}}
      `}</style>
      <img src="/loading/xmas/bg.jpg" alt="" draggable={false}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 22%" }} />
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "34%", pointerEvents: "none",
        background: "linear-gradient(to top, rgba(30,50,20,.55), rgba(30,50,20,.12) 55%, transparent)" }} />
      <div style={{ position: "absolute", top: "3%", left: 0, right: 0, textAlign: "center" }}>
        <img src="/loading/xmas/icon.png" alt="Around You" draggable={false}
          style={{ width: "30%", maxWidth: 140, filter: "drop-shadow(0 4px 9px rgba(0,0,0,.4))" }} />
        <div style={{ marginTop: 2, fontWeight: 800, fontSize: "clamp(22px,7vw,30px)", color: "#fff", letterSpacing: ".5px",
          fontFamily: "system-ui, sans-serif", textShadow: "0 2px 0 #0c5e2a, 0 3px 7px rgba(0,0,0,.45)" }}>
          Around <span style={{ color: "#8ef0a7" }}>You</span>
        </div>
        <div style={{ fontSize: "clamp(10px,3vw,12px)", fontWeight: 700, letterSpacing: 3, color: "#fff", marginTop: 2,
          fontFamily: "system-ui, sans-serif", textShadow: "0 2px 4px rgba(0,0,0,.6)" }}>
          STAY · EAT · ENJOY · EXPLORE
        </div>
      </div>
      <img src="/loading/xmas/santa.png" alt="" draggable={false}
        style={{ position: "absolute", left: "50%", bottom: "42%", width: "31%", maxWidth: 150, transformOrigin: "bottom center",
          filter: "drop-shadow(0 10px 10px rgba(0,0,0,.35))", animation: "ayx-bob 2.6s ease-in-out infinite" }} />
      <div style={{ position: "absolute", left: 0, right: 0, bottom: "4.5%", textAlign: "center", padding: "0 7%", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ position: "relative", height: 22, borderRadius: 14, background: "linear-gradient(#b9791b,#8a5712)",
          boxShadow: "0 2px 6px rgba(0,0,0,.35), inset 0 2px 3px rgba(0,0,0,.3)", overflow: "hidden", border: "2px solid #6f4610" }}>
          <div style={{ position: "absolute", left: 0, top: 0, height: "100%", width: (p * 100) + "%", borderRadius: 12,
            background: "linear-gradient(#ffe27a,#ffb41e 55%,#f59a12)", boxShadow: "0 0 10px rgba(255,200,60,.7)", transition: "width 120ms linear" }}>
            <div style={{ position: "absolute", left: 3, right: 3, top: 2, height: 6, borderRadius: 8, background: "rgba(255,255,255,.55)" }} />
          </div>
          <div style={{ position: "absolute", top: 0, height: "100%", width: 46,
            background: "linear-gradient(90deg,transparent,rgba(255,255,255,.6),transparent)", animation: "ayx-shine 2.6s infinite linear" }} />
        </div>
        <div style={{ marginTop: 9, color: "#fff", fontWeight: 700, fontSize: "clamp(14px,4vw,16px)", letterSpacing: ".5px",
          textShadow: "0 2px 4px rgba(0,0,0,.6)" }}>Loading your neighbourhood…</div>
        <div style={{ marginTop: 4, fontWeight: 800, fontSize: "clamp(22px,7vw,26px)", color: "#16a34a", letterSpacing: ".5px",
          textShadow: "-2px -2px 0 #fff,2px -2px 0 #fff,-2px 2px 0 #fff,2px 2px 0 #fff,0 -2px 0 #fff,0 2px 0 #fff,-2px 0 0 #fff,2px 0 0 #fff,0 4px 8px rgba(0,0,0,.4)" }}>Merry Christmas</div>
      </div>
    </div>
  );
}
