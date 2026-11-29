// @vitest-environment jsdom
//
// Turn handover banner + income toast (src/renderer/turn-banner.ts).
//
// Drives a real emitter through END_TURN on a tiny two-HQ map: each HQ is an
// income property, so ending a turn banks INCOME_PER_PROPERTY for the player
// whose turn just ended — exactly what the banner/toast must report.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmitter, type Emitter } from '../src/renderer/emitter';
import { createTurnBanner, TURN_BANNER_MS } from '../src/renderer/turn-banner';
import { INCOME_PER_PROPERTY } from '../src/engine/data';
import { makeState } from './test-helpers';

const fmt = (n: number): string => `$${n.toLocaleString('en-US')}`;

describe('turn banner', () => {
  let emitter: Emitter;
  let root: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="app"><span class="coffer-0">$0</span></div>';
    root = document.getElementById('app')!;
    emitter = createEmitter(
      makeState({
        width: 4,
        height: 1,
        hqs: [
          { owner: 0, pos: { x: 0, y: 0 } },
          { owner: 1, pos: { x: 3, y: 0 } },
        ],
        units: [],
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const banner = (): HTMLElement => root.querySelector<HTMLElement>('.turn-banner')!;

  it('announces the incoming player and day on END_TURN, then hides itself', () => {
    createTurnBanner({ parent: root, emitter, topOffset: () => 60 });
    expect(banner().hidden).toBe(true);

    emitter.dispatch({ type: 'END_TURN' });
    expect(banner().hidden).toBe(false);
    expect(banner().dataset.player).toBe('1');
    expect(banner().querySelector('.turn-banner-who')!.textContent).toBe("Cobalt's turn");
    expect(banner().querySelector('.turn-banner-day')!.textContent).toBe('Day 1');
    expect(banner().style.top).toBe('70px');

    vi.advanceTimersByTime(TURN_BANNER_MS + 10);
    expect(banner().hidden).toBe(true);

    emitter.dispatch({ type: 'END_TURN' });
    expect(banner().querySelector('.turn-banner-who')!.textContent).toBe("Vermilion's turn");
    expect(banner().querySelector('.turn-banner-day')!.textContent).toBe('Day 2');
  });

  it('without a coffer anchor (mobile) the income rides in the sub-line', () => {
    createTurnBanner({ parent: root, emitter, topOffset: () => 44 });
    emitter.dispatch({ type: 'END_TURN' });
    const sub = banner().querySelector<HTMLElement>('.turn-banner-sub')!;
    expect(sub.hidden).toBe(false);
    expect(sub.textContent).toBe(`Vermilion banked +${fmt(INCOME_PER_PROPERTY)}`);
    expect(root.querySelector('.income-toast')).toBeNull();
  });

  it('with a coffer anchor (desktop) a "+$X" toast floats off the earner’s coffer', () => {
    const coffer = root.querySelector<HTMLElement>('.coffer-0')!;
    coffer.getBoundingClientRect = () =>
      ({ left: 100, top: 10, width: 60, height: 20, right: 160, bottom: 30 }) as DOMRect;
    createTurnBanner({
      parent: root,
      emitter,
      topOffset: () => 60,
      cofferAnchor: (pid) => (pid === 0 ? coffer : null),
    });
    emitter.dispatch({ type: 'END_TURN' });
    const toast = root.querySelector<HTMLElement>('.income-toast')!;
    expect(toast.textContent).toBe(`+${fmt(INCOME_PER_PROPERTY)}`);
    expect(toast.dataset.player).toBe('0');
    expect(toast.style.left).toBe('130px');
    // The toast carries the income, so the banner doesn't repeat it.
    expect(banner().querySelector<HTMLElement>('.turn-banner-sub')!.hidden).toBe(true);
    vi.advanceTimersByTime(TURN_BANNER_MS + 10);
    expect(root.querySelector('.income-toast')).toBeNull();
  });

  it('stays silent for non-END_TURN changes, when disabled, and once the match is over', () => {
    createTurnBanner({ parent: root, emitter, topOffset: () => 0, enabled: false });
    emitter.dispatch({ type: 'END_TURN' });
    expect(banner().hidden).toBe(true);

    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById('app')!;
    createTurnBanner({ parent: root, emitter, topOffset: () => 0, matchConcluded: () => true });
    emitter.dispatch({ type: 'END_TURN' });
    expect(banner().hidden).toBe(true);

    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById('app')!;
    createTurnBanner({ parent: root, emitter, topOffset: () => 0 });
    emitter.emit({ type: 'stateChanged', state: emitter.getState(), action: null });
    expect(banner().hidden).toBe(true);
  });
});
