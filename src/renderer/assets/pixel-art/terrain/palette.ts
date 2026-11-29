// Fixed palette + neutral ramp for the terrain tiles.
//
// Terrain grids are the same char-grid form as the unit sprites (see
// ../types.ts) but with three differences from the unit contract:
//
//   • FULL-BLEED — every cell is opaque. Tiles butt against their neighbours
//     with no gutter, so there is no '.' transparent cell, and each tile's 1px
//     border is a single char so identical tiles seam invisibly.
//   • its own colour set — greens, blues, warm earth, cream walls, tuned to sit
//     under the 40×40 unit sprites without competing with their team colour.
//   • per-owner accents — the capturable tiles (city/hq/factory) carry team-ramp
//     cells (1–6) on the roofs / flag. They bake three ways: player 0 (crimson)
//     and player 1 (cobalt) resolve through PLAYER_COLOURS[owner].ramp; the
//     neutral tile resolves the *same* cells through NEUTRAL_RAMP (steel greys)
//     so an unowned building reads as "no team" rather than a third colour.
//
// The team-ramp chars (1–6, dark→bright) are shared verbatim with the unit
// palette; everything else here is terrain-only.

import { TEAM_CHARS } from '../palette';

/** Fixed, shared terrain colours. Chars must not collide with the team chars
 *  (1–6). Every cell a terrain grid uses must be one of these or a team char. */
export const TERRAIN_PALETTE: Record<string, string> = {
  K: '#1c1a14', // outline — trees, rock, buildings
  // ── Grass ──
  a: '#4a7e2e', // grass shadow — ground shadows under trees / buildings
  g: '#5d9a3a', // grass dark — tuft bases
  h: '#74b146', // grass base — the board's dominant green
  i: '#92c95a', // grass light
  j: '#b4df78', // grass highlight — tufts
  // ── Trees ──
  t: '#1f5a2e', // canopy shadow
  u: '#2f7a38', // canopy mid
  v: '#45994a', // canopy light
  z: '#6cbb5c', // canopy highlight
  n: '#6b4426', // trunk
  // ── Rock ──
  m: '#5d4a3e', // rock deep shadow
  o: '#86705c', // rock shadow
  p: '#ab957a', // rock lit face
  q: '#d0bfa0', // rock highlight
  Q: '#fbf8f0', // snow / foam / flowers
  // ── Sea ──
  s: '#1a4f8f', // deep water
  c: '#2669b5', // water base
  d: '#3c86d0', // water light
  b: '#8fd0f5', // wave crest
  // ── Road ──
  R: '#a0784a', // road stones / ruts
  S: '#c49a62', // road base
  T: '#ddb980', // road light
  // ── Buildings ──
  y: '#c9b48e', // wall shade
  Y: '#ead9b6', // wall
  U: '#fff3da', // wall light / columns / smoke
  X: '#2b3650', // window dark / door
  V: '#ffd76a', // window lit
  W: '#f4c34a', // gold — crest, flowers
} as const;

/** Team-ramp cells, dark→bright. Resolved per-owner at bake (see canvas-palette
 *  PLAYER_COLOURS[owner].ramp), identical contract to the unit sprites. */
export const TERRAIN_TEAM_CHARS = TEAM_CHARS;

/** Steel-grey ramp the *neutral* variant of a capturable tile bakes its 1–6
 *  accent cells through, so an unowned building reads as team-less rather than
 *  a third faction colour. Dark→bright to mirror the team ramp. */
export const NEUTRAL_RAMP: readonly [string, string, string, string, string, string] = [
  '#2c3038',
  '#474e5a',
  '#69717f',
  '#8f98a6',
  '#b8c0cc',
  '#e2e7ee',
];

/** The set of every legal terrain cell char (fixed palette ∪ team chars). Note
 *  '.' is intentionally absent — terrain is full-bleed. */
export const TERRAIN_CHARS: ReadonlySet<string> = new Set([
  ...Object.keys(TERRAIN_PALETTE),
  ...TERRAIN_TEAM_CHARS,
]);

/** True for any char a terrain grid is allowed to contain. */
export function isKnownTerrainChar(ch: string): boolean {
  return TERRAIN_CHARS.has(ch);
}
