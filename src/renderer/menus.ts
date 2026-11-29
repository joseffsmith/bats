// DOM action + build menus.
//
// These replaced the canvas-drawn popovers from hud.ts (Phase 2.3). Rendering
// menus as DOM buys three things the canvas couldn't: native click swallowing
// (the menu sits ABOVE the canvas so a tap on an entry never reaches the board
// input handler), CSS-driven responsive layouts (desktop popover vs. touch
// bottom-sheet), and real scrolling for the tall 14-entry coastal roster.
//
// The module owns no state: on every emitter `stateChanged` (and the input
// controller's node-transition emissions, which are `stateChanged` with
// `action:null`) it re-reads `input.getOverlay()` and rebuilds the open menu, if
// any. Entries call `input.chooseAction` / `input.chooseBuild`; the input
// controller validates and drives the state machine as before.
//
// Layout, by pointer type (matchMedia('(pointer: coarse)')):
//   fine   → popover anchored one tile to the right of the menu tile, clamped
//            into the board band + viewport (mirrors the old canvas layout).
//   coarse → build menu is a bottom sheet (scrolls, safe-area padded); action
//            menu is a bottom action bar of big buttons.
//
// The root is pointer-events:none (canvas clicks pass through the void); only
// the menu panel opts back in, so clicking the board *around* an open menu still
// reaches the canvas and cancels — matching chrome.ts's pattern.

import type { Coord, GameState, PlayerId, UnitType } from '../engine/core/types';
import { attackableTargets } from '../engine/queries/selectors';
import type { BuildMenuEntry, CanvasRenderer, Overlay } from './canvas';
import type { Emitter } from './emitter';
import type { InputController } from './input';
import type { SpriteCache } from './sprites';
import { UNIT_LETTER, formatMoney, shortfallLabel, unitStatChips } from './hud';

export type Menus = {
  destroy(): void;
};

export type MenusDeps = {
  parent: HTMLElement;
  emitter: Emitter;
  input: InputController;
  renderer: CanvasRenderer;
  /** Baked unit sprites — build entries show the current player's icon, falling
   *  back to the letter chip when a data URL isn't available (stub-mode cache). */
  sprites: SpriteCache;
};

/** True when the primary pointer is coarse (touch). Guarded for jsdom. */
function isCoarsePointer(): boolean {
  return window.matchMedia?.('(pointer: coarse)').matches ?? false;
}

export function createMenus(deps: MenusDeps): Menus {
  ensureStyle();

  const root = document.createElement('div');
  root.className = 'menus-root';
  deps.parent.appendChild(root);

  function render(): void {
    const overlay = deps.input.getOverlay();
    // Rebuild from scratch — menus are small and only re-render on transitions,
    // not per frame, so the churn is negligible and the code stays diff-free.
    root.replaceChildren();
    if (overlay.buildMenu) {
      renderBuildMenu(root, overlay.buildMenu, deps);
    } else if (overlay.actionMenu) {
      renderActionMenu(root, overlay.actionMenu, deps);
    }
  }

  // Re-render on every game-state change AND every input-node transition. Both
  // arrive as `stateChanged` (the input controller emits it with `action:null`
  // on each transition), so subscribing to that one event type is sufficient.
  const unsub = deps.emitter.on((ev) => {
    if (ev.type === 'stateChanged') render();
  });

  render();

  return {
    destroy(): void {
      unsub();
      root.remove();
    },
  };
}

// ─────────────────────────── Action menu ─────────────────────────────────────

function renderActionMenu(
  root: HTMLElement,
  menu: NonNullable<Overlay['actionMenu']>,
  deps: MenusDeps,
): void {
  const coarse = isCoarsePointer();
  const el = document.createElement('div');
  el.className = coarse ? 'menu menu-action menu-bar' : 'menu menu-action menu-popover';

  for (const entry of menu.entries) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-entry';
    btn.dataset.menuEntry = entry.label;
    btn.textContent = entry.label;
    btn.disabled = !entry.enabled;
    btn.addEventListener('click', () => deps.input.chooseAction(entry.label));
    el.appendChild(btn);
  }

  root.appendChild(el);
  if (!coarse) positionPopover(el, menu.tile, deps.renderer, menuAvoidTiles(deps.emitter.getState(), menu.tile));
}

