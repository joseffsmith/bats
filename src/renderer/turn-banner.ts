// Turn handover banner + income toast.
//
// Ending a turn used to be silent: the only cue was which player panel lit up,
// income landed without notice, and the AI turn began straight away. This
// module announces each applied END_TURN with a short, non-blocking banner
// under the top chrome — "Cobalt's turn · Day 2" — and, when the ending player
// banked income (the engine grants it at END_TURN, to the player whose turn
// just ended), a "+$1,000" toast that floats off that player's coffer.
//
//   desktop → banner below the header; toast rises from the earning player's
//             Coffer stat in their panel (both panels are always on screen).
//   mobile  → banner below the HUD strip; the strip only shows the incoming
//             player's coffer, so the income rides in the banner's sub-line
//             ("Vermilion banked +$1,000") rather than on the wrong number.
//
// Everything is pointer-events:none and lives ~1.6s, so it never eats a click
// or delays play. Disabled under `?ambient=off` (static golden captures) and
// once the match is over. Reduced motion → fade only, no slide.

import type { GameState, PlayerId } from '../engine/core/types';
import type { Emitter } from './emitter';

const PLAYER_NAMES: Record<PlayerId, string> = { 0: 'Vermilion', 1: 'Cobalt' };

/** Banner lifetime; the CSS keyframes are written against this. */
export const TURN_BANNER_MS = 1600;

export type TurnBanner = {
  destroy(): void;
};

export type TurnBannerDeps = {
  parent: HTMLElement;
  emitter: Emitter;
  /** Distance from the viewport top to place the banner (the measured top
   *  chrome inset), read at show time. */
  topOffset: () => number;
  /** The earning player's coffer element for the floating toast, or null when
   *  that number isn't on screen (mobile) — the banner sub-line covers it. */
  cofferAnchor?: (pid: PlayerId) => HTMLElement | null;
  /** False under `?ambient=off`: nothing transient in golden captures. */
  enabled?: boolean;
  /** Extra "match is over" predicate (day-cap adjudication). */
  matchConcluded?: () => boolean;
};

/** Player-facing "Day" from the engine's ply counter (see chrome.ts). */
function dayOf(turn: number): number {
  return Math.ceil(turn / 2);
}

function money(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

export function createTurnBanner(deps: TurnBannerDeps): TurnBanner {
  ensureStyle();

  const banner = document.createElement('div');
  banner.className = 'turn-banner';
  banner.hidden = true;
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  const line = document.createElement('div');
  line.className = 'turn-banner-line';
  const dot = document.createElement('span');
  dot.className = 'turn-banner-dot';
  const who = document.createElement('strong');
  who.className = 'turn-banner-who';
  const day = document.createElement('span');
  day.className = 'turn-banner-day';
  line.append(dot, who, day);
  const sub = document.createElement('div');
  sub.className = 'turn-banner-sub';
  banner.append(line, sub);
  deps.parent.appendChild(banner);

  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  const toasts = new Set<HTMLElement>();

  const snapshot = (s: GameState): [number, number] => [s.players[0].funds, s.players[1].funds];
  let lastFunds = snapshot(deps.emitter.getState());

  function restartAnimation(el: HTMLElement): void {
    el.classList.remove('run');
    void el.offsetWidth; // reflow so the keyframes start over
    el.classList.add('run');
  }

  function showBanner(state: GameState, ender: PlayerId, income: number): void {
    const next = state.currentPlayer;
    banner.dataset.player = String(next);
    who.textContent = `${PLAYER_NAMES[next]}'s turn`;
    day.textContent = `Day ${dayOf(state.turn)}`;
    const toastShown = income > 0 && showToast(ender, income);
    if (income > 0 && !toastShown) {
      sub.textContent = `${PLAYER_NAMES[ender]} banked +${money(income)}`;
      sub.hidden = false;
    } else {
      sub.textContent = '';
      sub.hidden = true;
    }
    banner.style.top = `${Math.round(deps.topOffset()) + 10}px`;
    banner.hidden = false;
    restartAnimation(banner);
    if (hideTimer !== null) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      banner.hidden = true;
      banner.classList.remove('run');
      hideTimer = null;
    }, TURN_BANNER_MS);
  }

  /** Float "+$X" off the earning player's coffer. False when no anchor. */
  function showToast(pid: PlayerId, income: number): boolean {
    const anchor = deps.cofferAnchor?.(pid) ?? null;
    if (!anchor) return false;
    const r = anchor.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const toast = document.createElement('div');
    toast.className = 'income-toast';
    toast.dataset.player = String(pid);
    toast.textContent = `+${money(income)}`;
    toast.style.left = `${Math.round(r.left + r.width / 2)}px`;
    toast.style.top = `${Math.round(r.bottom)}px`;
    deps.parent.appendChild(toast);
    toasts.add(toast);
    restartAnimation(toast);
    setTimeout(() => {
      toast.remove();
      toasts.delete(toast);
    }, TURN_BANNER_MS);
    return true;
  }

  const unsub = deps.emitter.on((ev) => {
    if (ev.type !== 'stateChanged') return;
    const prev = lastFunds;
    lastFunds = snapshot(ev.state);
    // Only a freshly-APPLIED END_TURN (the emitter nulls `action` for no-ops,
    // setState refreshes and replay scrubbing).
    if (ev.action?.type !== 'END_TURN') return;
    if (deps.enabled === false) return;
    if (ev.state.winner !== null || deps.matchConcluded?.()) return;
    const ender: PlayerId = ev.state.currentPlayer === 0 ? 1 : 0;
    const income = ev.state.players[ender].funds - prev[ender];
    showBanner(ev.state, ender, income);
  });

  return {
    destroy(): void {
      unsub();
      if (hideTimer !== null) clearTimeout(hideTimer);
      for (const t of toasts) t.remove();
      toasts.clear();
      banner.remove();
    },
  };
}

