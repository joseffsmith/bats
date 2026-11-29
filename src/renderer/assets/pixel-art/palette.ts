// Fixed palette + team-ramp contract for the unit sprites.
//
// A sprite grid (see `types.ts`) is a field of single-char cells. At bake time
// every char resolves to an RGBA colour through one of four routes:
//
//   '.'             → transparent (the sprite sits on a tile; empty cells show
//                     the terrain behind it).
//   '1'…'6'         → the *team ramp*, darkest→brightest, resolved per player
//                     at bake so one grid renders crimson for p0 and cobalt for
//                     p1 (see canvas-palette.ts). The whole body is painted from
//                     it, so a unit reads as a block of its army's colour.
//   'x' 'w'         → the under-layer: the soft ground shadow beneath land and
//                     air units, and the white wake beneath ships. Not part of
//                     the body — the outline pass and the validators skip them.
//   everything else → FIXED_PALETTE below.
//
// Grids store the body only. The bake wraps every silhouette in a 1px dark
// outline (OUTLINE) and a 1px light rim outside it (RIM) — see outline.ts — so
// the art never has to maintain either by hand, and the rim keeps units legible
// on any terrain.

/** RGBA tuple, 0–255. */
export type Rgba = readonly [number, number, number, number];

/** Team-ramp cell chars, dark→light. Resolved per-player at bake time. */
export const TEAM_CHARS = ['1', '2', '3', '4', '5', '6'] as const;
export type TeamChar = (typeof TEAM_CHARS)[number];

/** The transparent cell. */
export const TRANSPARENT = '.';

/** Outline + rim chars the bake adds around every silhouette (outline.ts). */
export const OUTLINE = 'K';
export const RIM = 'r';

/** Under-layer chars: drawn beneath the unit, outside its body. */
export const UNDERLAY_CHARS: ReadonlySet<string> = new Set(['x', 'w']);

// Fixed, shared colours. Must not collide with the team chars (1–6) or '.'.
// Hex is #rrggbb, or #rrggbbaa for the semi-transparent under-layer.
export const FIXED_PALETTE: Record<string, string> = {
  K: '#160f14', // outline — warm near-black, added around every silhouette
  r: '#f6f0c4', // rim — pale cream ring outside the outline
  E: '#262a33', // gunmetal dark — barrels, boots, slots
  F: '#3e4452', // gunmetal — rotors, struts, mounts
  G: '#66707f', // steel — wheels, hubs
  H: '#9aa6b6', // steel light
  I: '#d9e1ea', // steel highlight
  M: '#1e1a1a', // track / tyre dark
  N: '#3d3636', // track / tyre mid, belts
  f: '#f6c9a0', // skin
  e: '#d39570', // skin shadow
  J: '#1b3550', // glass dark / windows / portholes
  L: '#5fb6e6', // glass
  l: '#c9f0ff', // glass highlight
  Q: '#fffdf2', // warm white — glints, deck markings
  W: '#f4c34a', // gold — headlights, antenna tips, embers
  S: '#221c15', // soot — damage decal
  x: '#0c0a086b', // ground shadow (42% alpha)
  w: '#ffffffb3', // wake / foam (70% alpha)
} as const;

/** Parse `#rrggbb` or `#rrggbbaa` → an RGBA tuple. */
export function hexToRgba(hex: string): Rgba {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) : 255;
  return [r, g, b, a];
}

/** The set of every legal non-transparent, non-team char. */
export const FIXED_CHARS: ReadonlySet<string> = new Set(Object.keys(FIXED_PALETTE));

/** True for any char a grid is allowed to contain. */
export function isKnownChar(ch: string): boolean {
  return ch === TRANSPARENT || (TEAM_CHARS as readonly string[]).includes(ch) || FIXED_CHARS.has(ch);
}

/** True for a cell that is part of the unit itself (not empty, not under-layer). */
export function isBodyChar(ch: string): boolean {
  return ch !== TRANSPARENT && !UNDERLAY_CHARS.has(ch);
}
