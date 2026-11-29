// Tile-grid canvas renderer.
//
// Pure-draw module: takes a GameState plus presentation state (selection,
// overlays, animation hints) and paints pixels. Owns no game state of its own
// beyond a `dirty` flag and the cached DPR-aware canvas dimensions.
//
// Layout: the map grid is centred in the viewport. The HUD bar sits at the top
// of the canvas (drawn separately by hud.ts via the same context). Unit
// rendering uses filled coloured squares plus a contrasting type letter.

import type {
  Coord,
  GameState,
  PlayerId,
  Unit,
  UnitType,
} from '../engine/core/types';
import { isVisibleTo, visibleTiles } from '../engine/queries/selectors';
import type { AnimationQueue, Anim } from './animations';
import { easeInOutCubic } from './easing';
import type { SpriteCache } from './sprites';
import { PLAYER_COLOURS } from './canvas-palette';
import { drawTerrain, type TerrainCache } from './terrain';
import { drawColourGrade } from './colour-grade';
import { drawFactorySmoke } from './terrain-fx';
import {
  DIGIT_GLYPHS,
  DIGIT_W,
  DIGIT_H,
  DIGIT_INK,
} from './assets/pixel-art/digits';
export type { PlayerPalette } from './canvas-palette';
export { PLAYER_COLOURS };

// ─────────────────────────── Constants ───────────────────────────────────────

/** Provisional tile edge (CSS px) for the initial viewport. draw() overwrites
 *  this with the map-aware fit (see fitTileSize) on the first frame; it only
 *  survives in tests that resize() but never draw(). */
const DEFAULT_TILE_SIZE = 48;

/** The page background (index.html :root --bg). Laid down as opaque pixels in
 *  full-bleed camera mode so the end-of-pipeline multiply passes (vignette,
 *  colour grade) darken the dead space around the map the way they darken the
 *  board, instead of stamping their tint onto transparent pixels — which read
 *  as a parchment-white surround against the dark mobile chrome. */
const PAGE_BG = '#0a1322';

/** Night Ops canvas type: Chakra Petch for UI text, Silkscreen for the pixel
 *  grid references. Both are self-hosted (public/fonts) and already loaded by
 *  the DOM chrome, so canvas text picks them up without its own FontFace. */
const FONT_UI = "'Chakra Petch', system-ui, sans-serif";
const FONT_PX = "'Silkscreen', ui-monospace, monospace";

/** Night Ops accents shared by the canvas overlays (mirror index.html). */
const AMBER = '#ffb547';
const AMBER_SOFT = '#ffcf87';
const NAVY = '#0a1322';
const RULE = '#2a3c5c';

/** Outer gutter (CSS px) kept clear on every side of the grid when fitting. */
const MARGIN = 12;

/** Fitted tile size is clamped to this closed range [16, 80]. 80 = 2× the
 *  40px sprite art, so the largest desktop board still scales it cleanly. */
const MIN_TILE_SIZE = 16;
const MAX_TILE_SIZE = 80;

/** Sprites draw at this fraction of tile size. The 40×40 art already fills its
 *  cell (body + outline + rim), so it only overhangs slightly — enough for
 *  silhouettes to pop above the grid without crowding neighbouring tiles. */
const SPRITE_DRAW_SCALE = 1.15;

/** Floor for the measured chrome insets: a mis-measured (near-zero) chrome
 *  height can't let the grid collide with the DOM bars. */
const MIN_INSET = 40;

/** DEFAULT vertical space reserved at the top of the canvas for the DOM chrome
 *  (mirrored player HUDs + turn indicator). The live value lives on the viewport
 *  (`insetTop`) and is overwritten by setBoardInsets from the measured chrome;
 *  this constant only seeds the initial viewport. */
export const BOARD_TOP_INSET = 110;

/** DEFAULT vertical space reserved at the bottom of the canvas for the DOM
 *  chrome (toolshelf + AI config + end-turn cluster). See BOARD_TOP_INSET. */
export const BOARD_BOTTOM_INSET = 110;

const UNIT_LETTER: Record<UnitType, string> = {
  infantry: 'I',
  recon: 'R',
  tank: 'T',
  artillery: 'A',
  copter: 'C',
  transport: 'X',
  fighter: 'F',
  bomber: 'B',
  battleship: 'S',
  cruiser: 'U',
  aatank: 'K',
  lander: 'L',
  submarine: 'M',
  carrier: 'V',
};

// ─────────────────────────── Ambient (idle-animation) gate ───────────────────

// Continuous, time-driven idle effects — the unit idle bob and the selection-
// ring dash phase here, plus water shimmer / tree sway (terrain.ts) and factory
// smoke (terrain-fx.ts) — make every rendered frame differ from the last, which
// is fatal to byte-stable screenshot goldens. `?ambient=off` (main.ts) flips
// this OFF for visual regression captures. Module-level rather than threaded
// through every draw fn to keep the churn minimal; it's set once at boot from
// `CanvasRendererDeps.ambient`. main.ts additionally freezes `performance.now`
// so terrain.ts's *internal* time reads freeze too (we don't edit terrain.ts).
let ambientEnabled = true;

/** Enable/disable continuous idle animations. See `?ambient=off`. */
export function setAmbientEnabled(on: boolean): void {
  ambientEnabled = on;
}

/** Phase source for the idle terms: real time when ambient is on, a fixed
 *  constant when off so bob/dash render identically every frame. */
function ambientPhaseMs(): number {
  return ambientEnabled ? performance.now() : 0;
}

// ─────────────────────────── Baked digit atlas ───────────────────────────────

// The on-board numerals (HP digit, capture-meter progress) are pixel glyphs
// baked once into tiny outlined canvases and blitted scaled with imageSmoothing
// off — sharp at any tile size, unlike fillText which blurs at ~10px. Each cell
// is (DIGIT_W+2)×(DIGIT_H+2): the 3×5 ink glyph inset by a 1px dark outline so
// the number reads over any terrain or sprite. Lazily built on first draw; in a
// canvas-less env (jsdom smoke tests) the build yields null and the number
// helpers no-op.

const DIGIT_CELL_W = DIGIT_W + 2;
const DIGIT_CELL_H = DIGIT_H + 2;
const DIGIT_OUTLINE = '#12100b';
const DIGIT_INK_COLOUR = '#ffffff';

let digitAtlas: (CanvasImageSource | null)[] | null | undefined;