/** Tiles the action menu must not cover: the acting unit itself and every
 *  enemy it could attack from here — the hint's next step is "tap the enemy",
 *  so hiding that enemy under the menu blocks the flow. Uses attack targets (not
 *  all enemies) so placement can't leak units hidden by fog. */
function menuAvoidTiles(state: GameState, anchor: Coord): Coord[] {
  const unit = Object.values(state.units).find(
    (u) => u.pos.x === anchor.x && u.pos.y === anchor.y && u.loadedIn === undefined,
  );
  if (!unit) return [anchor];
  return [anchor, ...attackableTargets(state, unit).map((t) => t.pos)];
}

// ─────────────────────────── Build menu ──────────────────────────────────────

function renderBuildMenu(
  root: HTMLElement,
  menu: NonNullable<Overlay['buildMenu']>,
  deps: MenusDeps,
): void {
  const coarse = isCoarsePointer();
  const el = document.createElement('div');
  el.className = coarse ? 'menu menu-build menu-sheet' : 'menu menu-build menu-popover';

  const state = deps.emitter.getState();
  // The current player's colours drive the icon, resolved at render time.
  const owner: PlayerId = state.currentPlayer;
  const funds = state.players[owner].funds;

  // Header on both layouts: what you're building, and what you can spend —
  // the number every greyed row is measured against.
  const head = document.createElement('div');
  head.className = 'menu-build-head';
  const title = document.createElement('span');
  title.className = 'menu-sheet-title';
  title.textContent = 'Build';
  const coffer = document.createElement('span');
  coffer.className = 'menu-build-funds';
  coffer.textContent = `Coffer ${formatMoney(funds)}`;
  head.append(title, coffer);
  el.appendChild(head);

  const list = document.createElement('div');
  list.className = 'menu-build-list';
  for (const entry of menu.entries) {
    list.appendChild(makeBuildEntry(entry, deps.input, deps.sprites, owner, funds));
  }
  el.appendChild(list);

  root.appendChild(el);
  // Open beside the factory, never over the player's own units (always visible
  // to them, so steering around them can't leak anything hidden by fog).
  if (!coarse) {
    const own = Object.values(state.units)
      .filter((u) => u.owner === owner && u.loadedIn === undefined)
      .map((u) => u.pos);
    positionPopover(el, menu.tile, deps.renderer, [menu.tile, ...own]);
  }
}

function makeBuildEntry(
  entry: BuildMenuEntry,
  input: InputController,
  sprites: SpriteCache,
  owner: PlayerId,
  funds: number,
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'menu-entry build-entry';
  btn.dataset.buildEntry = entry.unitType;
  btn.disabled = !entry.affordable;

  // Baked unit icon in the current player's colours, drawn 1:1 at 40px, kept
  // at FULL colour even when the row is unaffordable — the reason line carries
  // the "why not", the icon still says "what". Falls back to the
  // player-neutral letter chip when the sprite cache is in stub mode.
  const url = sprites.toDataURL(entry.unitType as UnitType, owner);
  let chip: HTMLElement;
  if (url !== null) {
    const img = document.createElement('img');
    img.className = 'build-chip build-chip-sprite';
    img.src = url;
    img.alt = entry.label;
    img.width = 40;
    img.height = 40;
    chip = img;
  } else {
    chip = document.createElement('span');
    chip.className = 'build-chip';
    chip.textContent = UNIT_LETTER[entry.unitType as UnitType];
  }

  const label = document.createElement('span');
  label.className = 'build-label';
  label.textContent = entry.label;

  const cost = document.createElement('span');
  cost.className = 'build-cost';
  cost.textContent = formatMoney(entry.cost);

  const stats = document.createElement('span');
  stats.className = 'build-stats';
  for (const text of unitStatChips(entry.unitType as UnitType)) {
    const chipEl = document.createElement('span');
    chipEl.className = 'build-stat';
    chipEl.textContent = text;
    stats.appendChild(chipEl);
  }

  btn.append(chip, label, cost, stats);
  if (!entry.affordable) {
    const reason = document.createElement('span');
    reason.className = 'build-reason';
    reason.textContent = shortfallLabel(entry.cost, funds);
    btn.appendChild(reason);
    btn.title = reason.textContent;
  }
  btn.addEventListener('click', () => input.chooseBuild(entry.unitType));
  return btn;
}

