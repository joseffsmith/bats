// DOM chrome around the canvas: mirrored player HUDs, centered turn indicator,
// bottom-left toolshelf (replay/save/load/sound), bottom-right AI controllers +
// end-turn cluster. All canvas top-bar / end-turn drawing was removed in
// favour of this module — see hud.ts (action/build menus remain on canvas as
// they're tile-anchored).
//
// The chrome subscribes to the emitter and re-renders on stateChanged.
// Interactive controls dispatch through emitter / aiDriver / audio as before.
//
// pointer-events on the root is `none` so canvas clicks pass through the void;
// individual interactive controls opt back in with `auto`.
//
// The chrome measures its own header/footer heights via a ResizeObserver and
// reports them (plus a small breathing gap) through `onInsetsChange`, so the
// canvas renderer reserves exactly as much grid space as the chrome occupies —
// the single source of truth for the board's top/bottom insets.

import type { GameState, PlayerId } from '../engine/core/types';
import type { Emitter } from './emitter';
import type { AIDriver, AIChoice } from './ai-driver';
import { AI_CHOICES } from './ai-driver';
import type { AnimationQueue } from './animations';
import type { AudioModule } from './audio';
import type { ReplayCapture } from './replay-capture';
import { deserialize, downloadSave } from '../engine/save';
import { parseLog, replay } from '../engine/replay';
import { loadMap } from '../engine/data/loader';
import { MAPS, MAP_NAMES, mapLabel, resolveMapName } from './maps';
import type { MapName } from './maps';
import { log } from '../engine/core/logger';
import {
  ADJUDICATED_EYEBROW,
  adjudicate,
  adjudicationDetail,
  adjudicationTitle,
  stalemateReached,
} from './adjudication';

/** Breathing gap (CSS px) added to each measured chrome height so the board
 *  never butts flush against the DOM bars. */
const INSET_GAP = 8;

const PLAYER_NAMES: Record<PlayerId, string> = { 0: 'Vermilion', 1: 'Cobalt' };
const PLAYER_NUMERALS: Record<PlayerId, string> = { 0: 'I', 1: 'II' };

/** Player-facing "Day" from the engine's ply counter. The engine increments
 *  `state.turn` on every END_TURN (a ply); one AW-style Day is a full round of
 *  both players, so Day = ⌈turn / 2⌉ (turns 1 & 2 → Day 1, turn 3 → Day 2, …).
 *  Display only — the engine and the replay/debug surfaces keep raw plies. */
function dayOf(turn: number): number {
  return Math.ceil(turn / 2);
}

export type Chrome = {
  /** Row inside the measured footer that holds transient prompts (the Cancel
   *  chip, and the campaign hint when a presenter docks it here). Anything in
   *  it is part of the board's bottom inset, so it never sits over tiles. */
  hintSlot: HTMLElement;
  /** Row inside the measured header for a docked campaign objective, so it
   *  sits above the board instead of over its top row. Empty = zero height. */
  objectiveSlot: HTMLElement;
  destroy(): void;
};

export type ChromeDeps = {
  parent: HTMLElement;
  emitter: Emitter;
  aiDriver: AIDriver;
  animQueue: AnimationQueue;
  audio: AudioModule;
  /** Reports the measured chrome insets (top header / bottom footer heights,
   *  each plus INSET_GAP) whenever they change. Fires once on mount. */
  onInsetsChange?: (top: number, bottom: number) => void;
  /** Called when the floating Cancel chip is tapped. main.ts wires it to
   *  input.cancel. Optional so chrome tests (which omit it) keep working. */
  onCancel?: () => void;
  /** Live-match capture (main.ts). Optional so chrome tests keep working;
   *  when present the toolshelf grows a "Copy log" tool. */
  replayCapture?: ReplayCapture;
  /** Enforce the skirmish day cap (src/renderer/adjudication.ts): past day 60
   *  a stand-off is adjudicated and the winner overlay reports the verdict.
   *  Defaults to true — main.ts passes `false` for campaign missions, which
   *  carry their own `defeat.dayLimit`. */
  adjudicateStalemate?: boolean;
};

export function createChrome(deps: ChromeDeps): Chrome {
  ensureStyle();

  // Skirmish stalemate rule. Read once at mount: whether this shell is hosting
  // a campaign mission is fixed for the life of the page.
  const capOn = deps.adjudicateStalemate ?? true;
  const capped = (state: GameState): boolean => capOn && stalemateReached(state);

  const root = document.createElement('div');
  root.className = 'chrome-root';

  // ── Top chrome ────────────────────────────────────────────────────────────
  const top = document.createElement('header');
  top.className = 'chrome-top';

  const p1Panel = createPlayerPanel(0);
  const p2Panel = createPlayerPanel(1);
  const turn = createTurnIndicator();

  top.appendChild(p1Panel.root);
  top.appendChild(turn.root);
  top.appendChild(p2Panel.root);
  // Objective slot: a full-width row under the panels. Part of the measured
  // header, so a docked objective pushes the board down rather than covering it.
  const objectiveSlot = document.createElement('div');
  objectiveSlot.className = 'chrome-objective';
  top.appendChild(objectiveSlot);
  root.appendChild(top);

  // ── Bottom chrome ─────────────────────────────────────────────────────────
  const bottom = document.createElement('footer');
  bottom.className = 'chrome-bottom';

  // Prompt band: a row above the tools (left column, beside the End Turn stack)
  // for the campaign hint and the Cancel chip. It is part of the measured
  // footer, so the board is fitted above it and transient prompts never cover
  // tiles (they used to float over the bottom rows). Sharing the left column
  // with the tools keeps the footer about as tall as the End Turn stack.
  const band = document.createElement('div');
  band.className = 'chrome-band';
  const leftCol = document.createElement('div');
  leftCol.className = 'chrome-left';
  leftCol.appendChild(band);

  const toolshelf = createToolshelf({
    emitter: deps.emitter,
    animQueue: deps.animQueue,
    audio: deps.audio,
    ...(deps.replayCapture ? { replayCapture: deps.replayCapture } : {}),
  });
  const actions = createActions({
    emitter: deps.emitter,
    aiDriver: deps.aiDriver,
    animQueue: deps.animQueue,
    capped,
  });

  leftCol.appendChild(toolshelf.root);
  bottom.appendChild(leftCol);
  bottom.appendChild(actions.root);
  root.appendChild(bottom);

  // Winner banner — a modal-style overlay that mounts when the game ends.
  // Lives in DOM (not canvas) so it can capture clicks even when the input
  // state machine has locked canvas events because `state.winner !== null`.
  // It doubles as the day-cap adjudication surface (see `capped` above), where
  // there is no `state.winner` and the scrim itself does the blocking.
  const winner = createWinnerOverlay(capped);
  root.appendChild(winner.root);

  // Floating Cancel chip — a discoverable "escape hatch" out of any non-idle
  // input node (tile/menu/target picker). Shows on both pointer types (desktop
  // gains a click-equivalent for Esc); hidden in idle. Driven off the input
  // controller's `inputStateChanged` node signal, not the game state.
  const cancelChip = createCancelChip(() => deps.onCancel?.());
  band.appendChild(cancelChip.root);

  deps.parent.appendChild(root);

  // ── State refresh ─────────────────────────────────────────────────────────
  function refresh(state: GameState): void {
    p1Panel.update(state);
    p2Panel.update(state);
    turn.update(state);
    actions.update(state);
    winner.update(state);
  }

  const unsub = deps.emitter.on((ev) => {
    if (ev.type === 'stateChanged') refresh(ev.state);
    else if (ev.type === 'inputStateChanged') cancelChip.setKind(ev.kind);
  });

  refresh(deps.emitter.getState());

  // ── Measured board insets ───────────────────────────────────────────────────
  // Observe the top header and bottom footer heights and report them (plus a
  // small breathing gap) to the renderer so it reserves exactly the chrome's
  // footprint. Integer-guarded so an unchanged measurement doesn't re-fire — the
  // renderer's setBoardInsets also no-ops, but stopping here avoids the churn.
  let lastTop = -1;
  let lastBottom = -1;
  function reportInsets(): void {
    if (!deps.onInsetsChange) return;
    const t = Math.round(top.offsetHeight) + INSET_GAP;
    const b = Math.round(bottom.offsetHeight) + INSET_GAP;
    if (t === lastTop && b === lastBottom) return;
    lastTop = t;
    lastBottom = b;
    deps.onInsetsChange(t, b);
  }
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => reportInsets());
    observer.observe(top);
    observer.observe(bottom);
  }
  // Fire once on mount even if the observer is unavailable (or hasn't ticked).
  reportInsets();

  return {
    hintSlot: band,
    objectiveSlot,
    destroy(): void {
      unsub();
      observer?.disconnect();
      root.remove();
    },
  };
}

