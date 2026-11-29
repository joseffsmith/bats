// Player palette constants extracted from canvas.ts so other renderer modules
// (sprites, save/load UI, audio) can import the colours without dragging in
// the full draw pipeline.

import type { PlayerId } from '../engine/core/types';

// A 6-stop team ramp, dark→bright, resolved into the sprite grids' 1–6 cells
// at bake time (see assets/pixel-art/palette.ts). The ramp is the whole army-
// colour identity: the *body* of every unit is painted from it, so it has to
// read clearly across the crimson/cobalt divide at tile size. Six stops give
// the soft, rounded shading the 40×40 art is drawn with.
//   [0] 1 deepest shadow — undersides, slots between parts
//   [1] 2 shadow         — lower-right facing surfaces
//   [2] 3 base-dark
//   [3] 4 base           — the bulk of the body; "the" player colour
//   [4] 5 light          — top-left lit surfaces
//   [5] 6 highlight      — the brightest catch (helmet crown, turret dome)
export type TeamRamp = readonly [string, string, string, string, string, string];

export type PlayerPalette = { fill: string; letter: string; ramp: TeamRamp };

// Ramps shift hue as they climb: shadows cool and deep, lights warm (crimson
// toward orange, cobalt toward sky) so the forms read as lit rather than flat.
// `fill` is the HUD / fallback-square colour and is unchanged.
export const PLAYER_COLOURS: Record<PlayerId, PlayerPalette> = {
  0: {
    fill: '#c83030', // crimson base (unchanged — HUD/fallback squares use this)
    letter: '#fff5d0', // pale yellow letter (fallback square)
    ramp: ['#4a0c14', '#7c1622', '#b02a26', '#d8452e', '#f2733f', '#ffb27a'],
  },
  1: {
    fill: '#2860c0', // cobalt base (unchanged — HUD/fallback squares use this)
    letter: '#e6ecff', // pale blue letter (fallback square)
    // Brighter and more saturated than the HUD `fill` so cobalt hulls separate
    // from the sea blues in-game.
    ramp: ['#0d1a4a', '#16307e', '#2350b8', '#3577e0', '#5aa6f5', '#a9dcff'],
  },
};