function bakeDigit(d: number): CanvasImageSource | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = DIGIT_CELL_W;
  canvas.height = DIGIT_CELL_H;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!ctx) return null;
  const glyph = DIGIT_GLYPHS[String(d)];
  if (!glyph) return null;
  const img = ctx.createImageData(DIGIT_CELL_W, DIGIT_CELL_H);
  const data = img.data;
  const set = (x: number, y: number, hex: string): void => {
    if (x < 0 || y < 0 || x >= DIGIT_CELL_W || y >= DIGIT_CELL_H) return;
    const i = (y * DIGIT_CELL_W + x) * 4;
    data[i] = parseInt(hex.slice(1, 3), 16);
    data[i + 1] = parseInt(hex.slice(3, 5), 16);
    data[i + 2] = parseInt(hex.slice(5, 7), 16);
    data[i + 3] = 255;
  };
  // Pass 1: dark outline — dilate every ink cell by 1px into its 8 neighbours.
  for (let gy = 0; gy < DIGIT_H; gy++) {
    const row = glyph[gy] ?? '';
    for (let gx = 0; gx < DIGIT_W; gx++) {
      if (row[gx] !== DIGIT_INK) continue;
      for (let oy = 0; oy <= 2; oy++) for (let ox = 0; ox <= 2; ox++) set(gx + ox, gy + oy, DIGIT_OUTLINE);
    }
  }
  // Pass 2: ink on top, inset by the 1px outline margin.
  for (let gy = 0; gy < DIGIT_H; gy++) {
    const row = glyph[gy] ?? '';
    for (let gx = 0; gx < DIGIT_W; gx++) {
      if (row[gx] === DIGIT_INK) set(gx + 1, gy + 1, DIGIT_INK_COLOUR);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function getDigitAtlas(): (CanvasImageSource | null)[] | null {
  if (digitAtlas !== undefined) return digitAtlas;
  const first = bakeDigit(0);
  if (first === null) {
    digitAtlas = null;
    return null;
  }
  const atlas: (CanvasImageSource | null)[] = [first];
  for (let d = 1; d <= 9; d++) atlas.push(bakeDigit(d));
  digitAtlas = atlas;
  return atlas;
}

/** Scaled px width of `text` drawn by drawPixelNumber at ink height `inkH`. */
function pixelNumberWidth(text: string, inkH: number): number {
  const s = Math.max(1, inkH / DIGIT_H);
  const advance = (DIGIT_W + 1) * s; // outlines of adjacent cells touch
  return (text.length - 1) * advance + DIGIT_CELL_W * s;
}

/**
 * Blit a baked pixel number. `x`,`y` anchor per `hAlign`/`vAlign`; `inkH` is the
 * target glyph-ink height in px (the cell is slightly taller for the outline).
 * No-op when the atlas couldn't be built.
 */
function drawPixelNumber(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  inkH: number,
  hAlign: 'left' | 'right',
  vAlign: 'top' | 'bottom',
): void {
  const atlas = getDigitAtlas();
  if (!atlas) return;
  const s = Math.max(1, inkH / DIGIT_H);
  const cellW = DIGIT_CELL_W * s;
  const cellH = DIGIT_CELL_H * s;
  const advance = (DIGIT_W + 1) * s;
  const totalW = pixelNumberWidth(text, inkH);
  const startX = hAlign === 'right' ? x - totalW : x;
  const topY = vAlign === 'bottom' ? y - cellH : y;
  for (let i = 0; i < text.length; i++) {
    const d = text.charCodeAt(i) - 48;
    const cell = atlas[d];
    if (!cell) continue;
    ctx.drawImage(cell, Math.round(startX + i * advance), Math.round(topY), Math.ceil(cellW), Math.ceil(cellH));
  }
}

// ─────────────────────────── View state ──────────────────────────────────────

export type Overlay = {
  /** Tiles to highlight in the movement-range blue. */
  moveRange?: Coord[];
  /** Tiles to highlight in the attack-range red. */
  attackRange?: Coord[];
  /** Border-only trace of the FULL attack area. Indirect units set this to
   *  their whole donut so "what can I hit if I stay" stays visible even where
   *  the donut overlaps the (blue-filled) move range — the red outline carries
   *  the threat read without stacking fills into mud. Falls back to
   *  `attackRange` when absent (direct units: fringe fill and border match). */
  attackRangeBorder?: Coord[];
  /** Tiles to highlight as capturable hint. */
  capturable?: Coord[];
  /** Tiles drawn as the currently-previewed move path. */
  movePath?: Coord[];
  /** Tiles holding an enemy the selected unit can damage — drawn with red
   *  corner marks (only where that enemy is actually visible this frame). */
  targets?: Coord[];
  /** A staged-but-uncommitted move: a translucent copy of `unit` on `at`,
   *  plus an optional chip ("Tap again to move") explaining the confirm. */
  stagedGhost?: { unit: Unit; at: Coord; chip?: string } | null;
  /** Single selected unit, drawn with a yellow border. */
  selected?: Coord;
  /** Hover tile, used for the damage tooltip. */
  hover?: Coord | null;
  /** Floating damage preview. */
  /** `confirm`: the target is pinned — the next click (or Enter) fires. */
  damagePreview?: { tile: Coord; dealt: number; received: number; confirm?: boolean } | null;
  /** Action menu anchor tile + entries. */
  actionMenu?: { tile: Coord; entries: ActionMenuEntry[] } | null;
  /** Build menu (factory click): list of buildable units + affordability. */
  buildMenu?: { tile: Coord; entries: BuildMenuEntry[] } | null;
};

export type ActionMenuEntry = {
  label: 'Attack' | 'Capture' | 'Wait' | 'Unload' | 'Dive' | 'Surface';
  enabled: boolean;
};

export type BuildMenuEntry = {
  unitType: UnitType;
  label: string;
  cost: number;
  affordable: boolean;
};

export type Viewport = {
  width: number; // CSS pixels
  height: number;
  dpr: number;
  tileSize: number;
  origin: { x: number; y: number }; // top-left of grid in CSS pixels
  /** Vertical space reserved at the top for the DOM chrome (measured, live). */
  insetTop: number;
  /** Vertical space reserved at the bottom for the DOM chrome (measured, live). */
  insetBottom: number;
};

// ─────────────────────────── Public renderer API ─────────────────────────────

/**
 * Fog-of-war renderer configuration. When `on` is true the renderer draws a
 * dark mask over hidden tiles and refuses to draw enemy units whose tile is
 * not in the viewer's visibility set. The viewer defaults to
 * `state.currentPlayer` for hot-seat play; `viewerOverride` pins it to a
 * specific player (used by the `?view=p0|p1` debug param).
 */
export type FogConfig = {
  on: boolean;
  viewerOverride: PlayerId | null;
};

export type CanvasRendererDeps = {
  /** Optional procedurally-baked sprite cache. If absent, units fall back to the
   *  coloured-square renderer (used by tests with stub contexts). */
  sprites?: SpriteCache;
  /** Fog-of-war configuration. Defaults to `{ on: false, viewerOverride: null }`. */
  fog?: FogConfig;
  /** Currently-loaded map. Drives the per-map colour-grade overlay. */
  mapName?: import('./maps').MapName;
  /** Optional sheet-loaded terrain cache. Falls back to procedural per-tile. */
  terrain?: TerrainCache;
  /** Continuous idle animations (bob, dash, water, smoke). Defaults to true;
   *  the `?ambient=off` visual-regression param passes false. */
  ambient?: boolean;
  /**
   * Mobile board camera. When present it OWNS `tileSize` + `origin`: draw()
   * reads both off the camera instead of re-fitting the whole map into the
   * chrome-bounded box, and the board frame is skipped (mobile is full-bleed —
   * the board runs to the screen edges and is panned, so there is no bezel to
   * draw). Absent → the desktop path, byte-for-byte as before.
   */
  camera?: import('./camera').Camera;
};

export type CanvasRenderer = {
  readonly canvas: HTMLCanvasElement;
  resize(): Viewport;
  /**
   * Update the reserved chrome insets (measured from the DOM header/footer).
   * Clamps to a sane floor, integer-compares, and no-ops when unchanged so an
   * observer callback can't feed a render loop. The next draw() re-fits tiles.
   */
  setBoardInsets(top: number, bottom: number): void;
  /** Render the full frame given current state + overlay. */
  draw(state: GameState, overlay: Overlay, anim: AnimationQueue): void;
  /** CSS-pixel → tile coord. Returns null if outside the grid. */
  pixelToTile(px: number, py: number): Coord | null;
  /** Tile coord → top-left of tile in CSS pixels. */
  tileToPixel(c: Coord): { x: number; y: number };
  /** Current viewport metrics from the last resize. */
  getViewport(): Viewport;
};

export function createCanvasRenderer(
  canvas: HTMLCanvasElement,
  deps: CanvasRendererDeps = {},
): CanvasRenderer {
  let viewport: Viewport = computeViewport(canvas);
  const fog: FogConfig = deps.fog ?? { on: false, viewerOverride: null };
  // Only flip the module gate when the caller explicitly opts out, so the many
  // tests that construct a renderer without this dep keep the default (on).
  if (deps.ambient === false) setAmbientEnabled(false);

  function computeViewport(c: HTMLCanvasElement): Viewport {
    const dpr = window.devicePixelRatio || 1;
    // jsdom sometimes has 0 inner sizes — fall back to a sensible default.
    const w = window.innerWidth || 1024;
    const h = window.innerHeight || 768;
    c.width = Math.max(1, Math.floor(w * dpr));
    c.height = Math.max(1, Math.floor(h * dpr));
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    // tileSize is provisional (draw() re-fits it map-aware); origin is set once
    // the map size is known, recomputed each draw. Insets seed from the default
    // constants — setBoardInsets overwrites them from the measured DOM chrome.
    return {
      width: w,
      height: h,
      dpr,
      tileSize: DEFAULT_TILE_SIZE,
      origin: { x: 0, y: 0 },
      insetTop: BOARD_TOP_INSET,
      insetBottom: BOARD_BOTTOM_INSET,
    };
  }

  function originFor(state: GameState, vp: Viewport): { x: number; y: number } {
    const map = state.map;
    const rows = map.length;
    const cols = map[0]?.length ?? 0;
    const gridW = cols * vp.tileSize;
    const gridH = rows * vp.tileSize;
    const x = Math.floor((vp.width - gridW) / 2);
    // Centre the grid inside the chrome-bounded area: between the measured top
    // inset and (height - bottom inset). Clamp to never overlap the top chrome.
    const usableH = vp.height - vp.insetTop - vp.insetBottom;
    const y = Math.max(
      vp.insetTop + 8,
      vp.insetTop + Math.floor((usableH - gridH) / 2),
    );
    return { x, y };
  }

  function resize(): Viewport {
    // Preserve the measured insets across a resize — the DOM chrome's height is
    // reported independently by the ResizeObserver (setBoardInsets), and a
    // window resize shouldn't stomp it back to the defaults.
    const prev = viewport;
    viewport = computeViewport(canvas);
    viewport.insetTop = prev.insetTop;
    viewport.insetBottom = prev.insetBottom;
    // The camera's clamps are all expressed against the view size, so a resize
    // has to re-clamp zoom and pan (a wider screen may now fit the whole map).
    deps.camera?.resize();
    return viewport;
  }

  function setBoardInsets(top: number, bottom: number): void {
    const t = Math.max(MIN_INSET, Math.round(top));
    const b = Math.max(MIN_INSET, Math.round(bottom));
    // Forwarded BEFORE the no-op guard: the very first report may coincide with
    // the seeded defaults, and the camera must still learn its band (it boots
    // lazily off exactly these numbers). setBand is pure arithmetic, so an
    // idempotent extra call costs nothing and can't feed the observer loop.
    deps.camera?.setBand(t, b);
    // Integer-compare + no-op guard: the caller is a ResizeObserver, and
    // re-writing an unchanged value could churn (observer → layout → observer).
    if (t === viewport.insetTop && b === viewport.insetBottom) return;
    viewport.insetTop = t;
    viewport.insetBottom = b;
  }

  function pixelToTile(px: number, py: number): Coord | null {
    const vp = viewport;
    const { x: ox, y: oy } = vp.origin;
    if (px < ox || py < oy) return null;
    const tx = Math.floor((px - ox) / vp.tileSize);
    const ty = Math.floor((py - oy) / vp.tileSize);
    if (tx < 0 || ty < 0) return null;
    return { x: tx, y: ty };
  }

  function tileToPixel(c: Coord): { x: number; y: number } {
    const vp = viewport;
    return {
      x: vp.origin.x + c.x * vp.tileSize,
      y: vp.origin.y + c.y * vp.tileSize,
    };
  }

  function draw(state: GameState, overlay: Overlay, anim: AnimationQueue): void {
    const vp = viewport;
    // Re-fit the tile size every frame: it depends on the map dimensions (which
    // computeViewport can't see) plus the viewport + measured insets, any of
    // which may have changed since the last frame. Cheap arithmetic.
    const rows = state.map.length;
    const cols = state.map[0]?.length ?? 0;
    if (deps.camera) {
      // Mobile: the camera owns the transform. It re-clamps against the live map
      // and view size inside tick(), so a mid-game map swap needs no notice here.
      deps.camera.tick(performance.now());
      vp.tileSize = deps.camera.tileSize();
      vp.origin = deps.camera.origin();
    } else {
      vp.tileSize = fitTileSize(cols, rows, vp.width, vp.height, vp.insetTop, vp.insetBottom);
      vp.origin = originFor(state, vp);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
    // Nearest-neighbour scaling: the unit PNGs are authored at 48px and the fit
    // routinely up/down-scales them; crisp pixels beat bilinear mush here (and
    // Phase 3's pixel art will want the same). Context state, so once per frame
    // suffices — the later shake setTransform doesn't reset it.
    ctx.imageSmoothingEnabled = false;
    // Transparent clear — the body background (warm dark + noise) shows
    // through, unifying the canvas with the DOM chrome.
    ctx.clearRect(0, 0, vp.width, vp.height);
    // Full-bleed (camera) mode additionally lays the page background down as
    // real pixels. The multiply passes at the end of the pipeline (vignette,
    // colour grade) deposit their tint colour wherever the canvas is still
    // transparent, which painted the dead space around a small map
    // parchment-white — jarring between the dark HUD strip and tray. Opaque
    // page-colour pixels multiply DARKER like every other pixel, so the board
    // floats on the same warm near-black as the menus. Desktop keeps the bare
    // transparent clear: its framed-board-on-a-light-table look is the
    // established aesthetic there and the chrome is built against it.
    if (deps.camera) {
      ctx.fillStyle = PAGE_BG;
      ctx.fillRect(0, 0, vp.width, vp.height);
      drawBlueprintGrid(ctx, vp);
    }

    // Apply camera shake: translate the drawing transform a couple pixels so
    // big-damage hits feel impactful. We add to the dpr-scaled transform.
    const shake = anim.shakeOffset();
    if (shake.dx !== 0 || shake.dy !== 0) {
      ctx.setTransform(
        vp.dpr,
        0,
        0,
        vp.dpr,
        Math.round(shake.dx * vp.dpr),
        Math.round(shake.dy * vp.dpr),
      );
    }

    const viewer: PlayerId = fog.viewerOverride ?? state.currentPlayer;
    // Full-bleed on mobile: the board is bigger than the screen and pans under
    // the chrome, so a bezel drawn around the grid bounds would be off-screen
    // half the time and slice through the board the rest. Vignette, colour grade
    // and the winner banner are viewport-anchored and stay in both modes.
    if (!deps.camera) drawBoardFrame(ctx, state, vp);
    drawTerrain(ctx, state, vp, deps.terrain);
    drawOverlays(ctx, vp, overlay);
    drawUnits(ctx, state, vp, anim, overlay, deps.sprites, fog.on ? viewer : null);
    // Skip the continuous smoke pass entirely when ambient is off (visual
    // goldens) — a frozen puff would still be deterministic, but omitting it
    // keeps the reference image clean.
    if (ambientEnabled) drawFactorySmoke(ctx, state, vp);
    if (fog.on) drawFogMask(ctx, state, vp, viewer);
    // Desktop's surround is the transparent canvas over the page's navy
    // blueprint grid; a multiply pass would stamp its tint onto those
    // transparent pixels (the old beige "light table"), so clip the two board
    // passes to the framed board there. Mobile lays opaque page pixels first.
    ctx.save();
    if (!deps.camera) clipToBoard(ctx, state, vp);
    drawVignette(ctx, vp);
    drawColourGrade(ctx, vp, deps.mapName);
    ctx.restore();
    drawWinnerBanner(ctx, state, vp);
  }

  return {
    canvas,
    resize,
    setBoardInsets,
    draw,
    pixelToTile,
    tileToPixel,
    getViewport(): Viewport {
      return viewport;
    },
  };
}

// ─────────────────────────── Drawing primitives ──────────────────────────────

/** Night Ops board mount: the grid sits in a 1px amber ring, a 3px navy gap
 *  and an outer steel ring (the design's triple box-shadow), with amber corner
 *  ticks and Silkscreen grid references — A, B, C… along the top and 1, 2, 3…
 *  down the left — on the blueprint margin. Desktop only (see draw()). */
function drawBoardFrame(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  vp: Viewport,
): void {
  const map = state.map;
  const cols = map[0]?.length ?? 0;
  const rows = map.length;
  const ts = vp.tileSize;
  const gridW = cols * ts;
  const gridH = rows * ts;
  const ox = vp.origin.x;
  const oy = vp.origin.y;

  // Soft drop shadow + navy plate under the rings.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = NAVY;
  ctx.fillRect(ox - 5, oy - 5, gridW + 10, gridH + 10);
  ctx.restore();

  // Outer steel ring (5px out), inner amber ring (hugging the grid).
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = RULE;
  ctx.strokeRect(ox - 4.5, oy - 4.5, gridW + 9, gridH + 9);
  ctx.strokeStyle = AMBER;
  ctx.strokeRect(ox - 0.5, oy - 0.5, gridW + 1, gridH + 1);
  // Amber corner ticks on the outer ring.
  ctx.lineWidth = 2;
  const arm = 10;
  const fx = ox - 5;
  const fy = oy - 5;
  const fw = gridW + 10;
  const fh = gridH + 10;
  bracket(ctx, fx, fy, arm, arm);
  bracket(ctx, fx + fw, fy, -arm, arm);
  bracket(ctx, fx, fy + fh, arm, -arm);
  bracket(ctx, fx + fw, fy + fh, -arm, -arm);
  ctx.restore();

  drawGridRefs(ctx, cols, rows, vp);
}

/** Column letters (A…Z, AA…) for grid references. */
export function columnRef(x: number): string {
  let n = x;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** Silkscreen grid references in the margin outside the frame rings. */
function drawGridRefs(
  ctx: CanvasRenderingContext2D,
  cols: number,
  rows: number,
  vp: Viewport,
): void {
  const ts = vp.tileSize;
  const size = Math.max(8, Math.min(11, Math.round(ts * 0.16)));
  const gap = 6 + Math.ceil(size / 2) + 2; // clear of the 5px rings
  ctx.save();
  ctx.font = `${size}px ${FONT_PX}`;
  ctx.fillStyle = '#9fb0c8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let x = 0; x < cols; x++) {
    ctx.fillText(columnRef(x), vp.origin.x + x * ts + ts / 2, vp.origin.y - gap);
  }
  for (let y = 0; y < rows; y++) {
    ctx.fillText(String(y + 1), vp.origin.x - gap, vp.origin.y + y * ts + ts / 2);
  }
  ctx.restore();
}

/** Clip to the framed board (grid + rings) so board-only passes stay on it. */
function clipToBoard(ctx: CanvasRenderingContext2D, state: GameState, vp: Viewport): void {
  const cols = state.map[0]?.length ?? 0;
  const rows = state.map.length;
  ctx.beginPath();
  ctx.rect(vp.origin.x - 5, vp.origin.y - 5, cols * vp.tileSize + 10, rows * vp.tileSize + 10);
  ctx.clip();
}

/** 20px blueprint grid over the opaque mobile page fill (the desktop page gets
 *  the same grid from CSS behind its transparent canvas). */
function drawBlueprintGrid(ctx: CanvasRenderingContext2D, vp: Viewport): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(120, 170, 230, 0.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0.5; x < vp.width; x += 20) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, vp.height);
  }
  for (let y = 0.5; y < vp.height; y += 20) {
    ctx.moveTo(0, y);
    ctx.lineTo(vp.width, y);
  }
  ctx.stroke();
  ctx.restore();
}