// ─────────────────────────── Player panel ────────────────────────────────────

type PlayerPanel = {
  root: HTMLElement;
  update(state: GameState): void;
};

function createPlayerPanel(pid: PlayerId): PlayerPanel {
  const root = document.createElement('div');
  root.className = `player-panel p${pid + 1}`;

  const marker = document.createElement('div');
  marker.className = 'marker';
  marker.textContent = PLAYER_NUMERALS[pid];

  const meta = document.createElement('div');
  meta.className = 'meta';
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = pid === 0 ? 'Player One' : 'Player Two';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = PLAYER_NAMES[pid];
  meta.appendChild(label);
  meta.appendChild(name);

  const stats = document.createElement('div');
  stats.className = 'stats';

  // Stable per-kind modifier classes so the responsive CSS can target them
  // individually — the mobile breakpoint hides `.stat-units` so the
  // gameplay-critical Coffer always fits.
  const fundsStat = createStat('Coffer', 'stat-coffer');
  const unitsStat = createStat('Units', 'stat-units');
  stats.appendChild(fundsStat.root);
  stats.appendChild(unitsStat.root);

  root.appendChild(marker);
  root.appendChild(meta);
  root.appendChild(stats);

  function update(state: GameState): void {
    const isActive = state.currentPlayer === pid && state.winner === null;
    root.classList.toggle('active', isActive);
    root.classList.toggle('inactive', !isActive);
    const funds = state.players[pid].funds;
    fundsStat.value.textContent = `$${funds.toLocaleString('en-US')}`;
    fundsStat.value.classList.toggle('muted', funds === 0);
    const count = Object.values(state.units).filter((u) => u.owner === pid).length;
    unitsStat.value.textContent = String(count);
    unitsStat.value.classList.toggle('muted', count === 0);
    // Singular/plural label ("1 UNIT" vs "0/2 UNITS"). Coffer stays fixed (it's
    // an identity, not a count). CSS upper-cases the text.
    unitsStat.label.textContent = count === 1 ? 'Unit' : 'Units';
  }

  return { root, update };
}

function createStat(
  label: string,
  modifier?: string,
): { root: HTMLElement; value: HTMLElement; label: HTMLElement } {
  const root = document.createElement('div');
  root.className = modifier ? `stat ${modifier}` : 'stat';
  const v = document.createElement('span');
  v.className = 'v';
  v.textContent = '—';
  const k = document.createElement('span');
  k.className = 'k';
  k.textContent = label;
  root.appendChild(v);
  root.appendChild(k);
  return { root, value: v, label: k };
}

// ─────────────────────────── Turn indicator ──────────────────────────────────

type TurnIndicator = {
  root: HTMLElement;
  update(state: GameState): void;
};

function createTurnIndicator(): TurnIndicator {
  const root = document.createElement('div');
  root.className = 'turn-indicator';

  const phase = document.createElement('span');
  phase.className = 'phase';
  phase.textContent = 'Movement';

  const turnN = document.createElement('span');
  turnN.className = 'turn-n';

  const arrow = document.createElement('span');
  arrow.className = 'arrow';
  const dot = document.createElement('span');
  dot.className = 'dot';
  const arrowText = document.createElement('span');
  arrowText.className = 'arrow-text';
  arrow.appendChild(dot);
  arrow.appendChild(arrowText);

  root.appendChild(phase);
  root.appendChild(turnN);
  root.appendChild(arrow);

  function update(state: GameState): void {
    turnN.innerHTML = `Day <em>${String(dayOf(state.turn)).padStart(2, '0')}</em>`;
    if (state.winner !== null) {
      phase.textContent = 'Concluded';
      arrowText.textContent = `${PLAYER_NAMES[state.winner]} victorious`;
      root.dataset.player = String(state.winner);
    } else {
      phase.textContent = 'Movement';
      arrowText.textContent = `${PLAYER_NAMES[state.currentPlayer]} to act`;
      root.dataset.player = String(state.currentPlayer);
    }
  }

  return { root, update };
}

// ─────────────────────────── Toolshelf ───────────────────────────────────────

type ToolshelfDeps = {
  emitter: Emitter;
  animQueue: AnimationQueue;
  audio: AudioModule;
  replayCapture?: ReplayCapture;
};

