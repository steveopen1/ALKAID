/**
 * Shared active style for module navigation and sidebar navigation items.
 * Keeping this in one place prevents the top bar and sidebar selections from
 * drifting apart (both must show the same border, tint and left indicator).
 */
export const NAV_ACTIVE_CLASS =
  "border border-ring/30 bg-ring/[0.04] font-medium text-foreground relative before:absolute before:left-0.5 before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-full before:bg-ring before:shadow-[0_0_8px_rgba(129,167,255,0.65)]";
