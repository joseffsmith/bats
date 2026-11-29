// Outline + rim pass for the unit sprites. Pure (no canvas), so it runs in the
// node tests as well as the bake.
//
// Grids store the body only. Before rasterising, the bake wraps the body in two
// 1px rings, both outside the silhouette:
//
//   1. OUTLINE ('K') — every non-body cell 4-adjacent to a body cell;
//   2. RIM ('r')     — every remaining cell 4-adjacent to an outline cell.
//
// The rings overwrite under-layer cells (ground shadow / wake) where they meet,
// so the silhouette edge is always clean; the shadow carries on beyond them.

import type { PixelGrid } from './types';
import { OUTLINE, RIM, isBodyChar } from './palette';

const NEIGHBOURS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function ring(grid: string[][], ch: string, touches: (c: string) => boolean, skip: (c: string) => boolean): string[][] {
  const h = grid.length;
  const out = grid.map((row) => row.slice());
  for (let y = 0; y < h; y++) {
    const w = grid[y]!.length;
    for (let x = 0; x < w; x++) {
      if (skip(grid[y]![x]!)) continue;
      for (const [dx, dy] of NEIGHBOURS) {
        const c = grid[y + dy]?.[x + dx];
        if (c !== undefined && touches(c)) {
          out[y]![x] = ch;
          break;
        }
      }
    }
  }
  return out;
}

/** The grid with its outline and rim rings added (same dimensions). */
export function withOutline(grid: PixelGrid): PixelGrid {
  const cells = grid.map((row) => row.split(''));
  const outlined = ring(cells, OUTLINE, isBodyChar, isBodyChar);
  const rimmed = ring(outlined, RIM, (c) => c === OUTLINE, (c) => isBodyChar(c) || c === OUTLINE);
  return rimmed.map((row) => row.join(''));
}

/** Horizontal mirror (owner 1 faces left). */
export function mirrorGrid(grid: PixelGrid): PixelGrid {
  return grid.map((row) => row.split('').reverse().join(''));
}
