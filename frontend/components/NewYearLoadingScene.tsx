"use client";

// Painted Happy New Year loading scene (27 Dec - 3 Jan). The Around You pin flies
// like the champagne cork, arcing from the bottle (left) up and over to the right
// in time with the loading bar. `p` is 0..1 from the host loader.
export default function NewYearLoadingScene({ p }: { p: number }) {
  const q = Math.max(0, Math.min(1, p));
  const xS = 0.34, xE = 0.72, yS = 0.56, yE = 0.47, lift = 0.2;
  const cx = (xS + q * (xE - xS)) * 100;
  const cy = ((yS + q * (yE - yS)) - lift * Math.sin(q * Math.PI)) * 100;
  const rot = q * 720;
  return (
    <div style={{ position: "fixed", inset: 0, width: "100%", height: "100%", overflow: "hidden",
      background: "linear-gradient(#a9cf86,#8fbb66 60%,#7ba956)", zIndex: 9999, display: "flex", flexDirection: "column" }}>
      <style>{`@keyframes ayny-shine{0%{left:-60px}100%{left:100%}}`}</style>
      <div style={{ position: "relative", width: "100%", aspectRatio: "756 / 1128" }}>
        <img src="/loading/newyear/bg.jpg" alt="" draggable={false} style={{ display: "block", width: "100%" }} />
        <img src="/loading/newyear/icon.png" alt="Around You" draggable={false}
          style={{ position: "absolute", left: cx + "%", top: cy + "%", width: "13%", maxWidth: 92,
            transform: "translate(-50%,-50%) rotate(" + rot + "deg)", filter: "drop-shadow(0 4px 7px rgba(0,0,0,.4))" }} />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, bottom: "6%", padding: "0 8%", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ position: "relative", height: 22, borderRadius: 14, background: "linear-gradient(#b9791b,#8a5712)",
          boxShadow: "0 2px 6px rgba(0,0,0,.35), inset 0 2px 3px rgba(0,0,0,.3)", overflow: "hidden", border: "2px solid #6f4610" }}>
          <div style={{ position: "absolute", left: 0, top: 0, height: "100%", width: (q * 100) + "%", borderRadius: 12,
            background: "linear-gradient(#ffe27a,#ffb41e 55%,#f59a12)", boxShadow: "0 0 10px rgba(255,200,60,.7)", transition: "width 120ms linear" }}>
            <div style={{ position: "absolute", left: 3, right: 3, top: 2, height: 6, borderRadius: 8, background: "rgba(255,255,255,.55)" }} />
          </div>
          <div style={{ position: "absolute", top: 0, height: "100%", width: 46,
            background: "linear-gradient(90deg,transparent,rgba(255,255,255,.6),transparent)", animation: "ayny-shine 2.6s infinite linear" }} />
        </div>
        <div style={{ marginTop: 9, textAlign: "center", color: "#2b5a16", fontWeight: 800, fontSize: "clamp(14px,4vw,16px)",
          textShadow: "0 1px 2px rgba(255,255,255,.55)" }}>Loading\u2026</div>
      </div>
    </div>
  );
}
