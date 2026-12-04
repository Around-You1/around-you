// Feature flags for Around You.
//
// Bookings & Pre-Orders are archived (hidden) for now across the Guest, Local
// and Admin surfaces, and on the partner application form. The underlying UI,
// components and backend are all left in place — flip this to `true` to bring
// the whole feature back exactly as it was.
export const BOOKINGS_ENABLED = false;

// While bookings are off globally, open them for specific partners by name
// (case-insensitive substring match). Empty the list to disable again.
export const BOOKINGS_ALLOWED_PARTNERS = ["ezy bike rentals"];

// Whether the booking function is available for a given partner: the global
// flag above, or a name on the allowlist.
export function bookingsEnabledFor(name?: string | null): boolean {
  if (BOOKINGS_ENABLED) return true;
  const n = (name || "").trim().toLowerCase();
  return BOOKINGS_ALLOWED_PARTNERS.some((p) => n.includes(p));
}

// True when bookings are available for anyone at all (for global UI such as the
// "Bookings I have made" button).
export const BOOKINGS_ANY_ENABLED = BOOKINGS_ENABLED || BOOKINGS_ALLOWED_PARTNERS.length > 0;
