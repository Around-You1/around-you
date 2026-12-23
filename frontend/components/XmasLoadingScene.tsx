"use client";

// Painted Father Christmas loading scene, shown 16-26 Dec during the Local /
// Guest entry load. The gold bar is driven by `p` (0..1) from the host loader.
export default function XmasLoadingScene({ p }: { p: number }) {
  return (
    <div style={{ position: "fixed", inset: 0, width: "100%", height: "100%", overflow: "hidden", background: "#cde4f6", zIndex: 9999 }}>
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
          STAY \u00b7 EAT \u00b7 ENJOY \u00b7 EXPLORE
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
          textShadow: "0 2px 4px rgba(0,0,0,.6)" }}>Loading your neighbourhood\u2026</div>
        <div style={{ marginTop: 4, fontWeight: 800, fontSize: "clamp(22px,7vw,26px)", color: "#16a34a", letterSpacing: ".5px",
          textShadow: "-2px -2px 0 #fff,2px -2px 0 #fff,-2px 2px 0 #fff,2px 2px 0 #fff,0 -2px 0 #fff,0 2px 0 #fff,-2px 0 0 #fff,2px 0 0 #fff,0 4px 8px rgba(0,0,0,.4)" }}>Merry Christmas</div>
      </div>
    </div>
  );
}
