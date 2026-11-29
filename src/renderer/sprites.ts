// Unit sprite cache — bakes the pixel-art grids into per-team, per-variant
// GRID_SIZE×GRID_SIZE (40×40) canvases at startup.
//
// The art lives as char-grids under `assets/pixel-art/` (see that dir's
// palette.ts / units / outline.ts / validate.ts). This module is the rasteriser:
// for every (type, owner, variant) it mirrors the grid for owner 1, wraps the
// body in its dark outline + light rim (outline.ts), then resolves each char to
// RGBA — team cells (1–6) through the owner's ramp, everything else through the
// fixed palette, including the semi-transparent ground shadow / wake — and
// paints a canvas via ImageData. `canvas.ts` `drawImage`s that source scaled to
// the tile (imageSmoothing off, so it stays crisp). 'damaged' dims the body's
// team + steel cells and stamps a shared soot decal on the body only. The
// orthogonal `done` flag bakes a desaturated, slightly lifted copy (the "this
// unit has acted" read) — grey rather than darker, so it can never be mistaken
// for the damaged variant; canvas.ts adds a small check badge on top.
//
// No external PNGs anymore — the sprites are generated in-repo, so there's
// nothing to await. `canvas.ts` keeps the identical `get(type, owner, variant)`
// contract, and a `toDataURL` accessor is added for Phase 3B's menu icons.
//
// JSDOM safety: if no 2d context is obtainable (node/jsdom without a canvas
// backend), every entry falls back to the old 1×1 stub host so `drawImage` is a
// visual no-op but the render code paths still run.

import type { PlayerId, UnitType } from '../engine/core/types';
import { PLAYER_COLOURS } from './canvas-palette';
import { UNIT_GRIDS } from './assets/pixel-art/units/index';
import { SOOT_DECAL } from './assets/pixel-art/soot';
import { mirrorGrid, withOutline } from './assets/pixel-art/outline';
import {
  FIXED_PALETTE,
  TEAM_CHARS,
  TRANSPARENT,
  hexToRgba,
  isBodyChar,
  type Rgba,
} from './assets/pixel-art/palette';
import { GRID_SIZE, type PixelGrid } from './assets/pixel-art/types';

export type SpriteVariant = 'clean' | 'damaged';

export type SpriteCache = {
  /** `done` selects the desaturated "already acted" bake (default false). */
  get(type: UnitType, owner: PlayerId, variant: SpriteVariant, done?: boolean): CanvasImageSource;
  /** PNG data URL of the clean sprite (Phase 3B menu icons). Null in stub mode. */
  toDataURL(type: UnitType, owner: PlayerId): string | null;
  size(): number;
  keys(): string[];
};

function cacheKey(
  type: UnitType,
  owner: PlayerId,
  variant: SpriteVariant,
  done = false,
): string {
  return `${type}-${owner}-${variant}${done ? '-done' : ''}`;
}

const UNIT_TYPES: ReadonlyArray<UnitType> = Object.keys(UNIT_GRIDS) as UnitType[];
const PLAYERS: ReadonlyArray<PlayerId> = [0, 1];
const VARIANTS: ReadonlyArray<SpriteVariant> = ['clean', 'damaged'];

// Chars whose colour dims on the 'damaged' variant: the team ramp (1–6) plus
// the steel stops. Outline, rim, tracks, glass, gold and the under-layer keep
// their value so the beaten-up unit reads as "same shape, darker + scorched".
const DIMMED_ON_DAMAGE: ReadonlySet<string> = new Set([...TEAM_CHARS, 'E', 'F', 'G', 'H', 'I']);
const DAMAGE_DIM = 0.35; // multiply RGB by (1 - this)
const SOOT_ALPHA = 0.7; // decal blend strength over an opaque body pixel
// "Done" (acted) bake: body cells mix this far toward their own luminance, then
// lift toward a mid grey so the unit reads as switched off, not as hurt. The
// rim softens to a warm grey so the cream halo stops pulling the eye.
const DONE_DESAT = 0.82;
const DONE_LIFT: Rgba = [150, 146, 138, 255];
const DONE_LIFT_AMT = 0.22;
const DONE_RIM: Rgba = [150, 144, 128, 255];

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type AnyCtx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/** Create a drawable canvas + 2d context, or null when neither is available
 *  (node/jsdom). Prefers HTMLCanvasElement so `toDataURL` is available on the
 *  main thread; falls back to OffscreenCanvas (workers). */
function makeCanvas(w: number, h: number): { canvas: AnyCanvas; ctx: AnyCtx } | null {
  let canvas: AnyCanvas | null = null;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    canvas = c;
  } else if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(w, h);
  }
  if (!canvas) return null;
  // jsdom without a canvas backend throws from getContext rather than returning
  // null; treat either as "no context" so the cache falls back to stub hosts.
  let ctx: AnyCtx | null = null;
  try {
    ctx = canvas.getContext('2d') as AnyCtx | null;
  } catch {
    return null;
  }
  if (!ctx) return null;
  return { canvas, ctx };
}

function makeStubHost(): CanvasImageSource {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(1, 1);
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    return c;
  }
  return { width: 1, height: 1 } as unknown as CanvasImageSource;
}

function darken([r, g, b, a]: Rgba, f: number): Rgba {
  const k = 1 - f;
  return [Math.round(r * k), Math.round(g * k), Math.round(b * k), a];
}

