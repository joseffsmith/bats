// Pure-data guards for the unit sprites (no canvas — runs in the node env).
// These are the objective bars the art has to clear so a future edit can't
// quietly ship a malformed or unreadable sprite:
//
//   • structural — GRID_SIZE², only known chars (dimension + palette contract);
//   • team read — ≥25% of body pixels come from the team ramp (1–6), so the
//     body actually looks like whose unit it is (shadow / wake excluded);
//   • not-a-blob — ≥3 distinct non-transparent chars (real shading, not a slab);
//   • distinct — every pair of silhouettes differs by ≥ SILHOUETTE_FLOOR cells;
//   • outline — the bake's outline + rim pass wraps the body and nothing else.
//
// SILHOUETTE_FLOOR: on the 40×40 roster the *worst* pair (transport/lander)
// sits at 120 differing body cells, so the enforced floor is 100 — a real bar
// with headroom for minor tweaks (the old 16×16 floor of 18, scaled by area,
// would be ~112).

import { describe, expect, it } from 'vitest';
import { UNIT_GRIDS } from '../src/renderer/assets/pixel-art/units/index';
import { SOOT_DECAL } from '../src/renderer/assets/pixel-art/soot';
import {
  validateGrid,
  teamPixelRatio,
  distinctChars,
  silhouetteDistance,
} from '../src/renderer/assets/pixel-art/validate';
import { mirrorGrid, withOutline } from '../src/renderer/assets/pixel-art/outline';
import { FIXED_PALETTE, OUTLINE, RIM, hexToRgba, isBodyChar } from '../src/renderer/assets/pixel-art/palette';
import { GRID_SIZE } from '../src/renderer/assets/pixel-art/types';
import type { UnitType } from '../src/engine/core/types';

const TYPES = Object.keys(UNIT_GRIDS) as UnitType[];
const SILHOUETTE_FLOOR = 100;
const MIN_TEAM_RATIO = 0.25;
const MIN_DISTINCT_CHARS = 3;

describe('pixel-art: structure', () => {
  it('covers all 14 unit types', () => {
    expect(TYPES).toHaveLength(14);
  });

  it.each(TYPES)(`%s is a valid ${GRID_SIZE}×${GRID_SIZE} grid of known chars`, (type) => {
    expect(validateGrid(type, UNIT_GRIDS[type])).toEqual([]);
  });

  it('the shared soot decal is itself a valid grid', () => {
    expect(validateGrid('soot', SOOT_DECAL)).toEqual([]);
  });
});

describe('pixel-art: readability', () => {
  it.each(TYPES)('%s is ≥25%% team-coloured', (type) => {
    expect(teamPixelRatio(UNIT_GRIDS[type])).toBeGreaterThanOrEqual(MIN_TEAM_RATIO);
  });

  it.each(TYPES)('%s uses ≥3 distinct non-transparent chars', (type) => {
    expect(distinctChars(UNIT_GRIDS[type]).size).toBeGreaterThanOrEqual(MIN_DISTINCT_CHARS);
  });
});

describe('pixel-art: silhouettes are distinct', () => {
  it(`every pair differs by ≥${SILHOUETTE_FLOOR} cells`, () => {
    const offenders: string[] = [];
    for (let i = 0; i < TYPES.length; i++) {
      for (let j = i + 1; j < TYPES.length; j++) {
        const a = TYPES[i]!;
        const b = TYPES[j]!;
        const d = silhouetteDistance(UNIT_GRIDS[a], UNIT_GRIDS[b]);
        if (d < SILHOUETTE_FLOOR) offenders.push(`${a}/${b}=${d}`);
      }
    }
    expect(offenders, `pairs below floor: ${offenders.join(', ')}`).toEqual([]);
  });
});

describe('pixel-art: outline + rim pass', () => {
  it.each(TYPES)('%s: grids store the body only (no baked-in outline or rim)', (type) => {
    const chars = UNIT_GRIDS[type].join('');
    expect(chars.includes(OUTLINE)).toBe(false);
    expect(chars.includes(RIM)).toBe(false);
  });

  it.each(TYPES)('%s: outline rings the body, rim rings the outline, body untouched', (type) => {
    const body = UNIT_GRIDS[type];
    const full = withOutline(body);
    expect(full).toHaveLength(GRID_SIZE);
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        const src = body[y]![x]!;
        const out = full[y]![x]!;
        if (isBodyChar(src)) {
          expect(out, `${type} body cell (${x},${y}) changed`).toBe(src);
          continue;
        }
        const near = (pred: (c: string) => boolean) =>
          [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
            const c = full[y + dy!]?.[x + dx!];
            return c !== undefined && pred(c);
          });
        if (out === OUTLINE) expect(near((c) => isBodyChar(c) && c !== OUTLINE && c !== RIM)).toBe(true);
        if (out === RIM) expect(near((c) => c === OUTLINE)).toBe(true);
      }
    }
  });

  it('mirroring then outlining equals outlining then mirroring', () => {
    for (const type of TYPES) {
      expect(withOutline(mirrorGrid(UNIT_GRIDS[type]))).toEqual(mirrorGrid(withOutline(UNIT_GRIDS[type])));
    }
  });

  it('the shadow and wake colours are semi-transparent, everything else opaque', () => {
    for (const [ch, hex] of Object.entries(FIXED_PALETTE)) {
      const alpha = hexToRgba(hex)[3];
      if (ch === 'x' || ch === 'w') expect(alpha, ch).toBeLessThan(255);
      else expect(alpha, ch).toBe(255);
    }
  });
});
