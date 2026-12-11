"use client";

// Dashboard-entry loader. Deliberately MINIMAL — a quick neon spinner on the
// app's dark ground — so opening a dashboard (e.g. after tapping "Local") goes
// straight to the page instead of replaying the full car + skyline animation,
// which already plays once on the landing screen (components/LoadingScreen).
export default function BrandLoading() {
  return (
    <div className="ayl-min">
      <style>{`
        .ayl-min{min-height:100vh;width:100%;background:#000;display:flex;align-items:center;justify-content:center}
        .ayl-spin{width:46px;height:46px;border-radius:50%;border:4px solid rgba(57,255,20,.22);border-top-color:#39ff14;animation:aylspin .8s linear infinite;box-shadow:0 0 14px rgba(57,255,20,.35)}
        @keyframes aylspin{to{transform:rotate(360deg)}}
      `}</style>
      <div className="ayl-spin" />
    </div>
  );
}