/** Alpha-composite `over` onto `base` at strength `a` (both opaque RGB). */
function blend(base: Rgba, over: Rgba, a: number): Rgba {
  return [
    Math.round(base[0] * (1 - a) + over[0] * a),
    Math.round(base[1] * (1 - a) + over[1] * a),
    Math.round(base[2] * (1 - a) + over[2] * a),
    255,
  ];
}

/** Resolve a grid char to RGBA (null = transparent). Team cells go through the
 *  owner ramp; everything else through the fixed palette. `damaged` dims the
 *  team + steel stops. */
function resolveColour(ch: string, ramp: readonly Rgba[], damaged: boolean): Rgba | null {
  if (ch === TRANSPARENT) return null;
  const teamIdx = TEAM_CHARS.indexOf(ch as (typeof TEAM_CHARS)[number]);
  let rgba: Rgba;
  if (teamIdx >= 0) {
    rgba = ramp[teamIdx]!;
  } else {
    const hex = FIXED_PALETTE[ch];
    if (!hex) return null; // unknown char — validators reject these, but be safe
    rgba = hexToRgba(hex);
  }
  return damaged && DIMMED_ON_DAMAGE.has(ch) ? darken(rgba, DAMAGE_DIM) : rgba;
}

/** Desaturate + lift one opaque-ish body pixel for the "done" bake. */
function toDone([r, g, b, a]: Rgba): Rgba {
  const lum = 0.3 * r + 0.59 * g + 0.11 * b;
  const mix = (c: number, i: number): number => {
    const grey = c + (lum - c) * DONE_DESAT;
    return Math.round(grey + (DONE_LIFT[i]! - grey) * DONE_LIFT_AMT);
  };
  return [mix(r, 0), mix(g, 1), mix(b, 2), a];
}

/** Bake one sprite onto a fresh GRID_SIZE canvas. Returns null if no 2d context. */
function bakeSprite(
  grid: PixelGrid,
  ramp: readonly Rgba[],
  mirror: boolean,
  damaged: boolean,
  done = false,
): AnyCanvas | null {
  const made = makeCanvas(GRID_SIZE, GRID_SIZE);
  if (!made) return null;
  const { canvas, ctx } = made;
  const img = ctx.createImageData(GRID_SIZE, GRID_SIZE);
  const data = img.data;
  // Mirror first so the outline/rim and the soot decal stay in screen space.
  const body = mirror ? mirrorGrid(grid) : grid;
  const full = withOutline(body);
  for (let y = 0; y < GRID_SIZE; y++) {
    const row = full[y] ?? '';
    const bodyRow = body[y] ?? '';
    for (let x = 0; x < GRID_SIZE; x++) {
      const ch = row[x] ?? TRANSPARENT;
      const onBody = isBodyChar(bodyRow[x] ?? TRANSPARENT);
      let rgba = resolveColour(ch, ramp, damaged && onBody);
      if (rgba && damaged && onBody) {
        const decalCh = SOOT_DECAL[y]?.[x] ?? TRANSPARENT;
        if (decalCh !== TRANSPARENT) {
          const soot = hexToRgba(FIXED_PALETTE[decalCh] ?? '#000000');
          rgba = blend(rgba, soot, SOOT_ALPHA);
        }
      }
      if (rgba && done) {
        if (onBody) rgba = toDone(rgba);
        else if (ch === 'r') rgba = DONE_RIM;
      }
      const i = (y * GRID_SIZE + x) * 4;
      if (!rgba) {
        data[i + 3] = 0;
        continue;
      }
      data[i] = rgba[0];
      data[i + 1] = rgba[1];
      data[i + 2] = rgba[2];
      data[i + 3] = rgba[3];
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function createSpriteCache(): SpriteCache {
  const map = new Map<string, CanvasImageSource>();
  // Probe once: if we can't get a context, the whole cache is stub hosts.
  const canBake = makeCanvas(GRID_SIZE, GRID_SIZE) !== null;
  const stub = canBake ? null : makeStubHost();

  for (const type of UNIT_TYPES) {
    const grid = UNIT_GRIDS[type];
    for (const owner of PLAYERS) {
      const ramp = PLAYER_COLOURS[owner].ramp.map(hexToRgba);
      const mirror = owner === 1;
      for (const variant of VARIANTS) {
        for (const done of [false, true]) {
          const baked =
            canBake ? bakeSprite(grid, ramp, mirror, variant === 'damaged', done) : null;
          map.set(cacheKey(type, owner, variant, done), baked ?? stub ?? makeStubHost());
        }
      }
    }
  }

  return {
    get(type, owner, variant, done = false) {
      const host = map.get(cacheKey(type, owner, variant, done));
      if (!host) throw new Error(`sprite missing: ${cacheKey(type, owner, variant, done)}`);
      return host;
    },
    toDataURL(type, owner) {
      const host = map.get(cacheKey(type, owner, 'clean'));
      // OffscreenCanvas has no toDataURL (workers use convertToBlob); return null
      // there. Stub hosts (1×1) also lack it → null, which is the documented
      // "stub mode" signal.
      if (host && typeof (host as HTMLCanvasElement).toDataURL === 'function') {
        return (host as HTMLCanvasElement).toDataURL('image/png');
      }
      return null;
    },
    size() {
      return map.size;
    },
    keys() {
      return Array.from(map.keys());
    },
  };
}