function createToolshelf(deps: ToolshelfDeps): { root: HTMLElement } {
  const root = document.createElement('div');
  // `collapsed` only bites under the mobile media query — on desktop the class
  // is inert (all tools stay visible and the disclosure button is display:none),
  // so starting collapsed is safe everywhere.
  root.className = 'toolshelf collapsed';

  // Mobile disclosure: a "Tools" button (desktop-hidden via the media query)
  // toggles `.collapsed`, which the media query uses to show/hide the tools.
  const disclosure = makeTool('Tools', '☰');
  disclosure.classList.add('tools-disclosure');
  disclosure.addEventListener('click', () => {
    root.classList.toggle('collapsed');
  });

  const replayBtn = makeTool('Replay', '⤺');
  const saveBtn = makeTool('Save', '◊');
  const loadBtn = makeTool('Load', '◈');
  const soundBtn = makeTool('Sound on', '♪');

  // Copy the live capture's JSONL to the clipboard — paste straight into the
  // Replay modal (or hand it to `npm run replay`) to step through the match.
  let copyLogBtn: HTMLButtonElement | null = null;
  if (deps.replayCapture) {
    const capture = deps.replayCapture;
    copyLogBtn = makeTool('Copy log', '⧉');
    copyLogBtn.addEventListener('click', () => {
      const btn = copyLogBtn!;
      if (capture.tainted()) {
        flashTool(btn, 'Log stale', true);
        return;
      }
      navigator.clipboard
        .writeText(capture.exportLog())
        .then(() => flashTool(btn, 'Copied'))
        .catch(() => flashTool(btn, 'Copy failed', true));
    });
  }

  // File pickers (hidden, triggered programmatically).
  const loadFile = document.createElement('input');
  loadFile.type = 'file';
  loadFile.accept = 'application/json,.json';
  loadFile.style.display = 'none';

  // ── Wiring ────────────────────────────────────────────────────────────────
  replayBtn.addEventListener('click', () => {
    openReplayModal(deps);
  });

  saveBtn.addEventListener('click', () => {
    try {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      downloadSave(deps.emitter.getState(), `bats-save-${ts}.json`);
      flashTool(saveBtn, 'Saved');
      log('engine', 'save downloaded');
    } catch (err) {
      flashTool(saveBtn, 'Save failed', true);
      console.error(err);
    }
  });

  loadBtn.addEventListener('click', () => {
    loadFile.value = '';
    loadFile.click();
  });
  loadFile.addEventListener('change', () => {
    const file = loadFile.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (): void => {
      try {
        const state = deserialize(String(reader.result ?? ''));
        deps.emitter.setState(state);
        flashTool(loadBtn, 'Loaded');
        log('engine', 'save loaded', { turn: state.turn });
      } catch (err) {
        flashTool(loadBtn, 'Load failed', true);
        console.error(err);
      }
    };
    reader.onerror = (): void => flashTool(loadBtn, 'Read error', true);
    reader.readAsText(file);
  });

  const refreshSound = (): void => {
    const muted = deps.audio.isMuted();
    soundBtn.querySelector('.tool-label')!.textContent = muted ? 'Sound off' : 'Sound on';
    soundBtn.classList.toggle('off', muted);
  };
  refreshSound();
  soundBtn.addEventListener('click', () => {
    deps.audio.unlock();
    deps.audio.setMuted(!deps.audio.isMuted());
    refreshSound();
  });

  // Campaign — reloads into the mission list (`?campaign=menu`), the same
  // URL-param reload path as the map picker, behind the same discard confirm.
  const campaignBtn = makeTool('Campaign', '⚑');
  campaignBtn.addEventListener('click', () => {
    if (!confirmDiscard(deps.emitter)) return;
    const url = new URL(window.location.href);
    url.searchParams.set('campaign', 'menu');
    window.location.assign(url.toString());
  });

  // Map picker — reloads the page with `?map=<name>` so we get a fresh state
  // through `main.ts` rather than trying to live-swap.
  const mapPicker = createMapPicker(deps.emitter);
  // Fog toggle — reloads the page with `?fog=on|off` for the same reason
  // (live-swapping fog mid-game is meaningless when the AI was planning
  // omnisciently up to that point).
  const fogToggle = createFogToggle(deps.emitter);

  root.appendChild(disclosure);
  root.appendChild(replayBtn);
  if (copyLogBtn) root.appendChild(copyLogBtn);
  root.appendChild(makeDivider());
  root.appendChild(saveBtn);
  root.appendChild(loadBtn);
  root.appendChild(makeDivider());
  root.appendChild(soundBtn);
  root.appendChild(makeDivider());
  root.appendChild(campaignBtn);
  root.appendChild(makeDivider());
  root.appendChild(mapPicker);
  root.appendChild(fogToggle);
  root.appendChild(loadFile);

  return { root };
}

function createFogToggle(emitter: Emitter): HTMLElement {
  const params = new URLSearchParams(window.location.search);
  const on = (params.get('fog') ?? 'off').toLowerCase();
  const isOn = on === 'on' || on === '1' || on === 'true';
  const btn = makeTool(isOn ? 'Fog on' : 'Fog off', '◐');
  btn.classList.toggle('off', !isOn);
  btn.addEventListener('click', () => {
    // Toggling fog reloads the page, discarding any match in progress — guard it.
    if (!confirmDiscard(emitter)) return;
    const url = new URL(window.location.href);
    url.searchParams.set('fog', isOn ? 'off' : 'on');
    window.location.assign(url.toString());
  });
  return btn;
}

/** Confirm before a page reload that would silently discard a live match. Returns
 *  true to proceed. A match is "in progress" once anyone has ended a turn
 *  (turn > 1) and no one has won yet; a fresh board (turn 1) reloads freely. */
function confirmDiscard(emitter: Emitter): boolean {
  const state = emitter.getState();
  if (state.turn > 1 && state.winner === null) {
    return window.confirm('Abandon the current match?');
  }
  return true;
}

function createMapPicker(emitter: Emitter): HTMLElement {
  const wrap = document.createElement('label');
  wrap.className = 'map-picker tool';
  const glyph = document.createElement('span');
  glyph.className = 'glyph';
  glyph.textContent = '◰';
  const text = document.createElement('span');
  text.className = 'tool-label';
  text.textContent = 'Map';
  const sel = document.createElement('select');
  sel.className = 'map-select';
  const params = new URLSearchParams(window.location.search);
  const current = resolveMapName(params.get('map'));
  for (const name of MAP_NAMES) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = mapLabel(name);
    if (name === current) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => {
    // Switching map reloads the page, discarding any match in progress — guard
    // it, and on cancel restore the select to the currently-loaded map.
    if (!confirmDiscard(emitter)) {
      sel.value = current;
      return;
    }
    const next = sel.value as MapName;
    const url = new URL(window.location.href);
    url.searchParams.set('map', next);
    window.location.assign(url.toString());
  });
  // Prevent the wrapping `.tool` button from receiving the click & stealing
  // focus when the user just wants to open the dropdown.
  sel.addEventListener('click', (e) => e.stopPropagation());
  wrap.appendChild(glyph);
  wrap.appendChild(text);
  wrap.appendChild(sel);
  return wrap;
}

function makeTool(label: string, glyph: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tool';
  b.innerHTML = `<span class="glyph">${glyph}</span><span class="tool-label">${label}</span>`;
  return b;
}

