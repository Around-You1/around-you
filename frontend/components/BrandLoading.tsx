"use client";

// Dashboard-entry loader. Minimal on purpose — a quick brand-green spinner on the
// app's own background (matches light/dark theme, so it blends into the page it is
// loading rather than flashing a black screen) — so opening a dashboard goes
// straight to the page instead of replaying the car + skyline animation that
// already plays once on the landing screen (components/LoadingScreen).
export default function BrandLoading() {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background">
      <style>{`
        .ayl-spin{width:46px;height:46px;border-radius:50%;border:4px solid rgba(57,255,20,.22);border-top-color:#39ff14;animation:aylspin .8s linear infinite;box-shadow:0 0 14px rgba(57,255,20,.3)}
        @keyframes aylspin{to{transform:rotate(360deg)}}
      `}</style>
      <div className="ayl-spin" />
    </div>
  );
}
