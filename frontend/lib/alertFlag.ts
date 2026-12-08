// Cross-context "unread alert" flag, stored in the Cache API so it is shared
// between the service worker (which sets it when a push arrives — even while the
// app is closed) and the app (which clears it once the alert has been viewed).
// It mirrors the app-icon badge, so "is there an unread alert?" and "is the
// badge showing?" stay in lock-step, and the icon-launch shortcut can rely on it.
const STORE = "ay-alert-state";
const KEY = "/__ay_unread_alert";

export async function setUnreadAlert(): Promise<void> {
  try {
    const c = await caches.open(STORE);
    await c.put(KEY, new Response(JSON.stringify({ unread: true, at: Date.now() })));
  } catch {
    /* storage unavailable — badge still works, shortcut just won't fire */
  }
}

export async function clearUnreadAlert(): Promise<void> {
  try {
    const c = await caches.open(STORE);
    await c.delete(KEY);
  } catch {
    /* ignore */
  }
}

export async function hasUnreadAlert(): Promise<boolean> {
  try {
    const c = await caches.open(STORE);
    const r = await c.match(KEY);
    if (!r) return false;
    const j = await r.json();
    return !!j.unread;
  } catch {
    return false;
  }
}