function bracket(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dx: number,
  dy: number,
): void {
  ctx.strokeStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(x + dx, y + 0.5);
  ctx.lineTo(x + 0.5, y + 0.5);
  ctx.lineTo(x + 0.5, y + dy);
  ctx.stroke();
}

function drawOverlays(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  overlay: Overlay,
): void {
  const ts = vp.tileSize;
  // Capturable hint (faintest).
  for (const c of overlay.capturable ?? []) {
    fillTile(ctx, vp, c, 'rgba(255, 255, 120, 0.22)');
  }
  // Move range: a light cream wash with crisp per-tile edges, so "where can it
  // go" brightens the board instead of draining it (the old blue/teal wash
  // muddied the bright 40×40 terrain) and individual tiles stay countable.
  for (const c of overlay.moveRange ?? []) {
    fillTile(ctx, vp, c, 'rgba(255, 214, 150, 0.30)');
  }
  strokeTileEdges(ctx, vp, overlay.moveRange, 'rgba(255, 228, 180, 0.55)');
  // Attack range (red). Since input.ts subtracts the reachable tiles, this no
  // longer overlaps the cream fill — the two groups tile disjoint regions. A
  // translucent red over green grass blends to mud brown, so the fill is a
  // light wash plus opaque red diagonal hatching: it reads as red on any
  // terrain and leaves the tile art visible between the stripes.
  hatchTiles(ctx, vp, overlay.attackRange, 'rgba(255, 70, 56, 0.16)', 'rgba(255, 58, 46, 0.78)');
  // Crisp outline around the *union boundary* of each group, so a range reads
  // as one shape instead of a stain. Only the outer edges are stroked (a shared
  // edge between two same-group tiles is skipped). Each contour is a 2px
  // coloured line just inside the edge over a 2px dark line just outside it,
  // so it holds on both bright grass and dark sea. The red border sits above
  // the cream where they abut.
  strokeGroupBorder(ctx, vp, overlay.moveRange, 'rgba(22, 15, 20, 0.55)', 2, -1);
  strokeGroupBorder(ctx, vp, overlay.moveRange, AMBER_SOFT, 2, 1);
  const attackEdge = overlay.attackRangeBorder ?? overlay.attackRange;
  strokeGroupBorder(ctx, vp, attackEdge, 'rgba(22, 15, 20, 0.55)', 2, -1);
  strokeGroupBorder(ctx, vp, attackEdge, '#ff5a46', 2, 1);
  // Move-preview path.
  for (const c of overlay.movePath ?? []) {
    fillTile(ctx, vp, c, 'rgba(255, 181, 71, 0.42)');
  }
  // Selected unit: animated dashed ring instead of a static border.
  if (overlay.selected) {
    const px = vp.origin.x + overlay.selected.x * ts;
    const py = vp.origin.y + overlay.selected.y * ts;
    ctx.save();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = AMBER;
    // Dash pattern: 4 dashes per cycle, ~6deg/cycle phase per ms. Frozen when
    // ambient is off so the ring doesn't rotate between golden captures.
    const phase = (ambientPhaseMs() / 1000) * 30; // deg/s
    ctx.setLineDash([Math.max(6, ts * 0.18), Math.max(4, ts * 0.12)]);
    ctx.lineDashOffset = -phase;
    // Slightly inset rounded square — easier on the eye than a hard corner.
    const inset = 2;
    const r = Math.max(3, ts * 0.10);
    roundedStroke(ctx, px + inset, py + inset, ts - inset * 2, ts - inset * 2, r);
    ctx.restore();
  }
}

