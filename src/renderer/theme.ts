// Night Ops theme — component looks.
//
// The palette and fonts are CSS variables in index.html (:root), which every
// module's own stylesheet already reads, so most of the re-skin happens there.
// This sheet carries what variables can't: the Night Ops component shapes.
//
//   - amber corner brackets on panels and dialogs (8px L-ticks, 2px);
//   - square edges instead of the old rounded cards;
//   - sentence-case labels in place of tracked-out spaced capitals;
//   - team-tinted player panels with a 3px team underline;
//   - the End Turn control as a navy plate with an amber edge and a "units
//     ready" ring (conic gradient driven by --ready-frac from chrome.ts);
//   - chamfered amber primary buttons (cut top-left / bottom-right corners).
//
// Every selector is prefixed with `html` so it out-ranks the module rule it
// restyles regardless of injection order (modules inject their sheets lazily
// at mount); where a base rule carries extra classes/attributes, the override
// repeats them. Installed once from main.ts after the shells mount.

let installed = false;

export function installTheme(): void {
  if (installed) return;
  installed = true;
  const style = document.createElement('style');
  style.dataset.bats = 'theme-night-ops';
  style.textContent = CSS;
  document.head.appendChild(style);
}

/** The design's chamfer: 10px cuts on the top-left and bottom-right corners. */
const CHAMFER = 'polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px)';
const CHAMFER_SM = 'polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)';

