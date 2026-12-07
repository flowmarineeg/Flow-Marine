// Operations hub access (2026-12-07): the vessel list and vessel page open for a user who can read any of these modules.
export const OPS_MODULES = ['voyages', 'rounds', 'tracking'];

/** The first Operations module the user may read, or null (partner / bookings-only users). Used for PageGuard and the menu. */
export const opsModuleOf = (can, isHidden) => OPS_MODULES.find((m) => !isHidden(m) && can(m, 'read')) || null;