function roundedStroke(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.stroke();
}

function fillTile(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  c: Coord,
  fill: string,
): void {
  const ts = vp.tileSize;
  const px = vp.origin.x + c.x * ts;
  const py = vp.origin.y + c.y * ts;
  ctx.fillStyle = fill;
  ctx.fillRect(px, py, ts, ts);
}

/**
 * Stroke only the OUTER boundary of a group of same-coloured overlay tiles: for
 * each cell, an edge is drawn only when the neighbour on that side isn't also in
 * the group (a cheap O(4n) neighbour-set lookup). The result is a single crisp
 * contour around the union instead of a grid of boxed cells — the fix that lets
 * a range read as a shape. Coords are integer tile indices and origin/tileSize
 * are integers, so the 0.5px inset keeps the 1px line pixel-crisp.
 */
function strokeGroupBorder(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  coords: Coord[] | undefined,
  stroke: string,
  width = 1,
  /** Distance of the line's centre INSIDE the group edge (negative = outside). */
  inset = width / 2,
): void {
  if (!coords || coords.length === 0) return;
  const ts = vp.tileSize;
  const inSet = new Set(coords.map((c) => `${c.x},${c.y}`));
  const has = (x: number, y: number): boolean => inSet.has(`${x},${y}`);
  const o = inset;
  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.lineCap = 'square';
  ctx.beginPath();
  for (const c of coords) {
    const px = vp.origin.x + c.x * ts;
    const py = vp.origin.y + c.y * ts;
    if (!has(c.x, c.y - 1)) { ctx.moveTo(px, py + o); ctx.lineTo(px + ts, py + o); } // top
    if (!has(c.x, c.y + 1)) { ctx.moveTo(px, py + ts - o); ctx.lineTo(px + ts, py + ts - o); } // bottom
    if (!has(c.x - 1, c.y)) { ctx.moveTo(px + o, py); ctx.lineTo(px + o, py + ts); } // left
    if (!has(c.x + 1, c.y)) { ctx.moveTo(px + ts - o, py); ctx.lineTo(px + ts - o, py + ts); } // right
  }
  ctx.stroke();
  ctx.restore();
}

/** Wash + 45° stripes over a group of tiles, clipped to the group so stripes
 *  run continuously across neighbouring tiles. Stripe pitch scales with the
 *  tile (≈5 stripes per tile) so the density reads the same at 24px and 80px. */
function hatchTiles(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  coords: Coord[] | undefined,
  wash: string,
  stripe: string,
): void {
  if (!coords || coords.length === 0) return;
  const ts = vp.tileSize;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  ctx.save();
  ctx.beginPath();
  for (const c of coords) {
    const px = vp.origin.x + c.x * ts;
    const py = vp.origin.y + c.y * ts;
    ctx.rect(px, py, ts, ts);
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px + ts);
    maxY = Math.max(maxY, py + ts);
  }
  ctx.fillStyle = wash;
  ctx.fill();
  ctx.clip();
  const pitch = Math.max(5, Math.round(ts / 5));
  ctx.strokeStyle = stripe;
  ctx.lineWidth = Math.max(1.25, ts * 0.045);
  ctx.beginPath();
  const h = maxY - minY;
  // Each stripe runs from (x, maxY) to (x + h, minY), i.e. along X + Y = x +
  // maxY. Anchor that constant to the board origin (not the group's bbox) so
  // the pattern doesn't crawl as the range changes shape between selections.
  const raw = minX - h + maxY - vp.origin.x - vp.origin.y;
  const phase = ((raw % pitch) + pitch) % pitch;
  const start = minX - h - phase;
  for (let x = start; x <= maxX; x += pitch) {
    ctx.moveTo(x, maxY);
    ctx.lineTo(x + h, minY);
  }
  ctx.stroke();
  ctx.restore();
}

/** 1px inner edge on every tile of a group — the "crisp tile edges" that keep
 *  a light wash countable tile by tile. */
function strokeTileEdges(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  coords: Coord[] | undefined,
  stroke: string,
): void {
  if (!coords || coords.length === 0) return;
  const ts = vp.tileSize;
  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const c of coords) {
    const px = vp.origin.x + c.x * ts;
    const py = vp.origin.y + c.y * ts;
    ctx.rect(px + 1.5, py + 1.5, ts - 3, ts - 3);
  }
  ctx.stroke();
  ctx.restore();
}

/** Red corner brackets on a target tile (dark under-stroke so they read on
 *  any terrain). Static — no pulse — so golden captures stay byte-stable. */
