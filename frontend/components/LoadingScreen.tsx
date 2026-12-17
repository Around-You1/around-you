"use client";

import { useEffect, useRef, useState } from "react";

const LUMO = "#39FF14";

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
    </div>
  );
}