// ─────────────────────────── Styles ──────────────────────────────────────────

let stylesInjected = false;

function ensureStyle(): void {
  if (stylesInjected) return;
  stylesInjected = true;
  const css = `
.turn-banner {
  position: fixed;
  left: 50%;
  z-index: 30;
  transform: translateX(-50%);
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 9px 18px 9px;
  min-width: 200px;
  max-width: calc(100vw - 24px);
  background: rgba(22, 15, 20, 0.92);
  border: 1px solid var(--rule-strong, #4a4038);
  border-radius: 12px;
  box-shadow: 0 14px 40px -14px rgba(0, 0, 0, 0.85);
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
  color: var(--ink, #f2ead8);
  opacity: 0;
}
.turn-banner[hidden] { display: none; }
.turn-banner[data-player="0"] { border-top: 3px solid var(--p1, #d8452e); }
.turn-banner[data-player="1"] { border-top: 3px solid var(--p2, #3577e0); }
.turn-banner-line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  white-space: nowrap;
}
.turn-banner-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--p1, #d8452e);
  box-shadow: 0 0 10px var(--p1-glow, rgba(216, 69, 46, 0.6));
}
.turn-banner[data-player="1"] .turn-banner-dot {
  background: var(--p2, #3577e0);
  box-shadow: 0 0 10px var(--p2-glow, rgba(53, 119, 224, 0.6));
}
.turn-banner-who { font-weight: 600; }
.turn-banner-day { color: var(--ink-dim, #c9bfa8); }
.turn-banner-day::before { content: '·'; margin-right: 8px; color: var(--ink-faint, #8a8070); }
.turn-banner-sub {
  font-size: 12px;
  color: var(--gold, #e2b866);
  font-feature-settings: 'lnum' 'tnum';
}
.turn-banner-sub[hidden] { display: none; }
.turn-banner.run { animation: turn-banner-life ${TURN_BANNER_MS}ms ease both; }
@keyframes turn-banner-life {
  0%   { opacity: 0; transform: translate(-50%, -8px); }
  12%  { opacity: 1; transform: translate(-50%, 0); }
  80%  { opacity: 1; transform: translate(-50%, 0); }
  100% { opacity: 0; transform: translate(-50%, -4px); }
}

.income-toast {
  position: fixed;
  z-index: 31;
  pointer-events: none;
  transform: translate(-50%, 0);
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(22, 15, 20, 0.92);
  border: 1px solid var(--gold-dim, #a5843f);
  color: var(--gold, #e2b866);
  font-family: 'Fraunces', serif;
  font-feature-settings: 'lnum' 'tnum';
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  opacity: 0;
}
.income-toast.run { animation: income-toast-life ${TURN_BANNER_MS}ms ease-out both; }
@keyframes income-toast-life {
  0%   { opacity: 0; transform: translate(-50%, 6px); }
  15%  { opacity: 1; transform: translate(-50%, 0); }
  75%  { opacity: 1; transform: translate(-50%, -10px); }
  100% { opacity: 0; transform: translate(-50%, -16px); }
}

@media (prefers-reduced-motion: reduce) {
  @keyframes turn-banner-life {
    0% { opacity: 0; transform: translate(-50%, 0); }
    12%, 80% { opacity: 1; transform: translate(-50%, 0); }
    100% { opacity: 0; transform: translate(-50%, 0); }
  }
  @keyframes income-toast-life {
    0% { opacity: 0; transform: translate(-50%, 0); }
    15%, 75% { opacity: 1; transform: translate(-50%, 0); }
    100% { opacity: 0; transform: translate(-50%, 0); }
  }
}
`;
  const style = document.createElement('style');
  style.dataset.bats = 'turn-banner';
  style.textContent = css;
  document.head.appendChild(style);
}
