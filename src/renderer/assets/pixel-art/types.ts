// Shared types for the pixel-art unit sprites and terrain tiles.
//
// A `PixelGrid` is the raw source form an artist edits: GRID_SIZE rows of
// GRID_SIZE single-character cells. Each char is looked up at bake time — see
// `palette.ts` for the unit palette and the 1–6 team-ramp contract, and
// `../../sprites.ts` for the char→RGBA rasteriser. Keeping the authored form a
// plain `string[]` means the art is diffable in review and testable without a
// canvas (validators in `validate.ts` operate on the grid directly).

/** GRID_SIZE strings, each exactly GRID_SIZE chars. Row 0 is the top; col 0 is the left. */
export type PixelGrid = string[];

/** Every sprite and tile is authored on a 40×40 field (scaled to the tile at draw). */
export const GRID_SIZE = 40;