function drawTargetMarks(ctx: CanvasRenderingContext2D, vp: Viewport, c: Coord): void {
  const ts = vp.tileSize;
  const p = tileTopLeft(vp, c);
  const len = Math.max(5, Math.round(ts * 0.26));
  const w = Math.max(2, Math.round(ts * 0.06));
  const o = w / 2 + 1;
  const corners: Array<[number, number, number, number]> = [
    [p.x + o, p.y + o, 1, 1],
    [p.x + ts - o, p.y + o, -1, 1],
    [p.x + o, p.y + ts - o, 1, -1],
    [p.x + ts - o, p.y + ts - o, -1, -1],
  ];
  ctx.save();
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';
  for (const [colour, width] of [['rgba(22, 15, 20, 0.8)', w + 2], ['#ff4636', w]] as const) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const [x, y, dx, dy] of corners) {
      ctx.moveTo(x, y + dy * len);
      ctx.lineTo(x, y);
      ctx.lineTo(x + dx * len, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Staged move: the unit drawn translucent on its destination, plus an optional
 * chip beside the tile ("Tap again to move"). The chip tries above / below
 * the tile (centred, then flush to either side), clamped to the board, and
 * takes the first spot that covers no drawn unit — else the one covering the
 * fewest — so it never hides the enemy you're about to walk up to.
 */
function drawStagedGhost(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  ghost: { unit: Unit; at: Coord; chip?: string },
  sprites: SpriteCache | undefined,
  boardW: number,
  boardH: number,
  occupied: ReadonlySet<string>,
): void {
  const ts = vp.tileSize;
  const p = tileTopLeft(vp, ghost.at);
  ctx.save();
  ctx.globalAlpha = 0.62;
  let drew = false;
  if (sprites) {
    try {
      const variant = ghost.unit.hp < 50 ? 'damaged' : 'clean';
      const img = sprites.get(ghost.unit.type, ghost.unit.owner, variant);
      const drawSize = ts * SPRITE_DRAW_SCALE;
      const off = (drawSize - ts) / 2;
      ctx.drawImage(img, p.x - off, p.y - off, drawSize, drawSize);
      drew = true;
    } catch {
      drew = false;
    }
  }
  if (!drew) {
    const inset = Math.max(3, Math.floor(ts * 0.12));
    ctx.fillStyle = PLAYER_COLOURS[ghost.unit.owner].fill;
    ctx.fillRect(p.x + inset, p.y + inset, ts - inset * 2, ts - inset * 2);
  }
  ctx.restore();
  // Dashed cream frame: "this is where it WOULD stand", not a real unit.
  ctx.save();
  ctx.strokeStyle = AMBER_SOFT;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([Math.max(3, ts * 0.1), Math.max(3, ts * 0.08)]);
  ctx.strokeRect(p.x + 2.5, p.y + 2.5, ts - 5, ts - 5);
  ctx.restore();

  if (!ghost.chip) return;
  ctx.save();
  const fontPx = Math.max(11, Math.min(13, Math.round(ts * 0.26)));
  ctx.font = `700 ${fontPx}px ${FONT_UI}`;
  const padX = 8;
  const h = fontPx + 10;
  const w = Math.ceil(ctx.measureText(ghost.chip).width) + padX * 2;
  const left = vp.origin.x + 2;
  const right = vp.origin.x + boardW - 2;
  const top = vp.origin.y + 2;
  const bottom = vp.origin.y + boardH - 2;
  const clampX = (cx: number): number => Math.max(left, Math.min(cx, right - w));
  const clampY = (cy: number): number => Math.max(top, Math.min(cy, bottom - h));
  const above = p.y - h - 4;
  const below = p.y + ts + 4;
  const xs = [p.x + ts / 2 - w / 2, p.x + ts - w, p.x];
  const candidates: Array<{ x: number; y: number }> = [];
  for (const cy of [above, below]) {
    for (const cx of xs) candidates.push({ x: clampX(cx), y: clampY(cy) });
  }
  // Count drawn units (other than the ghost's own tile) under a chip rect.
  const covers = (c: { x: number; y: number }): number => {
    let n = 0;
    const tx0 = Math.floor((c.x - vp.origin.x) / ts);
    const tx1 = Math.floor((c.x + w - 1 - vp.origin.x) / ts);
    const ty0 = Math.floor((c.y - vp.origin.y) / ts);
    const ty1 = Math.floor((c.y + h - 1 - vp.origin.y) / ts);
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        if (tx === ghost.at.x && ty === ghost.at.y) continue;
        if (occupied.has(`${tx},${ty}`)) n++;
      }
    }
    // The ghost tile itself must never be covered — that's what you click.
    const overGhost = c.x < p.x + ts && c.x + w > p.x && c.y < p.y + ts && c.y + h > p.y;
    return n + (overGhost ? 100 : 0);
  };
  let best = candidates[0]!;
  let bestScore = covers(best);
  for (const c of candidates.slice(1)) {
    if (bestScore === 0) break;
    const score = covers(c);
    if (score < bestScore) {
      best = c;
      bestScore = score;
    }
  }
  const { x, y } = best;
  // Chamfered amber tag (the design's primary-button cut corners).
  const cut = Math.min(6, h / 3);
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - cut);
  ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#1a1206';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(ghost.chip, x + padX, y + h / 2 + 0.5);
  ctx.restore();
}