function makeDivider(): HTMLElement {
  const d = document.createElement('span');
  d.className = 'divider';
  return d;
}

function flashTool(btn: HTMLElement, msg: string, err = false): void {
  const labelEl = btn.querySelector<HTMLElement>('.tool-label');
  if (!labelEl) return;
  const original = labelEl.textContent;
  labelEl.textContent = msg;
  btn.classList.toggle('flash', !err);
  btn.classList.toggle('flash-err', err);
  window.setTimeout(() => {
    if (labelEl.textContent === msg) {
      labelEl.textContent = original;
      btn.classList.remove('flash', 'flash-err');
    }
  }, 1800);
}

// ─────────────────────────── Actions (AI config + end turn) ──────────────────

type ActionsDeps = {
  emitter: Emitter;
  aiDriver: AIDriver;
  animQueue: AnimationQueue;
  /** True once the skirmish day cap has adjudicated the match. Treated exactly
   *  like `state.winner !== null` here — the match is over, the button is dead. */
  capped: (state: GameState) => boolean;
};

type Actions = {
  root: HTMLElement;
  update(state: GameState): void;
};

function createActions(deps: ActionsDeps): Actions {
  const root = document.createElement('div');
  root.className = 'actions';

  // AI config strip.
  const aiConfig = document.createElement('div');
  aiConfig.className = 'ai-config';
  const aiLabel = document.createElement('span');
  aiLabel.className = 'ai-label';
  aiLabel.textContent = 'controllers';
  aiConfig.appendChild(aiLabel);

  for (const pid of [0, 1] as PlayerId[]) {
    const grp = document.createElement('span');
    grp.className = 'grp';
    const tag = document.createElement('span');
    tag.textContent = `P${pid + 1}`;
    const sel = document.createElement('select');
    for (const c of AI_CHOICES) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c[0]!.toUpperCase() + c.slice(1);
      sel.appendChild(opt);
    }
    sel.value = deps.aiDriver.getPlayerAI(pid);
    sel.addEventListener('change', () => {
      deps.aiDriver.setPlayerAI(pid, sel.value as AIChoice);
    });
    grp.appendChild(tag);
    grp.appendChild(sel);
    aiConfig.appendChild(grp);
  }

  // End-turn cluster.
  const cluster = document.createElement('div');
  cluster.className = 'end-turn-cluster';

  const turnMeta = document.createElement('div');
  turnMeta.className = 'turn-meta';
  const movesV = document.createElement('div');
  movesV.className = 'moves';
  const movesK = document.createElement('div');
  movesK.className = 'moves-k';
  movesK.textContent = 'Units to Act';
  turnMeta.appendChild(movesV);
  turnMeta.appendChild(movesK);

  const endTurn = document.createElement('button');
  endTurn.type = 'button';
  endTurn.className = 'end-turn';
  endTurn.dataset.action = 'end-turn';
  // The ring shows the share of units still ready (--ready-frac, set in
  // update()) — the Night Ops design's End Turn dial.
  endTurn.innerHTML =
    '<span class="et-ring" aria-hidden="true"></span>End turn <span class="kbd-ret">↵</span>';
  endTurn.addEventListener('click', () => {
    const state = deps.emitter.getState();
    if (state.winner !== null || deps.capped(state)) return;
    // Same turn-steal guard as the Enter keybind: while the AI holds input lock
    // it is mid-plan, and while animations are settling the board is between
    // states. A click in either window would flip currentPlayer and let the
    // AI's trailing END_TURN end the human's turn — so refuse the click.
    if (deps.aiDriver.inputLocked(state) || deps.animQueue.busy()) return;
    deps.emitter.dispatch({ type: 'END_TURN' });
  });

  cluster.appendChild(turnMeta);
  cluster.appendChild(endTurn);

  root.appendChild(aiConfig);
  root.appendChild(cluster);

  function update(state: GameState): void {
    const current = state.currentPlayer;
    const owned = Object.values(state.units).filter((u) => u.owner === current);
    const remaining = owned.filter((u) => !u.hasActed).length;
    movesV.innerHTML = `<em>${remaining}</em> / ${owned.length}`;
    cluster.dataset.player = String(current);
    const frac = owned.length === 0 ? 0 : remaining / owned.length;
    cluster.style.setProperty('--ready-frac', frac.toFixed(3));
    endTurn.setAttribute(
      'aria-label',
      remaining > 0 ? `End turn, ${remaining} ${remaining === 1 ? 'unit' : 'units'} still ready` : 'End turn',
    );
    // Disable when the match is over (won outright OR adjudicated at the day
    // cap), and also during an AI turn: the click handler is inert then (see
    // its guard), so the button must read as disabled rather than falsely
    // inviting a click.
    const disabled =
      state.winner !== null || deps.capped(state) || deps.aiDriver.inputLocked(state);
    endTurn.disabled = disabled;
    endTurn.classList.toggle('disabled', disabled);
  }

  return { root, update };
}

// ─────────────────────────── Winner overlay ──────────────────────────────────

type WinnerOverlay = {
  root: HTMLElement;
  update(state: GameState): void;
};

/**
 * The match-over scrim. Two outcomes share it:
 *
 *   - a real win — `state.winner` is set by the engine, the eyebrow reads
 *     "Match Concluded", and Dismiss is offered so the player can study the
 *     final board (canvas input is already dead via `state.winner`);
 *   - a day-cap adjudication — `state.winner` is still null (no rule was
 *     broken), so the eyebrow reads "Adjudicated" and Dismiss is WITHHELD:
 *     the fixed, pointer-events-auto scrim is doing half the input blocking
 *     here, and dismissing it would hand the board back after the match had
 *     been called. See src/renderer/adjudication.ts.
 */