const CSS = `
:root {
  /* Four amber L-ticks, one per corner, as a background layer list — usable on
     any ::before without extra DOM. */
  --nops-brackets:
    linear-gradient(var(--gold), var(--gold)) left top / 8px 2px no-repeat,
    linear-gradient(var(--gold), var(--gold)) left top / 2px 8px no-repeat,
    linear-gradient(var(--gold), var(--gold)) right top / 8px 2px no-repeat,
    linear-gradient(var(--gold), var(--gold)) right top / 2px 8px no-repeat,
    linear-gradient(var(--gold), var(--gold)) left bottom / 8px 2px no-repeat,
    linear-gradient(var(--gold), var(--gold)) left bottom / 2px 8px no-repeat,
    linear-gradient(var(--gold), var(--gold)) right bottom / 8px 2px no-repeat,
    linear-gradient(var(--gold), var(--gold)) right bottom / 2px 8px no-repeat;
}

/* ── Corner brackets on panels + dialogs ─────────────────────────────────── */
/* Hosts that aren't already positioned get relative so the ::before can sit
   on their border box (the banner is fixed and the menus absolute/fixed —
   both already contain it, and must keep their own positioning). */
html .winner-dialog,
html .handoff-dialog,
html .replay-dialog,
html .camp-card[data-camp-mode="desktop"],
html .tray-card,
html .tray-versus { position: relative; }
html .menu-popover::before,
html .menu-sheet::before,
html .winner-dialog::before,
html .handoff-dialog::before,
html .replay-dialog::before,
html .turn-banner::before,
html .camp-card[data-camp-mode="desktop"]::before,
html .tray-card::before,
html .tray-versus::before {
  content: '';
  position: absolute;
  inset: -1px;
  pointer-events: none;
  background: var(--nops-brackets);
}

/* ── Sentence-case labels (no tracked-out capitals) ──────────────────────── */
html .meta .label,
html .stat .k,
html .turn-indicator .phase,
html .turn-indicator .arrow,
html .tool,
html .map-picker .map-select,
html .ai-config,
html .ai-config select,
html .turn-meta .moves-k,
html .winner-eyebrow,
html .handoff-eyebrow,
html .cancel-chip,
html .menu-entry,
html .tray-tag,
html .tray-placeholder .tray-hint,
html .camp-eyebrow,
html .camp-obj-label {
  text-transform: none;
  letter-spacing: 0.01em;
}

/* ── Player panels ───────────────────────────────────────────────────────── */
html .player-panel {
  border: 1px solid var(--rule);
  background: var(--panel);
  opacity: 1;
}
html .player-panel.p1 { box-shadow: inset 0 -3px 0 var(--p1); border-left: 1px solid var(--rule); }
html .player-panel.p2 { box-shadow: inset 0 -3px 0 var(--p2); border-right: 1px solid var(--rule); }
html .player-panel.p1.active { background: var(--p1-deep); border-color: var(--p1); }
html .player-panel.p2.active { background: var(--p2-deep); border-color: var(--p2); }
html .player-panel.inactive { opacity: 0.78; }
html .player-panel.active::after { display: none; }
html .marker {
  border-radius: 0;
  font-family: var(--font-px);
  font-weight: 400;
  font-size: 16px;
  letter-spacing: 0;
}
html .marker::after { display: none; }
html .p1 .marker { background: #2a0f12; color: var(--p1-soft); border: 1px solid var(--p1-soft); box-shadow: none; }
html .p2 .marker { background: var(--p2-deep); color: var(--p2-soft); border: 1px solid var(--p2-soft); box-shadow: none; }
html .meta .label { font-size: 11px; font-weight: 600; color: var(--ink-dim); }
html .meta .name { font-size: 20px; letter-spacing: 0; color: #fff; }
html .p2 .meta .name { color: var(--p2-soft); }
html .stat .v { font-size: 17px; color: var(--gold-soft); }
html .stat .k { font-size: 11px; font-weight: 600; color: var(--ink-dim); }

/* ── Turn indicator (the "Day" plate) ────────────────────────────────────── */
html .turn-indicator {
  background: var(--panel);
  border: 1px solid var(--rule);
}
html .turn-indicator .phase { font-size: 12px; font-weight: 600; color: var(--ink-dim); }
html .turn-indicator .turn-n { font-size: 26px; letter-spacing: 0; color: var(--gold); }
html .turn-indicator .turn-n em { color: var(--gold); font-weight: 400; }
html .turn-indicator .arrow { font-size: 12px; font-weight: 600; color: var(--ink-soft); }
html .turn-indicator .arrow .dot { border-radius: 0; }

/* ── Toolshelf + controllers ─────────────────────────────────────────────── */
html .tool {
  background: var(--bg-2);
  border: 1px solid var(--rule);
  color: var(--ink-soft);
  font-size: 12px;
  font-weight: 600;
  padding: 7px 10px;
  gap: 6px;
}
html .divider { margin: 0 1px; }
html .tool:hover { border-color: var(--gold); color: var(--ink); background: var(--panel-2); }
html .tool .glyph { color: var(--gold); font-size: 12px; }
html .tool.off .glyph { color: var(--ink-faint); }
html .map-picker .map-select,
html .ai-config select {
  background: var(--bg);
  border: 1px solid var(--rule);
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
}
html .ai-config { background: var(--bg-2); color: var(--ink-dim); font-size: 12px; font-weight: 600; }
html .ai-config .ai-label { color: var(--gold); font-size: 12px; }

/* ── End Turn: navy plate, amber edge, ready ring ────────────────────────── */
html .end-turn-cluster,
html .end-turn-cluster[data-player="1"] {
  background: var(--panel-3);
  border: 1px solid var(--gold);
}
html .turn-meta { border-right: 1px solid var(--rule); }
html .turn-meta .moves { font-family: var(--font-px); font-size: 20px; color: var(--ink); }
html .turn-meta .moves em { color: var(--gold); }
html .turn-meta .moves-k { font-size: 11px; font-weight: 600; color: var(--ink-dim); }
html .end-turn,
html .end-turn-cluster[data-player="1"] .end-turn {
  background: transparent;
  color: var(--gold);
  font-family: var(--font-ui);
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0;
  gap: 10px;
  padding: 0 18px 0 14px;
}
html .end-turn::before { display: none; }
html .end-turn:hover { background: #1b2d4b; filter: none; }
html .end-turn:disabled,
html .end-turn.disabled {
  background: transparent;
  color: var(--ink-faint);
  opacity: 0.6;
}
html .end-turn .et-ring {
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  /* Amber arc = share of units still ready; steel = spent. */
  background:
    radial-gradient(circle, var(--panel-3) 0 8px, transparent 8.5px),
    conic-gradient(var(--gold) calc(var(--ready-frac, 1) * 360deg), var(--rule) 0);
}
html .end-turn:disabled .et-ring,
html .end-turn.disabled .et-ring {
  background:
    radial-gradient(circle, var(--panel-3) 0 8px, transparent 8.5px),
    conic-gradient(var(--rule) 0 360deg);
}
html .end-turn .kbd-ret {
  font-family: var(--font-ui);
  background: transparent;
  border: 1px solid var(--gold-dim);
  color: var(--gold-soft);
  border-radius: 0;
}

/* ── Cancel chip + menus ─────────────────────────────────────────────────── */
html .cancel-chip {
  background: var(--bg-2);
  border: 1px solid var(--rule-strong);
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
}
html .cancel-chip:hover { border-color: var(--gold); background: var(--panel-2); }
html .cancel-chip .kbd-esc { background: transparent; border: 1px solid var(--rule); border-radius: 0; }
html .menu { background: var(--panel); border: 1px solid var(--rule); }
html .menu-entry {
  background: var(--bg-2);
  border: 1px solid var(--rule);
  font-size: 13px;
  font-weight: 600;
}
html .menu-entry:hover:not(:disabled) { border-color: var(--gold); background: var(--panel-2); }
html .menu-action .menu-entry[data-menu-entry="Attack"]:not(:disabled) {
  background: var(--gold);
  border-color: var(--gold);
  color: #1a1206;
  clip-path: ${CHAMFER_SM};
}
html .build-label { font-family: var(--font-px); font-weight: 400; font-size: 13px; }
html .build-cost, html .menu-build-funds { font-family: var(--font-px); color: var(--gold-soft); }
html .build-stat { background: var(--panel-2); border-radius: 0; color: var(--ink-soft); font-weight: 600; }
html .build-reason { color: #ff8a80; font-weight: 600; }
html .menu-entry.build-entry:disabled .build-cost { color: #ff8a80; }

/* ── Dialogs ─────────────────────────────────────────────────────────────── */
html .winner-overlay { background: radial-gradient(ellipse at center, rgba(10,19,34,0.72), rgba(4,8,16,0.94)); }
html .winner-dialog,
html .handoff-dialog,
html .replay-dialog { background: var(--panel); border: 1px solid var(--rule); }
html .winner-eyebrow,
html .handoff-eyebrow { font-size: 12px; font-weight: 600; color: var(--ink-dim); }
html .winner-title,
html .handoff-title { letter-spacing: 0; }
html .tool.primary {
  background: var(--gold);
  border-color: var(--gold);
  color: #1a1206;
  clip-path: ${CHAMFER_SM};
}
html .tool.primary:hover { background: #ffc46a; color: #1a1206; }
html .handoff-begin {
  background: var(--gold);
  color: #1a1206;
  border: 0;
  border-radius: 0;
  clip-path: ${CHAMFER};
  font-family: var(--font-ui);
  font-weight: 700;
  letter-spacing: 0;
  text-transform: none;
}
html .handoff-marker { border-radius: 0; font-family: var(--font-px); }
html .handoff-marker::after { border-radius: 0; }

/* ── Turn banner + income toast ──────────────────────────────────────────── */
html .turn-banner { background: rgba(15, 27, 48, 0.96); border-radius: 0; }
html .turn-banner-who { font-family: var(--font-px); font-weight: 400; font-size: 14px; }
html .turn-banner-dot { border-radius: 0; }
html .turn-banner-sub { color: var(--gold-soft); font-weight: 600; }
html .income-toast {
  border-radius: 0;
  background: var(--bg);
  border: 1px solid rgba(255, 181, 71, 0.7);
  color: var(--gold-soft);
  font-family: var(--font-px);
  font-weight: 400;
}

/* ── Campaign surfaces ───────────────────────────────────────────────────── */
html .camp-card[data-camp-mode="desktop"] {
  background: var(--panel);
  border-radius: 0;
  border: 1px solid var(--rule);
  border-top: 3px solid var(--gold);
  box-shadow: 0 30px 80px -16px rgba(0, 0, 0, 0.85);
}
html .camp-btn { border-radius: 0; font-family: var(--font-ui); font-weight: 700; letter-spacing: 0.01em; text-transform: none; }
html .camp-btn-gold {
  background: var(--gold);
  border-color: var(--gold);
  color: #1a1206;
  clip-path: ${CHAMFER};
}
html .camp-row { border-radius: 0; }
html .camp-hint-chip,
html .camp-objective-pill { border-radius: 0; }

/* ══ Mobile shell ═════════════════════════════════════════════════════════ */

/* HUD strip: navy bar, team underline, team-tinted ribbon with a cut edge. */
html .mhud { background: var(--bg); box-shadow: none; }
html .mhud-ribbon,
html .mhud[data-player="1"] .mhud-ribbon {
  background: var(--p1-deep);
  border-right: 1px solid var(--p1);
  color: #fff;
  font-family: var(--font-px);
  font-weight: 400;
  font-size: 11px;
  letter-spacing: 0;
  text-transform: none;
  padding: 0 18px 0 12px;
  gap: 7px;
}
html .mhud-right { gap: 8px; padding: 0 8px 0 10px; }
html .mhud[data-player="1"] .mhud-ribbon { background: var(--p2-deep); border-right-color: var(--p2); }
html .mhud-pulse { border-radius: 0; background: var(--gold); }
html .mhud-day { font-family: var(--font-px); font-size: 13px; color: var(--gold); }
html .mhud-funds {
  font-family: var(--font-px);
  font-size: 11px;
  color: var(--gold-soft);
  padding: 3px 7px;
  border: 1px solid rgba(255, 181, 71, 0.7);
  background: var(--bg);
}
html .mhud-overview { border-radius: 0; background: var(--bg-2); border-color: var(--rule-strong); color: var(--gold); }

/* Tray: navy sheet with an amber top edge; square cards and chips. */
html .tray {
  background: var(--bg-2);
  border-top: 1px solid var(--gold);
  box-shadow: 0 -14px 28px rgba(0, 0, 0, 0.4);
}
html .tray-objective { font-size: 15px; line-height: 1.35; }
html .tray-hint { font-size: 13px; color: var(--ink-soft); }
html .tray-tag { font-size: 12px; font-weight: 600; color: var(--gold); }
html .tray-placeholder { border-radius: 0; }
html .tray-placeholder .tray-hint { font-size: 13px; font-weight: 600; color: var(--ink-dim); }
html .tray-card {
  border-radius: 0;
  background: var(--panel);
  border: 1px solid var(--rule);
  border-left: 3px solid var(--rule-strong);
  box-shadow: none;
}
html .tray-card-own { border-left-color: var(--p1); }
html .tray-card-enemy { border-left-color: var(--p2); }
html .tray-card-terrain { border-left-color: var(--ok); }
html .tray-name { font-family: var(--font-px); font-weight: 400; font-size: 15px; letter-spacing: 0; }
html .tray-chip {
  border-radius: 0;
  background: var(--panel-2);
  border: 1px solid var(--rule);
  color: var(--ink-soft);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
}
html .tray-sprite,
html .tray-sprite-sm { border-radius: 0; background: #1a2a44; border-color: var(--rule); }
html .tray-root { --tray-hp: var(--ok); --tray-green: var(--ok); }
html .tray-hpbar { border-radius: 0; background: #20324f; }
html .tray-versus { border-radius: 0; background: #1a1420; border: 1px solid #5a2a32; }
html .tray-dmg { color: var(--gold); text-shadow: none; }
html .tray-dmg small { color: var(--ink-dim); }

/* Tray buttons: secondary navy, primary chamfered amber, End Turn plate. */
html .tray-btn {
  border-radius: 0;
  font-family: var(--font-ui);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
html .tray-btn-dark,
html .tray-btn-ghost { background: var(--bg-2); border-color: var(--rule-strong); color: var(--ink); }
html .tray-btn-blue { background: var(--bg-2); border-color: var(--p2); color: var(--p2-soft); }
html .tray-btn-gold,
html .tray-btn-red {
  background: var(--gold);
  border-color: var(--gold);
  color: #1a1206;
  box-shadow: none;
  clip-path: ${CHAMFER};
}
html .tray-btn[data-action="end-turn"] {
  background: var(--panel-3);
  border: 1px solid var(--gold);
  color: var(--gold);
  clip-path: none;
}
html .tray-btn:disabled,
html .tray-btn.disabled {
  background: var(--bg-2);
  border-color: var(--rule);
  color: var(--ink-faint);
  clip-path: none;
}
html .tray-order { border-radius: 0; font-family: var(--font-ui); font-size: 13px; font-weight: 700; letter-spacing: 0.02em; background: var(--bg-2); border-color: var(--rule-strong); color: var(--ink); }
html .tray-order-attack,
html .tray-order-capture { background: var(--gold); border-color: var(--gold); color: #1a1206; clip-path: ${CHAMFER}; }

/* Build sheet rows. */
html .tray-brow { border-radius: 0; background: var(--panel); }
html .tray-brow.staged { border-color: var(--gold); box-shadow: inset 0 0 0 1px var(--gold); }
html .tray-bname { font-family: var(--font-px); font-weight: 400; font-size: 13px; }
html .tray-bprice, html .tray-build-funds { font-family: var(--font-px); color: var(--gold-soft); }
html .tray-bstat { border-radius: 0; background: var(--panel-2); color: var(--ink-soft); font-weight: 600; }
html .tray-breason { color: #ff8a80; font-weight: 600; }
html .tray-brow:disabled .tray-bprice { color: #ff8a80; }
html .tray-setup-row,
html .tray-select { border-radius: 0; }

/* Touch build sheet (desktop module, coarse pointer). */
html .menu-sheet { background: var(--bg-2); border-top: 1px solid var(--gold); }
`;
