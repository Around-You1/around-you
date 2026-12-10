"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { supabase } from "@/lib/supabase";
import { getAuthenticatedBackend } from "@/lib/backend";
import { hasUnreadAlert, clearUnreadAlert } from "@/lib/alertFlag";
import LoadingScreen from "@/components/LoadingScreen";
import TutorialIntro from "@/components/tutorial/TutorialIntro";
import { useTutorial } from "@/components/tutorial/TutorialProvider";

// Landing / "About You" entry screen. Rendered client-only because the imported
// component relies on browser APIs (navigation, localStorage) that must not run
// during SSR. LoadingScreen (JHB/Table Mountain splash) covers the load, so no
// separate fallback UI is needed here.
// Tutorial intro + loading splash are archived for now (kept in the codebase so
// they can be reused elsewhere). Flip SKIP_INTRO to false to bring them back.
const SKIP_INTRO: boolean = true;

const LoginPage = dynamic(() => import("@/components/LoginPage"), {
  ssr: false,
  loading: () => null,
});

// Returns the signed-in role ("local"/"guest") when THIS is an installed-app
// launch (standalone display mode, or the ?pwa=1 start_url) by a signed-in
// Local/Guest — otherwise null (a normal browser visit, or signed out). Runs
// synchronously so the loader never flashes before the alert shortcut decides.
function iconLaunchRole(): "local" | "guest" | null {
  if (typeof window === "undefined") return null;
  try {
    const p = new URLSearchParams(window.location.search);
    const hash = window.location.hash || "";
    if (
      p.get("code") || p.get("accessCode") || p.get("role") || p.get("panel") ||
      hash.includes("access_token") || hash.includes("type=")
    ) return null;
    const standalone =
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      (navigator as unknown as { standalone?: boolean }).standalone === true ||
      p.get("pwa") === "1";
    if (!standalone) return null;
    const token = localStorage.getItem("token");
    let user: { role?: string } | null = null;
    try { user = JSON.parse(localStorage.getItem("user") || "null"); } catch { user = null; }
    if (!token || !user || !user.role) return null;
    return user.role === "LocalGuest" ? "local" : user.role === "Guest" ? "guest" : null;
  } catch {
    return null;
  }
}