function drawUnits(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  vp: Viewport,
  anim: AnimationQueue,
  overlay: Overlay,
  sprites: SpriteCache | undefined,
  fogViewer: PlayerId | null,
): void {
  const ts = vp.tileSize;
  const active = anim.active();
  const moveAnimById = new Map<string, Anim>();
  const attackerIds = new Set<string>();
  const flashTargetIds = new Set<string>();
  const hpTweenById = new Map<string, Anim>();
  for (const a of active) {
    if (a.kind === 'move') moveAnimById.set(a.unitId, a);
    if (a.kind === 'attack') {
      attackerIds.add(a.attackerId);
      flashTargetIds.add(a.targetId);
    }
    if (a.kind === 'hpTween') hpTweenById.set(a.unitId, a);
  }
  // Pre-compute the viewer's visibility set once per frame when fog is on.
  const fogVisible = fogViewer !== null ? visibleTiles(state, fogViewer) : null;
  const observer: PlayerId = fogViewer ?? state.currentPlayer;
  const fogOn = fogVisible !== null;
  // Tiles where a visible enemy (of the current player) is actually drawn this
  // frame — target corner marks only land on these, so a fog-hidden enemy
  // never gets bracketed.
  const drawnEnemyTiles = new Set<string>();
  // Every tile with a drawn unit — the staged-move chip steers around these.
  const drawnUnitTiles = new Set<string>();

  for (const unit of Object.values(state.units)) {
    // Loaded cargo isn't drawn separately — its carrier renders a cargo
    // badge instead.
    if (unit.loadedIn !== undefined) continue;
    // Single masking pass via the selectors. Covers:
    //   - own units (always visible)
    //   - submerged-submarine stealth (always — independent of fog)
    //   - fog disk (when fog is on)
    //   - forest-hides-ground (when fog is on)
    if (!isVisibleTo(state, unit, observer, fogOn)) continue;
    const tileKey = `${unit.pos.x},${unit.pos.y}`;
    drawnUnitTiles.add(tileKey);
    if (unit.owner !== state.currentPlayer) drawnEnemyTiles.add(tileKey);
    drawUnit(
      ctx,
      vp,
      unit,
      moveAnimById.get(unit.id),
      attackerIds.has(unit.id),
      flashTargetIds.has(unit.id) ? anim.flashIntensity(unit.id) : 0,
      hpTweenById.get(unit.id),
      sprites,
      isUnitDone(state, unit),
    );
  }

  // Death animations: render the (now-deleted) unit fading + a small radial
  // particle explosion on its last tile.
  for (const a of active) {
    if (a.kind !== 'death') continue;
    const elapsed = performance.now() - a.startMs;
    const t = Math.max(0, Math.min(1, elapsed / a.durationMs));
    const px = vp.origin.x + a.pos.x * ts;
    const py = vp.origin.y + a.pos.y * ts;
    // Fade + slight scale-down of the underlying silhouette.
    ctx.save();
    ctx.globalAlpha = 1 - t;
    const scale = 1 - t * 0.3;
    const inset = (ts - ts * scale) / 2;
    ctx.fillStyle = '#888';
    ctx.fillRect(px + inset + 4, py + inset + 4, ts * scale - 8, ts * scale - 8);
    ctx.restore();
    // Particles. Each gets a velocity from createDeathParticles; we integrate
    // over `elapsed/1000` seconds, multiplied by tileSize for pixel-space.
    ctx.save();
    const seconds = elapsed / 1000;
    for (const p of a.particles) {
      const cx = px + p.ox * ts + p.vx * seconds * ts;
      const cy = py + p.oy * ts + p.vy * seconds * ts;
      const r = Math.max(1, ts * 0.06 * (1 - t));
      ctx.globalAlpha = Math.max(0, 1 - t);
      // Hot core fading to dark.
      const heat = 1 - t;
      const colour = heat > 0.5 ? '#ffd84a' : '#ff7a40';
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Fog-of-war ghost markers: half-opacity silhouettes for enemies last seen
  // on tiles that are now outside the viewer's vision. Memory is updated by
  // the reducer; the renderer just reads from `state.players[viewer]`.
  if (fogOn && fogVisible !== null) {
    drawGhosts(ctx, state, vp, observer, fogVisible, sprites);
  }

  // Target corner marks over the enemy sprites they bracket.
  for (const c of overlay.targets ?? []) {
    if (drawnEnemyTiles.has(`${c.x},${c.y}`)) drawTargetMarks(ctx, vp, c);
  }

  // Staged move ghost + its confirm chip.
  if (overlay.stagedGhost) {
    const cols = state.map[0]?.length ?? 0;
    const rows = state.map.length;
    drawStagedGhost(ctx, vp, overlay.stagedGhost, sprites, cols * ts, rows * ts, drawnUnitTiles);
  }

  // Attack effects (muzzle flash + projectile + impact) — drawn on top of
  // units (and any fog ghosts) so the flash and explosion read clearly.
  for (const a of active) {
    if (a.kind !== 'attack') continue;
    drawAttackEffects(ctx, vp, a);
  }

  // Capture flashes — radial pulse when a tile flips ownership.
  for (const a of active) {
    if (a.kind !== 'captureFlash') continue;
    drawCaptureFlash(ctx, vp, a);
  }

  // Floating damage labels — drawn last so they read above everything.
  for (const a of active) {
    if (a.kind !== 'damageLabel') continue;
    drawDamageLabel(ctx, vp, a);
  }

  // Damage preview tooltip.
  if (overlay.damagePreview) {
    drawDamagePreview(ctx, vp, overlay.damagePreview);
  }
}

function drawGhosts(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  vp: Viewport,
  viewer: PlayerId,
  fogVisible: Set<string>,
  sprites: SpriteCache | undefined,
): void {
  const memory = state.players[viewer].seenEnemies;
  if (memory === undefined) return;
  const ts = vp.tileSize;
  const inset = Math.max(3, Math.floor(ts * 0.12));
  const size = ts - inset * 2;
  for (const ghost of Object.values(memory)) {
    if (fogVisible.has(`${ghost.pos.x},${ghost.pos.y}`)) continue;
    const palette = PLAYER_COLOURS[ghost.owner];
    const p = tileTopLeft(vp, ghost.pos);
    ctx.save();
    ctx.globalAlpha = 0.5;
    let drewSprite = false;
    if (sprites) {
      try {
        const variant = ghost.hp < 50 ? 'damaged' : 'clean';
        const img = sprites.get(ghost.type, ghost.owner, variant);
        const drawSize = ts * SPRITE_DRAW_SCALE;
        const drawOffset = (drawSize - ts) / 2;
        ctx.drawImage(img, p.x - drawOffset, p.y - drawOffset, drawSize, drawSize);
        drewSprite = true;
      } catch {
        drewSprite = false;
      }
    }
    if (!drewSprite) {
      ctx.fillStyle = palette.fill;
      ctx.fillRect(p.x + inset, p.y + inset, size, size);
      ctx.fillStyle = palette.letter;
      ctx.font = `bold ${Math.floor(ts * 0.45)}px ${FONT_UI}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(UNIT_LETTER[ghost.type], p.x + ts / 2, p.y + ts / 2 + ts * 0.02);
    }
    ctx.restore();
  }
}

/**
 * "Done" = the CURRENT player's unit has spent its turn (moved + acted, or was
 * built this turn). The other side's flags are stale until their next turn
 * starts (the reducer only resets the incoming player), so enemy units never
 * read as done — that would claim something about a turn that isn't theirs.
 */
export function isUnitDone(state: GameState, unit: Unit): boolean {
  return unit.owner === state.currentPlayer && unit.hasMoved && unit.hasActed;
}

function drawUnit(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  unit: Unit,
  moveAnim: Anim | undefined,
  isAttacking: boolean,
  flashIntensity: number,
  hpTween: Anim | undefined,
  sprites: SpriteCache | undefined,
  done: boolean,
): void {
  const ts = vp.tileSize;
  // Resolve render position — interpolate along the move path if mid-animation.
  let renderX: number;
  let renderY: number;
  if (moveAnim && moveAnim.kind === 'move') {
    const tRaw = Math.max(
      0,
      Math.min(1, (performance.now() - moveAnim.startMs) / moveAnim.durationMs),
    );
    // Phase 6 polish: ease the full-path interpolant.
    const t = easeInOutCubic(tRaw);
    const path = moveAnim.path;
    if (path.length === 0) {
      const p = tileTopLeft(vp, unit.pos);
      renderX = p.x;
      renderY = p.y;
    } else {
      // Walk along the path proportionally.
      const totalSegs = path.length - 1;
      if (totalSegs <= 0) {
        const p0 = tileTopLeft(vp, path[0]!);
        renderX = p0.x;
        renderY = p0.y;
      } else {
        const segIdxRaw = t * totalSegs;
        const segIdx = Math.min(totalSegs - 1, Math.floor(segIdxRaw));
        const localT = segIdxRaw - segIdx;
        const a = path[segIdx]!;
        const b = path[segIdx + 1]!;
        const pa = tileTopLeft(vp, a);
        const pb = tileTopLeft(vp, b);
        renderX = pa.x + (pb.x - pa.x) * localT;
        renderY = pa.y + (pb.y - pa.y) * localT;
      }
    }
  } else {
    const p = tileTopLeft(vp, unit.pos);
    renderX = p.x;
    renderY = p.y;
    // Idle bob — subtle ±1px vertical sine wobble, phase per-unit so the
    // platoon doesn't breathe in lockstep. Done (acted) units hold still;
    // mid-MOVE units don't bob either (handled above).
    if (!done) {
      const hash = idleHash(unit.id);
      // ambientPhaseMs() freezes this to a constant when ambient is off so the
      // platoon holds still for byte-stable screenshots.
      const wobble = Math.sin(ambientPhaseMs() / 600 + hash * Math.PI * 2);
      renderY += wobble * Math.max(0.7, ts * 0.025);
    }
  }

  // Attack lunge: short horizontal jitter for the attacker. The amplitude is
  // small (~6% of tile size) so it reads as "pushing forward" rather than
  // jittering in place. Camera shake handles the impact feel.
  if (isAttacking) {
    const jitter = Math.sin(performance.now() * 0.08) * (ts * 0.06);
    renderX += jitter;
  }

  const palette = PLAYER_COLOURS[unit.owner];
  const inset = Math.max(3, Math.floor(ts * 0.12));
  const size = ts - inset * 2;

  // ── Body draw: sprite if available, else coloured rectangle fallback. ──
  // Submerged subs visible to the viewer get a ghosted (semi-transparent)
  // treatment so the player can tell a sub is dived (their own) or that a
  // spotter is exposing an enemy submerged sub.
  const submergedGhost = unit.type === 'submarine' && unit.submerged === true;
  if (submergedGhost) {
    ctx.save();
    ctx.globalAlpha = 0.45;
  }
  let drewSprite = false;
  if (sprites) {
    try {
      const variant = unit.hp < 50 ? 'damaged' : 'clean';
      const img = sprites.get(unit.type, unit.owner, variant, done);
      const drawSize = ts * SPRITE_DRAW_SCALE;
      const drawOffset = (drawSize - ts) / 2;
      ctx.drawImage(img, renderX - drawOffset, renderY - drawOffset, drawSize, drawSize);
      drewSprite = true;
    } catch {
      drewSprite = false;
    }
  }
  if (!drewSprite) {
    ctx.fillStyle = done ? '#77736b' : palette.fill;
    ctx.fillRect(renderX + inset, renderY + inset, size, size);
    // Letter only on the fallback path — sprites carry their own silhouette.
    ctx.fillStyle = palette.letter;
    ctx.font = `bold ${Math.floor(ts * 0.45)}px ${FONT_UI}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(UNIT_LETTER[unit.type], renderX + ts / 2, renderY + ts / 2 + ts * 0.02);
  }
  if (submergedGhost) {
    ctx.restore();
    // Dashed outline marks the submerged silhouette, so the ghosted sprite
    // doesn't look like a draw bug.
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(renderX + inset, renderY + inset, size, size);
    ctx.restore();
  }

  // Flash overlay on hit defender. easeOutBack intensity reaches ~1.05 mid-
  // animation, producing an overshoot that snaps back to 0.
  if (flashIntensity > 0) {
    const a = Math.max(0, Math.min(0.85, 0.85 - flashIntensity * 0.7));
    if (a > 0) {
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fillRect(renderX + inset, renderY + inset, size, size);
    }
  }

  // Done: the sprite is already the desaturated bake; a small check badge in
  // the top-right corner says "spent this turn" in a way damage never does
  // (damage = darker + soot + HP digit bottom-right). Sits left of the cargo
  // dot when a transport carries cargo so the two never overlap.
  if (done) {
    const hasCargo = unit.cargo !== undefined && unit.cargo.length > 0;
    drawDoneBadge(ctx, renderX, renderY, ts, hasCargo);
  }

  // HP bar if damaged. Tween between fromHp/toHp when an HP tween anim is
  // active for this unit so the bar slides rather than snapping.
  let displayHp = unit.hp;
  if (hpTween && hpTween.kind === 'hpTween') {
    const tt = Math.max(
      0,
      Math.min(1, (performance.now() - hpTween.startMs) / hpTween.durationMs),
    );
    displayHp = hpTween.fromHp + (hpTween.toHp - hpTween.fromHp) * easeInOutCubic(tt);
  }
  if (displayHp < 100) {
    const segments = Math.max(1, Math.ceil(displayHp / 10));
    const barH = Math.max(3, Math.floor(ts * 0.1));
    const barY = renderY + ts - barH - 2;
    const barW = ts - 6;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(renderX + 3, barY, barW, barH);
    const filled = Math.max(0, (displayHp / 100) * barW);
    ctx.fillStyle = segments >= 6 ? '#7ed957' : segments >= 3 ? '#ffd84a' : '#ff5050';
    ctx.fillRect(renderX + 3, barY, filled, barH);
    // AW-style HP numeral (1–9) bottom-right, just above the bar. Baked pixel
    // digits, not fillText — sharp at tile size. Full-HP units show neither.
    const hpDigit = Math.max(1, Math.min(9, Math.ceil(displayHp / 10)));
    const digitH = Math.max(5, Math.round(ts * 0.3));
    drawPixelNumber(ctx, String(hpDigit), renderX + ts - 3, barY - 1, digitH, 'right', 'bottom');
  }

  // Cargo indicator: small filled dot on the top-right when a transport is
  // carrying at least one unit. Renders inside the unit cell so it's visible
  // even when sprites are missing (tests use blank sprites).
  if (unit.cargo && unit.cargo.length > 0) {
    const dotR = Math.max(3, Math.floor(ts * 0.10));
    const cx = renderX + ts - dotR - 4;
    const cy = renderY + dotR + 4;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#222';
    ctx.font = `bold ${Math.floor(ts * 0.18)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(unit.cargo.length), cx, cy + 1);
  }

  // Capture progress: a mini flag-meter on the top-left — a pixel flag in the
  // capturing player's colour plus the progress number in the baked digit atlas,
  // on a dark plate so it reads over bright building tiles at 32px.
  if (unit.captureProgress > 0) {
    const numText = String(unit.captureProgress);
    const numH = Math.max(5, Math.round(ts * 0.24));
    const cellH = Math.ceil((numH * DIGIT_CELL_H) / DIGIT_H);
    const numW = pixelNumberWidth(numText, numH);
    const bx = renderX + 3;
    const by = renderY + 3;
    const poleW = Math.max(1, Math.round(cellH * 0.14));
    const pennW = Math.max(3, Math.round(cellH * 0.55));
    const pennH = Math.max(3, Math.round(cellH * 0.5));
    const gap = 2;
    const plateW = poleW + pennW + gap + numW + 4;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(bx - 1, by - 1, plateW, cellH + 2);
    // Flag: dark pole + team-coloured pennant with a thin outline.
    ctx.fillStyle = '#12100b';
    ctx.fillRect(bx, by, poleW, cellH);
    ctx.fillStyle = palette.fill;
    ctx.fillRect(bx + poleW, by, pennW, pennH);
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + poleW + 0.5, by + 0.5, pennW, pennH);
    // Progress number beside the flag.
    drawPixelNumber(ctx, numText, bx + poleW + pennW + gap, by, numH, 'left', 'top');
  }
}

/** Dark disc with a cream tick, top-right of the tile (shifted left when the
 *  cargo dot already owns that corner). Pure vector so it stays crisp at any
 *  tile size; ~22% of the tile, never under 9px so it reads on a phone. */
function drawDoneBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ts: number,
  shiftLeft: boolean,
): void {
  const r = Math.max(4.5, ts * 0.11);
  let cx = x + ts - r - 3;
  if (shiftLeft) cx -= Math.max(3, Math.floor(ts * 0.10)) * 2 + 3;
  const cy = y + r + 3;
  ctx.save();
  ctx.fillStyle = 'rgba(10, 19, 34, 0.92)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#9fb0c8';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = '#c5d3e6';
  ctx.lineWidth = Math.max(1.5, r * 0.32);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.45, cy + r * 0.02);
  ctx.lineTo(cx - r * 0.1, cy + r * 0.38);
  ctx.lineTo(cx + r * 0.5, cy - r * 0.36);
  ctx.stroke();
  ctx.restore();
}

function tileTopLeft(vp: Viewport, c: Coord): { x: number; y: number } {
  return {
    x: vp.origin.x + c.x * vp.tileSize,
    y: vp.origin.y + c.y * vp.tileSize,
  };
}

/**
 * Subtle dark vignette around the viewport edges, plus a tiny warm overlay
 * to give the board a cinematic frame without obscuring tiles. Drawn after
 * everything else; the fog mask is unaffected because the radial gradient
 * is mostly transparent in the centre.
 */
function drawVignette(ctx: CanvasRenderingContext2D, vp: Viewport): void {
  const w = vp.width;
  const h = vp.height;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  const cx = w / 2;
  const cy = h / 2;
  const r0 = Math.min(w, h) * 0.45;
  const r1 = Math.hypot(w, h) * 0.6;
  const grad = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(176,188,212,1)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** Stable [0,1) hash from a unit id for per-unit animation phase offsets. */
function idleHash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/**
 * Draw the in-flight effects derived from an AttackAnim: muzzle flash at the
 * attacker, projectile flying toward the target (straight line or parabolic
 * arc), and an impact burst on the target.
 *
 * All three effects share the AttackAnim's start time and duration. Phases:
 *   [0 .. PROJECTILE_FRACTION]            projectile flies
 *   [0 .. MUZZLE_FLASH_FRACTION]          muzzle flash visible
 *   [PROJECTILE_FRACTION .. 1.0]          impact burst
 *
 * Positions live on the anim record (frozen at enqueue time) so an attacker
 * or target dying mid-attack doesn't leave a dangling projectile.
 */
function drawAttackEffects(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  anim: import('./animations').AttackAnim,
): void {
  if (!anim.attackerPos || !anim.targetPos) return;
  const ts = vp.tileSize;
  const t = (performance.now() - anim.startMs) / anim.durationMs;
  if (t < 0 || t > 1) return;
  const a = tileTopLeft(vp, anim.attackerPos);
  const b = tileTopLeft(vp, anim.targetPos);
  const ax = a.x + ts / 2;
  const ay = a.y + ts / 2;
  const bx = b.x + ts / 2;
  const by = b.y + ts / 2;
  const projFrac = (
    anim.arc ? 0.7 : 0.45 // arcs land slightly later in their own window
  );
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.sqrt(dx * dx + dy * dy);
  // ── Muzzle flash (first ~18% of attack window) ──────────────────────────
  if (t < 0.18) {
    const flashT = t / 0.18;
    const r = ts * 0.30 * (1 - flashT);
    if (r > 0.5 && dist > 0) {
      const nx = dx / dist;
      const ny = dy / dist;
      // Position the flash just off the attacker's centre toward the target.
      const fx = ax + nx * ts * 0.18;
      const fy = ay + ny * ts * 0.18;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const grad = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
      grad.addColorStop(0, 'rgba(255,240,180,0.95)');
      grad.addColorStop(0.4, 'rgba(255,180,60,0.55)');
      grad.addColorStop(1, 'rgba(255,80,20,0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(fx, fy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  // ── Projectile (first projFrac of window) ───────────────────────────────
  if (t < projFrac) {
    const p = t / projFrac;
    const px = ax + dx * p;
    let py = ay + dy * p;
    if (anim.arc) {
      // Parabolic arc: deflect upward by an amount proportional to distance.
      const arcHeight = Math.min(ts * 1.6, dist * 0.45);
      py -= Math.sin(Math.PI * p) * arcHeight;
    }
    ctx.save();
    if (anim.arc) {
      // Shell: small dark dot with a soft glow.
      ctx.fillStyle = 'rgba(40,40,40,0.85)';
      ctx.beginPath();
      ctx.arc(px, py, Math.max(2, ts * 0.06), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      // Tracer: short streak from a few px behind to the projectile head.
      const back = Math.max(0, p - 0.18);
      const ex = ax + dx * back;
      const ey = ay + dy * back;
      ctx.strokeStyle = 'rgba(255,230,150,0.95)';
      ctx.lineWidth = Math.max(2, ts * 0.06);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(px, py);
      ctx.stroke();
      // Bright head dot.
      ctx.fillStyle = 'rgba(255,250,210,1)';
      ctx.beginPath();
      ctx.arc(px, py, Math.max(1.5, ts * 0.04), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  // ── Impact (after the projectile lands) ─────────────────────────────────
  if (t >= projFrac) {
    const big = (anim.damageDealt ?? 0) > 30;
    const impactT = (t - projFrac) / (1 - projFrac); // 0..1
    const r = ts * (big ? 0.55 : 0.32) * Math.min(1, impactT * 2);
    const fade = 1 - impactT;
    if (r > 0.5 && fade > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const grad = ctx.createRadialGradient(bx, by, 0, bx, by, r);
      grad.addColorStop(0, `rgba(255,240,180,${0.95 * fade})`);
      grad.addColorStop(0.45, `rgba(255,150,60,${0.55 * fade})`);
      grad.addColorStop(1, 'rgba(180,40,20,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // Soot ring on big hits — short-lived dark ring outside the fireball.
      if (big && impactT > 0.25 && impactT < 0.9) {
        const ringR = r * 0.95;
        ctx.save();
        ctx.strokeStyle = `rgba(40,20,10,${0.35 * (1 - impactT)})`;
        ctx.lineWidth = Math.max(1, ts * 0.04);
        ctx.beginPath();
        ctx.arc(bx, by, ringR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}

/**
 * Floating damage number on the defender's tile. Rises, fades, and snaps
 * larger for big hits.
 */
function drawDamageLabel(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  anim: import('./animations').DamageLabelAnim,
): void {
  const ts = vp.tileSize;
  const elapsed = performance.now() - anim.startMs;
  if (elapsed < 0) return;
  const t = Math.min(1, elapsed / anim.durationMs);
  const p = tileTopLeft(vp, anim.pos);
  const rise = ts * 0.55 * t;
  const cx = p.x + ts / 2;
  const cy = p.y + ts * 0.4 - rise;
  // Pop-in: scale 0.6 → 1.15 → 1.0 over the first ~25% of life.
  const pop = t < 0.25 ? 0.6 + (t / 0.25) * 0.55 : 1.15 - Math.min(1, (t - 0.25) / 0.25) * 0.15;
  const fade = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
  const size = Math.floor(ts * (anim.big ? 0.42 : 0.32) * pop);
  ctx.save();
  ctx.globalAlpha = Math.max(0, fade);
  ctx.font = `700 ${size}px ${FONT_UI}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Black outline so the number reads against any terrain.
  ctx.lineWidth = Math.max(2, size * 0.18);
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(`-${anim.value}`, cx, cy);
  ctx.fillStyle = anim.big ? '#ffd14a' : '#ffffff';
  ctx.fillText(`-${anim.value}`, cx, cy);
  ctx.restore();
}

/**
 * Radial pulse over a tile when its ownership flips. The pulse expands from
 * the tile centre and fades, tinted with the new owner's palette colour.
 */
function drawCaptureFlash(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  anim: import('./animations').CaptureFlashAnim,
): void {
  const ts = vp.tileSize;
  const elapsed = performance.now() - anim.startMs;
  if (elapsed < 0) return;
  const t = Math.min(1, elapsed / anim.durationMs);
  const p = tileTopLeft(vp, anim.pos);
  const cx = p.x + ts / 2;
  const cy = p.y + ts / 2;
  const palette = PLAYER_COLOURS[anim.newOwner];
  // Two concentric rings expanding at different rates.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 2; i++) {
    const rt = Math.min(1, (t + i * 0.18));
    const r = ts * 0.45 + rt * ts * 1.1;
    const alpha = (1 - rt) * 0.55;
    if (alpha <= 0) continue;
    ctx.strokeStyle = palette.fill;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = Math.max(2, ts * 0.10 * (1 - rt));
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Soft inner tint over the tile during the first half of the flash.
  if (t < 0.5) {
    const innerT = t / 0.5;
    ctx.globalAlpha = (1 - innerT) * 0.45;
    ctx.fillStyle = palette.fill;
    ctx.fillRect(p.x, p.y, ts, ts);
  }
  ctx.restore();
}

function drawDamagePreview(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  preview: { tile: Coord; dealt: number; received: number; confirm?: boolean },
): void {
  const ts = vp.tileSize;
  const p = tileTopLeft(vp, preview.tile);
  const w = preview.confirm ? 176 : 130;
  const h = preview.confirm ? 64 : 44;
  // Centre horizontally over the target tile, clamped into the viewport, then
  // prefer drawing ABOVE the tile. On a touch device the tile is under the
  // player's thumb, so a below/right tooltip would sit under the finger; above
  // keeps it readable (and it reads fine on desktop too). Fall BELOW only when
  // there's no room above the top chrome.
  let bx = p.x + ts / 2 - w / 2;
  bx = Math.max(8, Math.min(bx, vp.width - 8 - w));
  let by = p.y - h - 6;
  if (by < vp.insetTop + 4) by = p.y + ts + 6;
  ctx.fillStyle = 'rgba(15, 27, 48, 0.96)';
  ctx.fillRect(bx, by, w, h);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 1;
  ctx.strokeRect(bx + 0.5, by + 0.5, w - 1, h - 1);
  // Amber corner ticks, as on every Night Ops panel.
  ctx.lineWidth = 2;
  bracket(ctx, bx, by, 7, 7);
  bracket(ctx, bx + w, by, -7, 7);
  bracket(ctx, bx, by + h, 7, -7);
  bracket(ctx, bx + w, by + h, -7, -7);
  ctx.fillStyle = '#e6edf7';
  ctx.font = `600 12px ${FONT_UI}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`Dealt:     ${preview.dealt} HP`, bx + 8, by + 6);
  ctx.fillStyle = preview.received > 0 ? '#ff8a80' : '#9fb0c8';
  ctx.fillText(`Counter: ${preview.received} HP`, bx + 8, by + 24);
  if (preview.confirm) {
    // Pinned: say how to fire, since the first click no longer does.
    ctx.fillStyle = AMBER;
    ctx.fillText('Click again or ↵ to fire', bx + 8, by + 44);
  }
}

/**
 * Per-tile dim overlay for fog-of-war. Tiles not in the viewer's
 * `visibleTiles` set get filled with a semi-transparent dark mask, painted
 * AFTER terrain (and behind unit sprites, which were already gated out at
 * `drawUnits`). The fog only covers the grid extent — board frame / chrome
 * stays untouched.
 *
 * Note this is a simple binary mask (visible vs hidden); the optional
 * "explored memory" half-strength tint from the plan is deferred to v1.1.
 */
function drawFogMask(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  vp: Viewport,
  viewer: PlayerId,
): void {
  const visible = visibleTiles(state, viewer);
  const ts = vp.tileSize;
  const rows = state.map.length;
  const cols = state.map[0]?.length ?? 0;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (visible.has(`${x},${y}`)) continue;
      const px = vp.origin.x + x * ts;
      const py = vp.origin.y + y * ts;
      ctx.fillRect(px, py, ts, ts);
    }
  }
  ctx.restore();
}

function drawWinnerBanner(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  vp: Viewport,
): void {
  if (state.winner === null) return;
  const w = 320;
  const h = 72;
  const x = (vp.width - w) / 2;
  const y = (vp.height - h) / 2;
  ctx.fillStyle = 'rgba(15, 27, 48, 0.94)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = PLAYER_COLOURS[state.winner].fill;
  ctx.lineWidth = 3;
  ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
  ctx.fillStyle = '#e6edf7';
  ctx.font = `20px ${FONT_PX}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`Player ${state.winner + 1} wins!`, x + w / 2, y + h / 2);
}

/**
 * Largest tile edge (CSS px) at which a `cols`×`rows` grid fits inside the
 * chrome-bounded viewport, snapped and clamped for crisp rendering. Pure — the
 * renderer calls it every frame from draw() (the map size lives on the state,
 * not the viewport), and the unit tests exercise it directly.
 *
 *   availW = width  - 2*MARGIN
 *   availH = height - insetTop - insetBottom - 2*MARGIN
 *   fit    = floor(min(availW/cols, availH/rows))
 *
 * At >=40px we snap DOWN to the nearest multiple of 20 (40/60/80) so the 40px
 * sprite art scales by clean ratios — 1×, 1.5× (a whole 3 device px per art
 * pixel on a 2× screen) and 2×; below 40 every integer size is allowed so dense
 * maps on phones surrender as little board as possible. Final clamp to [16, 80].
 * (The old 16-step snap was tuned to 16/48px art and could drop a 47px fit to
 * 32, wasting a third of the board.)
 */
export function fitTileSize(
  cols: number,
  rows: number,
  width: number,
  height: number,
  insetTop: number,
  insetBottom: number,
): number {
  if (cols <= 0 || rows <= 0) return DEFAULT_TILE_SIZE;
  const availW = width - 2 * MARGIN;
  const availH = height - insetTop - insetBottom - 2 * MARGIN;
  let fit = Math.floor(Math.min(availW / cols, availH / rows));
  // Snap down to a multiple of 20 at desktop-ish sizes so the 40px art scales
  // cleanly; leave sub-40 sizes unsnapped so tight phone fits aren't rounded away.
  if (fit >= 40) fit = Math.floor(fit / 20) * 20;
  return Math.max(MIN_TILE_SIZE, Math.min(MAX_TILE_SIZE, fit));
}