function createWinnerOverlay(capped: (state: GameState) => boolean): WinnerOverlay {
  const root = document.createElement('div');
  root.className = 'winner-overlay';
  root.hidden = true;

  const dialog = document.createElement('div');
  dialog.className = 'winner-dialog';

  const eyebrow = document.createElement('div');
  eyebrow.className = 'winner-eyebrow';
  eyebrow.textContent = 'Match Concluded';

  const title = document.createElement('h2');
  title.className = 'winner-title';

  const subtitle = document.createElement('div');
  subtitle.className = 'winner-subtitle';

  const buttons = document.createElement('div');
  buttons.className = 'winner-buttons';

  const playAgain = makeTool('Play Again', '↻');
  playAgain.classList.add('primary');
  playAgain.addEventListener('click', () => {
    // Reload preserves the current `?map=` (and any other params), giving us
    // a fresh state via main.ts without juggling reducer reset paths.
    window.location.reload();
  });

  const dismiss = makeTool('Dismiss', '×');
  dismiss.addEventListener('click', () => {
    root.hidden = true;
  });

  buttons.appendChild(playAgain);
  buttons.appendChild(dismiss);

  dialog.appendChild(eyebrow);
  dialog.appendChild(title);
  dialog.appendChild(subtitle);
  dialog.appendChild(buttons);
  root.appendChild(dialog);

  function update(state: GameState): void {
    if (state.winner === null && !capped(state)) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    if (state.winner !== null) {
      delete root.dataset.adjudicated;
      dismiss.hidden = false;
      root.dataset.player = String(state.winner);
      eyebrow.textContent = 'Match Concluded';
      title.textContent = `${PLAYER_NAMES[state.winner]} victorious`;
      subtitle.textContent = `Player ${state.winner + 1} captured the field on day ${dayOf(state.turn)}.`;
      return;
    }
    const verdict = adjudicate(state);
    root.dataset.adjudicated = '';
    dismiss.hidden = true;
    if (verdict === 'draw') delete root.dataset.player;
    else root.dataset.player = String(verdict);
    eyebrow.textContent = ADJUDICATED_EYEBROW;
    title.textContent = adjudicationTitle(verdict, PLAYER_NAMES);
    subtitle.textContent = adjudicationDetail(verdict);
  }

  return { root, update };
}

// ─────────────────────────── Cancel chip ─────────────────────────────────────

type CancelChip = {
  root: HTMLElement;
  /** Show for any non-idle input node; hide in idle. */
  setKind(kind: string): void;
};

function createCancelChip(onCancel: () => void): CancelChip {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cancel-chip';
  btn.dataset.action = 'cancel';
  btn.innerHTML = 'Cancel <span class="kbd-esc">esc</span>';
  btn.hidden = true; // idle at mount
  btn.addEventListener('click', () => onCancel());
  return {
    root: btn,
    setKind(kind: string): void {
      btn.hidden = kind === 'idle';
    },
  };
}

// ─────────────────────────── Replay modal ────────────────────────────────────

function openReplayModal(deps: ToolshelfDeps): void {
  // Single-instance: dismiss any existing modal first.
  document.querySelector('.replay-modal')?.remove();

  const overlay = document.createElement('div');
  overlay.className = 'replay-modal';
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.remove();
  });

  const dialog = document.createElement('div');
  dialog.className = 'replay-dialog';

  const header = document.createElement('div');
  header.className = 'replay-header';
  const title = document.createElement('h2');
  title.textContent = 'Replay Log';
  const closeBtn = makeTool('Close', '×');
  closeBtn.addEventListener('click', () => overlay.remove());
  header.appendChild(title);
  header.appendChild(closeBtn);

  const fileRow = document.createElement('div');
  fileRow.className = 'replay-file-row';
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.jsonl,application/jsonl,text/plain';
  fileInput.className = 'replay-file';
  fileRow.appendChild(fileInput);

  const textarea = document.createElement('textarea');
  textarea.className = 'replay-textarea';
  textarea.placeholder = 'Paste a match JSONL log here, or pick a file above.';

  const loadBtn = makeTool('Load', '◈');
  loadBtn.classList.add('primary');

  const status = document.createElement('div');
  status.className = 'replay-status';
  status.textContent = 'no log loaded';

  const controls = document.createElement('div');
  controls.className = 'replay-controls';
  const firstBtn = makeTool('|<<', '⏮');
  const prevBtn = makeTool('Prev', '◀');
  const playBtn = makeTool('Play', '▶');
  const nextBtn = makeTool('Next', '▶');
  const lastBtn = makeTool('|>>', '⏭');
  for (const b of [firstBtn, prevBtn, playBtn, nextBtn, lastBtn]) b.disabled = true;

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '0';
  slider.value = '0';
  slider.className = 'replay-slider';
  slider.disabled = true;

  controls.append(firstBtn, prevBtn, playBtn, nextBtn, lastBtn, slider);

  dialog.append(header, fileRow, textarea, loadBtn, controls, status);
  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  // ── Replay state ──────────────────────────────────────────────────────────
  type Ctx = { states: GameState[]; frame: number };
  let ctx: Ctx | null = null;
  let playing = false;
  let timerId: ReturnType<typeof setInterval> | null = null;

  function gotoFrame(frame: number): void {
    if (!ctx) return;
    const clamped = Math.max(0, Math.min(ctx.states.length - 1, frame));
    ctx.frame = clamped;
    const state = ctx.states[clamped]!;
    deps.animQueue.clear();
    deps.emitter.setState(state);
    slider.value = String(clamped);
    status.textContent = `frame ${clamped} / ${ctx.states.length - 1} · turn ${state.turn} · p${state.currentPlayer + 1}`;
  }

  function stopPlayback(): void {
    playing = false;
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
    playBtn.querySelector('.tool-label')!.textContent = 'Play';
  }

  function startPlayback(): void {
    if (!ctx) return;
    if (ctx.frame >= ctx.states.length - 1) ctx.frame = 0;
    playing = true;
    playBtn.querySelector('.tool-label')!.textContent = 'Pause';
    timerId = setInterval(() => {
      if (!ctx) return;
      if (ctx.frame >= ctx.states.length - 1) {
        stopPlayback();
        return;
      }
      gotoFrame(ctx.frame + 1);
    }, 250);
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (): void => {
      textarea.value = String(reader.result ?? '');
    };
    reader.readAsText(file);
  });

  loadBtn.addEventListener('click', () => {
    try {
      const text = textarea.value.trim();
      if (!text) {
        status.textContent = 'paste a log or pick a file first';
        return;
      }
      const parsed = parseLog(text);
      const mapJson = (MAPS as Record<string, unknown>)[parsed.header.map];
      if (!mapJson) throw new Error(`unknown map "${parsed.header.map}"`);
      const initial = loadMap(mapJson);
      const result = replay(initial, parsed.actions);
      ctx = { states: result.states, frame: 0 };
      slider.disabled = false;
      slider.min = '0';
      slider.max = String(result.states.length - 1);
      slider.value = '0';
      for (const b of [firstBtn, prevBtn, playBtn, nextBtn, lastBtn]) b.disabled = false;
      gotoFrame(0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      status.textContent = `load failed: ${msg}`;
      status.classList.add('error');
      window.setTimeout(() => status.classList.remove('error'), 2400);
    }
  });

  firstBtn.addEventListener('click', () => {
    stopPlayback();
    gotoFrame(0);
  });
  prevBtn.addEventListener('click', () => {
    stopPlayback();
    if (ctx) gotoFrame(ctx.frame - 1);
  });
  nextBtn.addEventListener('click', () => {
    stopPlayback();
    if (ctx) gotoFrame(ctx.frame + 1);
  });
  lastBtn.addEventListener('click', () => {
    stopPlayback();
    if (ctx) gotoFrame(ctx.states.length - 1);
  });
  playBtn.addEventListener('click', () => {
    if (playing) stopPlayback();
    else startPlayback();
  });
  slider.addEventListener('input', () => {
    stopPlayback();
    gotoFrame(Number(slider.value));
  });
}