export default function Page() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  // Warmed independently of next/dynamic so we know the real moment the
  // landing page's code has actually finished downloading.
  const [chunkLoaded, setChunkLoaded] = useState(false);
  const [showLoader, setShowLoader] = useState(true);
  // On a fast connection, the session check + chunk load can both finish in
  // well under a second — too fast to actually see the skylines/car. This
  // guarantees the loading screen stays up long enough to be seen, no matter
  // how quickly everything else finishes.
  const [minTimeElapsed, setMinTimeElapsed] = useState(false);
  // The guided-tutorial intro screen (logo + sound check) shows first; the rest
  // of the landing flow waits until the user taps Start or Skip.
  const [introDone, setIntroDone] = useState(SKIP_INTRO);
  const tutorial = useTutorial();
  const [bypassing, setBypassing] = useState<boolean>(() => iconLaunchRole() !== null);

  // TEMP diagnostic for the icon alert-shortcut. Shows the launch signals so we
  // can see why the shortcut does/doesn't fire. Safe to remove once confirmed.
  const [dbg, setDbg] = useState("…");
  useEffect(() => {
    (async () => {
      try {
        const sa = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
          (navigator as unknown as { standalone?: boolean }).standalone === true;
        const pwa = new URLSearchParams(window.location.search).get("pwa") === "1";
        const tok = !!localStorage.getItem("token");
        let role = "";
        let postal = "";
        try { const u = JSON.parse(localStorage.getItem("user") || "{}") || {}; role = u.role || ""; postal = String(u.postalCode || ""); } catch { /* ignore */ }
        let unread = "?";
        try {
          const res = (await getAuthenticatedBackend().notifications.recent({ postalCode: postal })) as { notifications?: { id: number }[] };
          const items = res?.notifications || [];
          const maxId = items.length ? Math.max(...items.map((n) => Number(n.id) || 0)) : 0;
          const lastSeen = parseInt(localStorage.getItem("aroundYouLastSeenNotif") || "0", 10) || 0;
          unread = `${maxId > lastSeen ? 1 : 0}(max=${maxId} seen=${lastSeen})`;
        } catch (e) { unread = "ERR:" + String((e as { message?: string })?.message || "").slice(0, 24); }
        setDbg(`sa=${sa ? 1 : 0} pwa=${pwa ? 1 : 0} tok=${tok ? 1 : 0} role=${role || "-"} unread=${unread}`);
      } catch { setDbg("dbg-err"); }
    })();
  }, []);

  // Alert/Market shortcut for the INSTALLED app (see iconLaunchRole). When opened
  // from the home-screen icon by a signed-in Local/Guest who has an unread alert,
  // skip the landing + role-select and land on the dashboard with the Messages &
  // Alerts button flickering. A plain browser visit is never standalone, so it
  // always sees the normal landing. If there is NO unread alert (seen already, or
  // past its end time), any stale app-icon badge is cleared here too.
  useEffect(() => {
    const role = iconLaunchRole();
    if (!role) { setBypassing(false); return; } // normal browser visit / signed out
    let cancelled = false;
    setBypassing(true);
    (async () => {
      // "Unread" = the newest live alert the server shows is newer than the last
      // one seen on this device, OR the badge flag the service worker set when a
      // push arrived and has not been cleared. Either one means there is an alert
      // to see, which mirrors the icon badge.
      let unread = false;
      try {
        let postal = "";
        try { postal = String((JSON.parse(localStorage.getItem("user") || "{}") || {}).postalCode || ""); } catch { postal = ""; }
        const res = (await getAuthenticatedBackend().notifications.recent({ postalCode: postal })) as { notifications?: { id: number }[] };
        const items = res?.notifications || [];
        const maxId = items.length ? Math.max(...items.map((n) => Number(n.id) || 0)) : 0;
        let lastSeen = 0;
        try { lastSeen = parseInt(localStorage.getItem("aroundYouLastSeenNotif") || "0", 10) || 0; } catch { /* ignore */ }
        if (maxId > lastSeen) unread = true;
      } catch { /* network issue — fall through to the badge flag */ }
      if (!unread) { try { unread = await hasUnreadAlert(); } catch { unread = false; } }
      if (cancelled) return;
      if (!unread) {
        try { (navigator as unknown as { clearAppBadge?: () => void }).clearAppBadge?.(); } catch { /* ignore */ }
        clearUnreadAlert();
        setBypassing(false);
        return;
      }
      try {
        getAuthenticatedBackend().events.record({ eventType: "app_icon_open", entityType: role }).catch(() => {});
      } catch { /* analytics must never block the launch */ }
      window.location.replace(role === "local" ? "/local-dashboard" : "/guest-dashboard");
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let active = true;
    import("@/components/LoginPage")
      .then(() => {
        if (active) setChunkLoaded(true);
      })
      .catch(() => {
        // The landing chunk can't be fetched (almost always: no connection).
        // Rather than spin on the loading screen forever, send the user to the
        // cached offline screen, which has the one-tap Emergency Numbers button.
        if (active) window.location.replace("/offline.html");
      });
    return () => {
      active = false;
    };
  }, []);

  // Skip the tutorial intro for scanned-QR / access-code / magic-link entries, and
  // for the Local registration deep-link (?role=local) — those users came in to do
  // something specific, not to watch the walkthrough.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const p = new URLSearchParams(window.location.search);
    const hash = window.location.hash || "";
    const authReturn = hash.includes("access_token") || hash.includes("type=");
    const wantLocal = p.get("role") === "local" || p.get("panel") === "local";
    if (p.get("code") || p.get("accessCode") || wantLocal || authReturn) setIntroDone(true);
    // The Local deep-link (?panel=local) skips the tutorial AND the loading
    // splash, landing straight on the Local page where the Emergency button is.
    if (wantLocal) setShowLoader(false);
  }, []);

  // The minimum loading-screen display time only starts once the intro is done,
  // so the car/skyline (and VO1) are actually seen after the user taps Start.
  useEffect(() => {
    if (!introDone) return;
    const timer = setTimeout(() => setMinTimeElapsed(true), 3200);
    return () => clearTimeout(timer);
  }, [introDone]);

  // First voice-over ("Welcome to Around You") plays over the loading screen.
  useEffect(() => {
    if (!SKIP_INTRO && introDone && showLoader) tutorial?.play("VO1");
  }, [introDone, showLoader, tutorial]);

  // A QR/link that carries ?accessCode=XXXXXXXXXXXX (12 chars) deep-links
  // straight to the auto-login route (kept from the old landing page).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const ac = new URLSearchParams(window.location.search).get("accessCode");
    if (ac && ac.length === 12) router.replace(`/${ac}`);
  }, [router]);

  useEffect(() => {
    let active = true;

    // Only a FRESH auth return (e.g. a Local Guest completing a magic link,
    // which arrives with tokens in the URL hash) should skip the landing and go
    // straight to /portal. A plain visit to aroundyou.co.za — even with a
    // lingering session — must show the Landing page.
    const authReturn =
      typeof window !== "undefined" &&
      (window.location.hash.includes("access_token") || window.location.hash.includes("type="));

    // QR-scan tracking: a scanned QR opens the app with ?code=… in the URL.
    // Record it (best-effort, anonymous) so scans can be reported per partner.
    try {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("code");
      if (code) {
        const role = params.get("role");
        getAuthenticatedBackend()
          .events.record({
            eventType: "qr_scan",
            actorType: "anon",
            code,
            entityType: role === "partner" ? "" : "accommodation",
          })
          .catch(() => {});
        // Older business posters encode ?code=…&role=partner. Send those straight
        // to the public business page (no sign-in) instead of the Partner login.
        if (role === "partner") {
          window.location.replace("/view?code=" + encodeURIComponent(code));
          return;
        }
      }
    } catch {
      // analytics must never break the landing page
    }

    // Magic Link (free tier) always returns to "/". The session arrives in the
    // URL; detectSessionInUrl (set in lib/supabase.ts) parses it, then
    // getSession() returns it.
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      if (data.session && authReturn) {
        router.replace("/portal"); // fresh magic-link login -> access-code entry
      } else {
        setChecking(false); // otherwise always show the Landing page
      }
    });

    // The Magic Link session can land a moment after mount while the URL hash is
    // still being parsed; catch that case too — but only for a fresh auth return.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (session && authReturn) router.replace("/portal");
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [router]);

  // Genuinely ready only once the session check has resolved (and we're not
  // about to redirect away to /portal), the landing page's code has actually
  // finished loading, AND the minimum display time has passed — never before.
  const ready = !checking && chunkLoaded && minTimeElapsed;

  // While deciding whether an icon launch with a pending alert should bypass the
  // landing, render nothing so the role-select never flashes.
  if (bypassing) return null;

  if (!SKIP_INTRO && !introDone) {
    return <TutorialIntro onDone={() => setIntroDone(true)} />;
  }

  if (showLoader) {
    return <LoadingScreen ready={ready} onFinished={() => setShowLoader(false)} />;
  }

  return (
    <>
      <LoginPage />
      <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 9999, background: "#111", color: "#39FF14", fontFamily: "monospace", fontSize: 12, lineHeight: 1.4, padding: "6px 8px", textAlign: "center", wordBreak: "break-all" }}>
        AYdbg {dbg}
      </div>
    </>
  );
}