// ─────────────────────────── Popover positioning ─────────────────────────────

/**
 * Place a fine-pointer popover beside its anchor tile, clamped into the board
 * band (between the measured chrome insets) and the viewport width. Tries the
 * tile's right, left, below and above in that order and takes the first spot
 * that covers none of the `avoid` tiles; if every spot covers something, the
 * one covering the fewest. Measured from the element's own laid-out size, so it
 * works for any entry count.
 */
function positionPopover(
  el: HTMLElement,
  tile: { x: number; y: number },
  renderer: CanvasRenderer,
  avoid: ReadonlyArray<Coord> = [],
): void {
  const vp = renderer.getViewport();
  const ts = vp.tileSize;
  const p = renderer.tileToPixel(tile);
  const bandTop = vp.insetTop + 4;
  const bandBottom = vp.height - vp.insetBottom - 4;
  // Never taller than the band between the chrome bars: a tall roster scrolls
  // inside its list instead of spilling over the footer (measure AFTER this).
  el.style.maxHeight = `${Math.max(120, bandBottom - bandTop)}px`;
  const w = el.offsetWidth;
  const h = el.offsetHeight;

  const clamp = (left: number, top: number): { left: number; top: number } => ({
    left: Math.max(8, Math.min(left, vp.width - 8 - w)),
    top: Math.max(bandTop, Math.min(top, bandBottom - h)),
  });
  const candidates = [
    clamp(p.x + ts + 8, p.y), // right
    clamp(p.x - w - 8, p.y), // left
    clamp(p.x, p.y + ts + 8), // below
    clamp(p.x, p.y - h - 8), // above
  ];
  const covered = (c: { left: number; top: number }): number =>
    avoid.filter((t) => {
      const q = renderer.tileToPixel(t);
      return c.left < q.x + ts && c.left + w > q.x && c.top < q.y + ts && c.top + h > q.y;
    }).length;

  let best = candidates[0]!;
  let bestScore = covered(best);
  for (const c of candidates.slice(1)) {
    if (bestScore === 0) break;
    const score = covered(c);
    if (score < bestScore) {
      best = c;
      bestScore = score;
    }
  }
  el.style.left = `${Math.round(best.left)}px`;
  el.style.top = `${Math.round(best.top)}px`;
}

// ─────────────────────────── Styles ──────────────────────────────────────────

let stylesInjected = false;