// ─────────────────────────── Styles ──────────────────────────────────────────

let stylesInjected = false;

function ensureStyle(): void {
  if (stylesInjected) return;
  stylesInjected = true;
  const css = `
.chrome-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 10;
  font-family: var(--font-ui);
}

.chrome-top {
  position: absolute;
  top: 0; left: 0; right: 0;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: stretch;
  padding: 14px 22px 0;
  gap: 16px;
  animation: chrome-settle 0.7s 0.05s both cubic-bezier(.2,.7,.2,1);
}

.chrome-bottom {
  position: absolute;
  bottom: 0; left: 0; right: 0;
  display: grid;
  /* The tools column may shrink (it wraps); the End Turn column never does, so
     End Turn stays on screen at every width. With 1fr 1fr the unwrapped tool
     row's min-content pushed End Turn past the right edge below ~1300px. */
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  padding: 0 22px 18px;
  gap: 16px;
  animation: chrome-settle 0.7s 0.25s both cubic-bezier(.2,.7,.2,1);
}

@keyframes chrome-settle {
  from { opacity: 0; transform: translateY(-6px); }
  to   { opacity: 1; transform: translateY(0); }
}
.chrome-bottom { animation-name: chrome-settle-up; }
@keyframes chrome-settle-up {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: translateY(0); }
}

/* ── Player panels ── */
.player-panel {
  background: var(--panel);
  border: 1px solid var(--rule);
  padding: 12px 18px;
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 16px;
  position: relative;
  overflow: hidden;
  min-height: 70px;
  transition: opacity 0.2s ease;
}
.player-panel.p1 {
  border-left: 3px solid var(--p1);
  background: linear-gradient(90deg, var(--p1-glow) 0%, transparent 70%), var(--panel);
}
.player-panel.p2 {
  border-right: 3px solid var(--p2);
  background: linear-gradient(-90deg, var(--p2-glow) 0%, transparent 70%), var(--panel);
  direction: rtl;
}
.player-panel.p2 > * { direction: ltr; }
.player-panel.p2 .stats { flex-direction: row-reverse; }
.player-panel.p2 .stat { align-items: flex-end; }
.player-panel.p2 .meta { text-align: right; }
.player-panel.inactive { opacity: 0.62; }

.player-panel.active::after {
  content: '';
  position: absolute;
  top: 0; left: 0; right: 0;
  height: 2px;
  background: var(--gold);
  animation: pp-pulse 2.6s ease-in-out infinite;
}
@keyframes pp-pulse {
  0%, 100% { opacity: 0.25; }
  50% { opacity: 1; }
}

.marker {
  width: 40px; height: 40px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-family: var(--font-px);
  font-weight: 600;
  font-size: 13px;
  letter-spacing: 0.06em;
  position: relative;
}
.marker::after {
  content: '';
  position: absolute;
  inset: -4px;
  border-radius: 50%;
  border: 1px solid currentColor;
  opacity: 0.32;
}
.p1 .marker { background: var(--p1); color: #2a0c0c; box-shadow: 0 0 16px var(--p1-glow); }
.p2 .marker { background: var(--p2); color: #0a1e2a; box-shadow: 0 0 16px var(--p2-glow); }

.meta { display: flex; flex-direction: column; gap: 3px; }
.meta .label {
  font-size: 9.5px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--ink-faint);
}
.meta .name {
  font-family: var(--font-px);
  font-weight: 500;
  font-size: 21px;
  line-height: 1;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.stats {
  display: flex;
  gap: 20px;
  align-items: baseline;
}
.stat { display: flex; flex-direction: column; gap: 2px; align-items: flex-start; }
.stat .v {
  font-family: var(--font-px);
  font-feature-settings: 'lnum' 'tnum';
  font-weight: 500;
  font-size: 24px;
  line-height: 1;
  color: var(--gold);
}
.stat .v.muted { color: var(--ink-dim); }
.stat .k {
  font-size: 9.5px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--ink-faint);
}

/* ── Turn indicator ── */
.turn-indicator {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px 28px;
  border-left: 1px solid var(--rule);
  border-right: 1px solid var(--rule);
  background: linear-gradient(180deg, rgba(42,36,25,0.5), transparent);
  min-width: 200px;
}
.turn-indicator .phase {
  font-size: 9.5px;
  letter-spacing: 0.32em;
  text-transform: uppercase;
  color: var(--gold-dim);
}
.turn-indicator .turn-n {
  font-family: var(--font-px);
  font-weight: 400;
  font-size: 32px;
  line-height: 1;
  color: var(--ink);
  font-feature-settings: 'lnum';
  letter-spacing: -0.02em;
}
.turn-indicator .turn-n em {
  font-style: normal;
  color: var(--gold);
  font-weight: 500;
}
.turn-indicator .arrow {
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 9.5px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--ink-faint);
}
.turn-indicator[data-player="0"] .arrow .dot {
  background: var(--p1);
  box-shadow: 0 0 8px var(--p1);
}
.turn-indicator[data-player="1"] .arrow .dot {
  background: var(--p2);
  box-shadow: 0 0 8px var(--p2);
}
.turn-indicator .arrow .dot {
  width: 6px; height: 6px; border-radius: 50%;
  background: var(--gold);
}

/* ── Objective slot (campaign), under the top panels ── */
.chrome-objective {
  grid-column: 1 / -1;
  display: flex;
  justify-content: center;
  pointer-events: none;
}
.chrome-objective:empty { display: none; }

/* ── Footer left column: prompt band (hint + Cancel chip) over the tools ── */
.chrome-left {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
/* Fixed height (room for a two-line hint) and no wrapping, so the band — and
   with it the measured footer and the fitted board — never changes size when
   the Cancel chip shows or a hint appears: the board must not jump on select. */
.chrome-band {
  min-height: 56px;
  max-width: 100%;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 10px;
  pointer-events: none;
}
.chrome-band .cancel-chip { flex: none; }
/* Keep the chip's slot reserved while hidden (idle) so showing it doesn't
   reflow the hint beside it. */
.chrome-band .cancel-chip[hidden] { display: inline-flex; visibility: hidden; }

/* ── Toolshelf ── */
.toolshelf {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  min-width: 0;
  pointer-events: auto;
}
/* The mobile disclosure toggle is desktop-invisible; the media query reveals it
   and makes the collapsed state hide the individual tools. Desktop ignores both.
   Selector carries a .toolshelf ancestor so it out-specifies the .tool base rule
   below (both are single-class otherwise, and .tool — appearing later — would
   otherwise win the tie and leak the button onto desktop). */
.toolshelf .tools-disclosure { display: none; }
.tool {
  background: var(--panel);
  border: 1px solid var(--rule);
  color: var(--ink-dim);
  padding: 8px 13px;
  font-family: var(--font-ui);
  font-size: 10.5px;
  font-weight: 500;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  transition: all 0.15s ease;
  pointer-events: auto;
}
/* The display: inline-flex above outranks the UA sheet's [hidden] rule, so
   hiding a .tool needs saying explicitly — the winner overlay withholds its
   Dismiss button that way when the result is an adjudication. */
.tool[hidden] { display: none; }
.tool:hover {
  border-color: var(--gold-dim);
  color: var(--ink);
  background: var(--panel-2);
}
.tool:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.tool .glyph {
  font-family: var(--font-px);
  font-style: normal;
  color: var(--gold-dim);
  font-size: 14px;
  line-height: 0;
}
.tool.flash { color: var(--ink); border-color: var(--gold); }
.tool.flash-err { color: #ff8a8a; border-color: #b04040; }
.tool.off .glyph { color: var(--ink-faint); }

.divider {
  width: 1px;
  height: 20px;
  background: var(--rule);
  margin: 0 3px;
}

.map-picker { cursor: default; padding-right: 8px; }
.map-picker .map-select {
  background: transparent;
  border: 1px solid var(--rule);
  color: var(--ink);
  font-family: var(--font-ui);
  font-size: 10px;
  padding: 3px 6px;
  letter-spacing: 0.10em;
  text-transform: uppercase;
  cursor: pointer;
  margin-left: 4px;
}

/* ── Actions cluster ── */
.actions {
  display: flex;
  flex-direction: column;
  align-items: end;
  gap: 10px;
}
.ai-config {
  display: flex;
  gap: 14px;
  align-items: center;
  font-size: 10px;
  color: var(--ink-faint);
  letter-spacing: 0.22em;
  text-transform: uppercase;
  background: var(--panel);
  border: 1px solid var(--rule);
  padding: 6px 13px;
  pointer-events: auto;
}
.ai-config .ai-label {
  font-family: var(--font-px);
  font-style: normal;
  text-transform: none;
  letter-spacing: 0;
  color: var(--gold-dim);
  font-size: 13px;
}
.ai-config select {
  background: transparent;
  border: 1px solid var(--rule);
  color: var(--ink);
  font-family: var(--font-ui);
  font-size: 10px;
  padding: 3px 8px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  cursor: pointer;
  pointer-events: auto;
}
.ai-config .grp { display: inline-flex; gap: 6px; align-items: center; }

.end-turn-cluster {
  display: flex;
  align-items: stretch;
  border: 1px solid var(--p1-dim);
  background: var(--panel);
  pointer-events: auto;
  transition: border-color 0.2s ease;
}
.end-turn-cluster[data-player="1"] { border-color: var(--p2-dim); }

.turn-meta {
  padding: 10px 16px;
  text-align: right;
  line-height: 1.2;
  border-right: 1px solid var(--rule);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
}
.turn-meta .moves {
  font-family: var(--font-px);
  font-feature-settings: 'lnum' 'tnum';
  font-size: 20px;
  color: var(--ink);
  font-weight: 500;
  line-height: 1;
}
.turn-meta .moves em { color: var(--gold); font-style: normal; }
.turn-meta .moves-k {
  font-size: 9.5px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--ink-faint);
}

.end-turn {
  background: linear-gradient(180deg, var(--p1) 0%, #b33636 100%);
  color: #fff;
  border: none;
  padding: 0 24px;
  font-family: var(--font-px);
  font-size: 18px;
  font-weight: 500;
  letter-spacing: 0.02em;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 12px;
  transition: filter 0.1s ease, background 0.2s ease;
  position: relative;
  overflow: hidden;
  pointer-events: auto;
}
.end-turn-cluster[data-player="1"] .end-turn {
  background: linear-gradient(180deg, var(--p2) 0%, #2f6789 100%);
}
.end-turn::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(255,255,255,0.12), transparent 50%);
  pointer-events: none;
}
.end-turn:hover { filter: brightness(1.08); }
.end-turn:active { filter: brightness(0.92); }
.end-turn:disabled, .end-turn.disabled {
  background: var(--panel-2);
  color: var(--ink-faint);
  opacity: 0.55;
  cursor: default;
  filter: none;
}
.end-turn .kbd-ret {
  font-family: var(--font-ui);
  font-size: 11px;
  background: rgba(0,0,0,0.28);
  padding: 3px 7px;
  border-radius: 2px;
  letter-spacing: 0;
  font-weight: 400;
}

/* ── Replay modal ── */
.replay-modal {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(0,0,0,0.7);
  display: grid;
  place-items: center;
  pointer-events: auto;
  font-family: var(--font-ui);
}
.replay-dialog {
  background: var(--panel);
  border: 1px solid var(--rule-strong);
  width: min(560px, calc(100vw - 40px));
  padding: 20px 22px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-shadow: 0 30px 80px -20px rgba(0,0,0,0.7);
}
.replay-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.replay-header h2 {
  margin: 0;
  font-family: var(--font-px);
  font-weight: 500;
  font-size: 22px;
  color: var(--ink);
}
.replay-file { font-family: inherit; color: var(--ink-dim); font-size: 11px; }
.replay-textarea {
  min-height: 100px;
  resize: vertical;
  font: 11px var(--font-ui);
  background: var(--bg);
  color: var(--ink);
  border: 1px solid var(--rule);
  padding: 8px;
}
.replay-controls {
  display: flex;
  gap: 4px;
  align-items: center;
}
.replay-slider {
  flex: 1;
  accent-color: var(--gold);
}
.replay-status {
  font-size: 11px;
  color: var(--ink-dim);
  min-height: 1.4em;
  letter-spacing: 0.04em;
}
.replay-status.error { color: #ff8a8a; }
.tool.primary {
  background: var(--panel-2);
  color: var(--ink);
  border-color: var(--gold-dim);
}
.tool.primary:hover {
  background: var(--gold-dim);
  color: #1a1410;
}

/* ── Winner overlay ── */
.winner-overlay {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: radial-gradient(ellipse at center, rgba(10,6,2,0.7), rgba(0,0,0,0.92));
  display: grid;
  place-items: center;
  pointer-events: auto;
  animation: winner-fade 0.5s ease both;
}
.winner-overlay[hidden] { display: none; }
@keyframes winner-fade {
  from { opacity: 0; }
  to   { opacity: 1; }
}
.winner-dialog {
  background: var(--panel);
  border: 1px solid var(--rule-strong);
  padding: 32px 44px 28px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 360px;
  box-shadow: 0 30px 80px -16px rgba(0,0,0,0.85);
  position: relative;
}
.winner-overlay[data-player="0"] .winner-dialog {
  border-top: 3px solid var(--p1);
  box-shadow: 0 30px 80px -16px rgba(0,0,0,0.85),
              0 0 60px -10px var(--p1-glow);
}
.winner-overlay[data-player="1"] .winner-dialog {
  border-top: 3px solid var(--p2);
  box-shadow: 0 30px 80px -16px rgba(0,0,0,0.85),
              0 0 60px -10px var(--p2-glow);
}
.winner-eyebrow {
  font-size: 10px;
  letter-spacing: 0.32em;
  text-transform: uppercase;
  color: var(--gold-dim);
  font-family: var(--font-ui);
}
.winner-title {
  margin: 0;
  font-family: var(--font-px);
  font-weight: 500;
  font-size: 32px;
  line-height: 1.1;
  color: var(--ink);
}
/* Adjudicated draw: no side to accent, so the dialog takes the neutral gold
   rule rather than sitting borderless. An adjudicated WIN keeps its player
   accent above — hence the :not([data-player]). */
.winner-overlay[data-adjudicated]:not([data-player]) .winner-dialog {
  border-top: 3px solid var(--gold-dim);
}
.winner-overlay[data-player="0"] .winner-title { color: var(--p1); }
.winner-overlay[data-player="1"] .winner-title { color: var(--p2); }
.winner-subtitle {
  font-family: var(--font-ui);
  font-size: 11.5px;
  color: var(--ink-dim);
  letter-spacing: 0.06em;
  margin-bottom: 14px;
}
.winner-buttons {
  display: flex;
  gap: 10px;
  justify-content: center;
}

/* ── Cancel chip ──────────────────────────────────────────────────────────────
   Escape hatch in the prompt band (above the tools). Shows for any
   non-idle input node (toggled via [hidden]); ≥44px tap target. */
.cancel-chip {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 18px;
  background: var(--panel);
  border: 1px solid var(--gold-dim);
  color: var(--ink);
  font-family: var(--font-ui);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  cursor: pointer;
  box-shadow: 0 12px 30px -12px rgba(0,0,0,0.75);
  transition: border-color 0.15s ease, background 0.15s ease;
}
.cancel-chip[hidden] { display: none; }
.cancel-chip:hover { border-color: var(--gold); background: var(--panel-2); }
.cancel-chip .kbd-esc {
  font-size: 10px;
  background: rgba(0,0,0,0.28);
  padding: 2px 6px;
  border-radius: 2px;
  letter-spacing: 0.04em;
  color: var(--ink-dim);
}
/* On touch the Esc hint is meaningless — drop it. */
@media (pointer: coarse) {
  .cancel-chip .kbd-esc { display: none; }
}

/* ── Responsive: phones / narrow windows ──────────────────────────────────────
   The repo's first @media query. Pre-fix at 390px the top grid's 1fr player
   panels starved (funds clipped by overflow:hidden), the toolshelf overflowed
   with no wrap, and the end-turn cluster ran off-screen. This breakpoint tightens
   the top chrome so Coffer always fits, wraps + collapses the toolshelf behind a
   disclosure, drops the AI config, and guarantees a full-size End Turn button. */
@media (max-width: 720px) {
  /* Top chrome: tighter, honour the notch/status-bar safe area. */
  .chrome-top {
    padding: calc(8px + env(safe-area-inset-top)) 10px 0;
    gap: 8px;
  }
  /* Grid children must be allowed to shrink below their content size, or the
     player panels overflow and clip .stats (funds) again. */
  .chrome-top > * { min-width: 0; }

  .turn-indicator {
    min-width: 0;
    padding: 4px 10px;
  }
  /* Keep the dot + "Day NN"; drop the two secondary strings to save width. */
  .turn-indicator .phase { display: none; }
  .turn-indicator .arrow-text { display: none; }
  .turn-indicator .turn-n { font-size: 24px; }

  .player-panel {
    min-height: auto;
    padding: 8px 10px;
    gap: 8px;
  }
  .marker { width: 24px; height: 24px; font-size: 11px; }
  .meta .label { display: none; }
  .meta .name { font-size: 13px; }
  .stat .v { font-size: 15px; }
  .stat .k { font-size: 8px; letter-spacing: 0.12em; }
  /* Units count is expendable; hiding it guarantees the gameplay-critical
     Coffer (funds) never gets clipped. */
  .stat-units { display: none; }

  /* The 390px Coffer clip. The panel is a fixed-width grid cell with
     overflow:hidden, and its 1fr name column carries grid's automatic
     min-content floor — so when marker + name + coffer exceed the cell, nothing
     shrinks and the LAST column is simply sliced off. At 390px that means the
     panel needs 154px of content in a 130px box and "COFFER" loses its tail.
     Fix: let the name column absorb the shortfall (minmax(0,1fr) removes the
     floor, ellipsis keeps it legible) while the stats column holds its
     intrinsic width. Funds now clip last instead of first. */
  .player-panel { grid-template-columns: auto minmax(0, 1fr) auto; }
  .player-panel .meta { min-width: 0; }
  .player-panel .meta .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .player-panel .stats { flex: 0 0 auto; }
  .stat .v, .stat .k { white-space: nowrap; }

  /* Bottom chrome: toolshelf (left, shrinkable) + end-turn cluster (right,
     never shrinks), honouring the bottom safe area. */
  .chrome-bottom {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    padding: 8px 10px calc(8px + env(safe-area-inset-bottom));
  }

  .toolshelf {
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
  }
  /* Match the base rule's specificity so this reveal wins inside the query. */
  .toolshelf .tools-disclosure { display: inline-flex; }
  /* Collapsed (the mobile default): hide every tool but the disclosure toggle. */
  .toolshelf.collapsed .tool:not(.tools-disclosure),
  .toolshelf.collapsed .divider { display: none; }

  /* AI controllers strip is desktop-only chrome; URL params still configure AI. */
  .ai-config { display: none; }

  .end-turn-cluster { flex-shrink: 0; }
  .end-turn { min-height: 48px; padding: 0 18px; font-size: 16px; }
}

/* Below 400px the "Units to Act" meta is dropped so the End Turn button keeps
   its full tap target on the smallest phones. */
@media (max-width: 400px) {
  .end-turn-cluster .turn-meta { display: none; }

  /* At this width even an ellipsized faction name ("Verm…") can't buy the
     Coffer enough room — the panel is ~24px short — so drop the name outright.
     The coloured I/II marker already identifies the side and the turn
     indicator's dot says whose turn it is, while the funds figure has no
     substitute. Same "shed the expendable string" ladder as .stat-units above.
     Only the name is hidden, not the .meta wrapper — the wrapper is the grid's
     1fr track, and removing it would slide the stats out of the trailing column
     and un-mirror the two panels. */
  .player-panel .meta .name { display: none; }
}
`;
  const style = document.createElement('style');
  style.dataset.bats = 'chrome';
  style.textContent = css;
  document.head.appendChild(style);
}
