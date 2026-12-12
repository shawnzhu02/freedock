/** The fonts Settings > Look offers. All but the Windows one ship with the app (see main.tsx). */
export const FONTS = [
  { id: "inter", name: "Inter", family: '"Inter Variable"' },
  { id: "geist", name: "Geist", family: '"Geist Variable"' },
  { id: "figtree", name: "Figtree", family: '"Figtree Variable"' },
  { id: "manrope", name: "Manrope", family: '"Manrope Variable"' },
  { id: "dmsans", name: "DM Sans", family: '"DM Sans Variable"' },
  { id: "windows", name: "Segoe (Windows)", family: '"Segoe UI Variable Text"' },
] as const;

/** An id it doesn't know (none yet, or edited by hand) draws as the first. */
export const fontDef = (id: string | undefined) => FONTS.find((f) => f.id === id) ?? FONTS[0];