function ensureStyle(): void {
  if (stylesInjected) return;
  stylesInjected = true;
  const css = `
.menus-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  /* Above the chrome bars (z 10) so an open sheet/popover is never occluded,
     below the winner overlay (90) + replay modal (100). */
  z-index: 15;
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
}

/* Only the menu panel takes clicks; the void around it passes through to the
   canvas so clicking the board elsewhere still cancels. */
.menu {
  pointer-events: auto;
  background: var(--panel);
  border: 1px solid var(--rule-strong);
  box-shadow: 0 20px 50px -18px rgba(0,0,0,0.8);
}

/* ── Fine-pointer popover ── */
.menu-popover {
  position: absolute;
  display: flex;
  flex-direction: column;
  min-width: 132px;
  padding: 4px;
  gap: 2px;
}
.menu-build.menu-popover { min-width: 248px; }
.menu-build.menu-popover .menu-build-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  /* Tall rosters (14 coastal entries) scroll inside the popover rather than
     overflowing the board band — every entry stays reachable. */
  max-height: min(60vh, 460px);
  /* Lets the list shrink inside a popover capped to the board band. */
  min-height: 0;
  overflow-y: auto;
}

/* ── Menu entries ── */
.menu-entry {
  appearance: none;
  background: var(--panel-2);
  border: 1px solid var(--rule);
  color: var(--ink);
  font-family: 'IBM Plex Mono', monospace;
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  padding: 9px 12px;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.12s ease, background 0.12s ease, color 0.12s ease;
}
.menu-entry:hover:not(:disabled) {
  border-color: var(--gold-dim);
  background: var(--panel);
  color: var(--ink);
}
.menu-entry:disabled {
  color: var(--ink-faint);
  opacity: 0.5;
  cursor: default;
}

/* ── Build header: title + coffer ── */
.menu-build-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 8px;
}
.menu-build-head .menu-sheet-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
}
.menu-build-funds {
  font-family: 'Fraunces', serif;
  font-feature-settings: 'lnum' 'tnum';
  font-size: 13px;
  color: var(--gold);
}

/* ── Build entries: icon | name + stat chips | cost (+ reason line) ── */
.build-entry {
  /* In a scrolling flex column — scroll rather than squash rows. */
  flex: none;
  display: grid;
  grid-template-columns: auto 1fr auto;
  grid-template-areas:
    "icon label cost"
    "icon stats stats"
    "icon reason reason";
  align-items: center;
  column-gap: 10px;
  row-gap: 3px;
  text-transform: none;
  letter-spacing: 0.02em;
  padding: 6px 10px 6px 6px;
}
.build-chip {
  grid-area: icon;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  background: var(--rule);
  color: var(--ink);
  font-weight: 700;
  font-size: 15px;
  border-radius: 2px;
}
/* Sprite icon variant: no chip background, 1:1 nearest-neighbour draw of the
   40px baked sprite so pixels stay square. */
.build-chip-sprite {
  background: transparent;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  object-fit: contain;
}
.build-label {
  grid-area: label;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.01em;
}
.build-cost {
  grid-area: cost;
  font-family: 'Fraunces', serif;
  font-feature-settings: 'lnum' 'tnum';
  color: var(--gold);
  font-size: 13px;
  font-weight: 500;
}
.build-stats {
  grid-area: stats;
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.build-stat {
  font-size: 10.5px;
  letter-spacing: 0.01em;
  color: var(--ink-dim);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--rule);
  border-radius: 3px;
  padding: 1px 5px;
}
.build-reason {
  grid-area: reason;
  font-size: 11px;
  letter-spacing: 0.01em;
  color: #ffab94;
}
/* Unaffordable: still readable. The icon stays full colour, the name dims one
   step, the price turns warm red and the reason line says what's missing —
   no blanket opacity making every row vanish together. */
.menu-entry.build-entry:disabled {
  opacity: 1;
  color: var(--ink-dim);
  background: var(--panel);
  border-style: dashed;
}
.build-entry:disabled .build-chip:not(.build-chip-sprite) { color: var(--ink-dim); }
.build-entry:disabled .build-cost { color: #ff8f75; }

/* ── Coarse-pointer bottom sheet (build) ── */
.menu-sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  max-height: 55vh;
  border-left: none;
  border-right: none;
  border-bottom: none;
  padding-bottom: calc(6px + env(safe-area-inset-bottom));
}
.menu-sheet .menu-build-head {
  flex: 0 0 auto;
  padding: 12px 16px 8px;
}
.menu-sheet .menu-build-list {
  /* min-height:0 lets this flex child shrink below its content height so its
     own overflow-y:auto scrolls the roster inside the capped sheet (without it
     the list would expand and spill past the sheet). */
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 0 12px 4px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.menu-sheet .build-entry {
  min-height: 56px;
  padding: 8px 14px 8px 8px;
}

/* ── Coarse-pointer bottom action bar (action) ── */
.menu-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  gap: 8px;
  padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
  border-left: none;
  border-right: none;
  border-bottom: none;
  overflow-x: auto;
}
.menu-bar .menu-entry {
  flex: 1 1 0;
  min-height: 48px;
  min-width: 84px;
  text-align: center;
  display: flex;
  align-items: center;
  justify-content: center;
}
`;
  const style = document.createElement('style');
  style.dataset.bats = 'menus';
  style.textContent = css;
  document.head.appendChild(style);
}
