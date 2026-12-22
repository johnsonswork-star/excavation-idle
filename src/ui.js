/**
 * UI stubs for UI Engineer issue #4.
 * Renders a placeholder HUD and jobsite so the scaffold is visible on a phone.
 *
 * @typedef {import('./state.js').GameState} GameState
 *
 * @typedef {Object} UiActions
 * @property {(startHour: number, endHour: number) => void} setSchedule
 * @property {(permitStatus: string) => void} choosePermit
 * @property {(awayPolicy: string) => void} setAwayPolicy
 * @property {(equipmentId: string, operatorId: string|null) => void} assignOperator
 * @property {(inboxItemId: string, choiceId: string) => void} resolveInboxItem
 * @property {(speedMultiplier: number) => void} setSpeed
 * @property {() => void} logSiteCheck
 * @property {() => void} [retryJob]
 * @property {(candidateId: string) => void} [hireOperator]
 */

import { TUNE } from './tune.js';
import { getCurrentPhase, getPadStage } from './state.js';

/** @type {HTMLElement|null} */
let rootEl = null;
/** @type {UiActions|null} */
let boundActions = null;
/** @type {object|null} */
let artManifest = null;

const PAD_STAGE_LABELS = [
  'Stage 0 Raw Lot',
  'Stage 1 Mobilized',
  'Stage 2 Excavated',
  'Stage 3 Base Hauled',
  'Stage 4 Compacted Pad',
];

/**
 * Mount the placeholder shell once and bind controls.
 *
 * @param {HTMLElement} root
 * @param {GameState} state
 * @param {UiActions} actions
 * @returns {void}
 */
export function mountUI(root, state, actions) {
  rootEl = root;
  boundActions = actions;
  root.innerHTML = '';
  root.appendChild(buildShell());
  bindControls();
  loadArtManifest();
  renderUI(state);
}

/**
 * Refresh HUD, jobsite, and debug readouts from the latest state.
 *
 * @param {GameState} state
 * @returns {void}
 */
export function renderUI(state) {
  if (!rootEl) return;

  const cashEl = rootEl.querySelector('[data-hud="cash"]');
  const clockEl = rootEl.querySelector('[data-hud="clock"]');
  const phaseEl = rootEl.querySelector('[data-hud="phase"]');
  const phaseBarEl = rootEl.querySelector('[data-hud="phase-bar"]');
  const permitEl = rootEl.querySelector('[data-hud="permit"]');
  const stageEl = rootEl.querySelector('[data-jobsite="stage"]');
  const logEl = rootEl.querySelector('[data-debug="log"]');
  const saveEl = rootEl.querySelector('[data-debug="saved"]');

  if (cashEl) cashEl.textContent = formatCash(state.cash);
  if (clockEl) clockEl.textContent = `Day ${state.day}  ${formatClock(state.inGameHour)}`;

  const phase = getCurrentPhase(state, TUNE);
  const needed = phase ? phase.machineHours : 0;
  const banked = state.phaseHoursBanked;
  if (phaseEl) {
    phaseEl.textContent = phase
      ? `${phase.name}: ${formatHours(banked)} / ${formatHours(needed)} hrs`
      : 'Job complete';
  }
  if (phaseBarEl) {
    const ratio = needed > 0 ? Math.max(0, Math.min(1, banked / needed)) : 1;
    phaseBarEl.style.width = `${Math.round(ratio * 100)}%`;
  }

  if (permitEl) {
    permitEl.textContent = permitLabel(state.permitStatus);
    permitEl.dataset.status = state.permitStatus;
  }

  const stage = getPadStage(state, TUNE);
  if (stageEl) stageEl.textContent = PAD_STAGE_LABELS[stage] || PAD_STAGE_LABELS[0];
  paintJobsite(stage);

  rootEl.querySelectorAll('[data-speed]').forEach((button) => {
    const value = Number(button.getAttribute('data-speed'));
    button.setAttribute('aria-pressed', value === state.speedMultiplier ? 'true' : 'false');
  });

  if (logEl) {
    const last = state.eventLog[state.eventLog.length - 1];
    logEl.textContent = last ? last.message : 'No shift notes yet.';
  }
  if (saveEl) {
    saveEl.textContent = Number.isFinite(state.lastTickAt)
      ? `Saved ${new Date(state.lastTickAt).toLocaleTimeString()}`
      : 'Not saved yet';
  }
}

/**
 * @returns {HTMLElement}
 */
function buildShell() {
  const app = document.createElement('div');
  app.className = 'app-shell';
  app.innerHTML = `
    <header class="hud" aria-label="Job HUD">
      <div class="hud-brand">
        <p class="hud-kicker">Job 01</p>
        <h1>Oak Creek House Pad</h1>
      </div>
      <dl class="hud-stats">
        <div>
          <dt>Cash</dt>
          <dd data-hud="cash">$0</dd>
        </div>
        <div>
          <dt>Clock</dt>
          <dd data-hud="clock">Day 1</dd>
        </div>
        <div class="hud-permit">
          <dt>Permit</dt>
          <dd><span class="permit-badge" data-hud="permit">Not chosen</span></dd>
        </div>
      </dl>
      <div class="phase-block">
        <p data-hud="phase">Phase</p>
        <div class="phase-track" aria-hidden="true">
          <div class="phase-fill" data-hud="phase-bar"></div>
        </div>
      </div>
      <div class="speed-row" role="group" aria-label="Test speed">
        <span class="speed-label">Speed</span>
        <div class="speed-buttons" data-speed-host></div>
      </div>
    </header>
    <main class="jobsite-panel" aria-label="Jobsite">
      <div class="jobsite-head">
        <h2>Jobsite</h2>
        <p data-jobsite="stage">Stage 0 Raw Lot</p>
      </div>
      <div class="jobsite-art" data-jobsite="art"></div>
      <p class="jobsite-note">Placeholder lot. Art loads from art/manifest.json when files are present.</p>
    </main>
    <section class="debug-panel" aria-label="Scaffold checks">
      <h2>Scaffold check</h2>
      <p>Log a site check, then reload. The note and save time should still be here.</p>
      <button type="button" class="btn" data-action="site-check">Log site check</button>
      <p class="debug-meta" data-debug="log">No shift notes yet.</p>
      <p class="debug-meta" data-debug="saved">Not saved yet</p>
    </section>
  `;

  const host = app.querySelector('[data-speed-host]');
  TUNE.TEST_SPEED_MULTIPLIERS.forEach((speed) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-speed';
    button.dataset.speed = String(speed);
    button.textContent = `${speed}x`;
    button.setAttribute('aria-pressed', 'false');
    host.appendChild(button);
  });

  return app;
}

function bindControls() {
  if (!rootEl || !boundActions) return;

  rootEl.querySelectorAll('[data-speed]').forEach((button) => {
    button.addEventListener('click', () => {
      const speed = Number(button.getAttribute('data-speed'));
      boundActions.setSpeed(speed);
    });
  });

  const siteCheck = rootEl.querySelector('[data-action="site-check"]');
  if (siteCheck) {
    siteCheck.addEventListener('click', () => {
      boundActions.logSiteCheck();
    });
  }
}

function loadArtManifest() {
  fetch('art/manifest.json')
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest) => {
      artManifest = manifest;
      if (rootEl) {
        const stage = Number(rootEl.querySelector('[data-jobsite="art"]')?.dataset.stage || 0);
        paintJobsite(stage);
      }
    })
    .catch(() => {
      artManifest = null;
    });
}

/**
 * @param {number} stage
 */
function paintJobsite(stage) {
  if (!rootEl) return;
  const host = rootEl.querySelector('[data-jobsite="art"]');
  if (!host) return;
  host.dataset.stage = String(stage);

  const key = `pad.stage${stage}`;
  const asset = artManifest && artManifest.assets ? artManifest.assets[key] : null;
  if (asset && asset.path) {
    host.innerHTML = '';
    const img = document.createElement('img');
    img.src = asset.path;
    img.alt = asset.label || PAD_STAGE_LABELS[stage] || 'Jobsite';
    host.appendChild(img);
    return;
  }

  host.innerHTML = placeholderLotSvg(stage);
}

/**
 * Simple illustrated lot. No emoji, no external art required.
 * @param {number} stage
 * @returns {string}
 */
function placeholderLotSvg(stage) {
  const fills = ['#6f8f4e', '#7d8a55', '#6b4a2e', '#c4b48a', '#d8c7a0'];
  const pad = fills[stage] || fills[0];
  return `
    <svg viewBox="0 0 320 200" role="img" aria-label="${PAD_STAGE_LABELS[stage] || 'Jobsite'}">
      <rect width="320" height="200" fill="#8fb56a"/>
      <rect x="18" y="18" width="284" height="164" rx="8" fill="#5f7f42"/>
      <rect x="48" y="46" width="224" height="112" rx="6" fill="${pad}"/>
      <rect x="36" y="150" width="70" height="18" rx="3" fill="#d97706"/>
      <rect x="46" y="138" width="28" height="16" rx="2" fill="#f59e0b"/>
      <circle cx="50" cy="170" r="7" fill="#1f2933"/>
      <circle cx="92" cy="170" r="7" fill="#1f2933"/>
      <rect x="230" y="58" width="10" height="28" fill="#f4f1e8"/>
      <rect x="250" y="58" width="10" height="28" fill="#f4f1e8"/>
    </svg>
  `;
}

/**
 * @param {number} cash
 * @returns {string}
 */
function formatCash(cash) {
  const value = Number.isFinite(cash) ? cash : 0;
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

/**
 * @param {number} hour
 * @returns {string}
 */
function formatClock(hour) {
  const safe = Number.isFinite(hour) ? hour : 0;
  const wrapped = ((safe % 24) + 24) % 24;
  const hours24 = Math.floor(wrapped);
  const minutes = Math.floor((wrapped - hours24) * 60);
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

/**
 * @param {number} hours
 * @returns {string}
 */
function formatHours(hours) {
  const value = Number.isFinite(hours) ? hours : 0;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * @param {string} status
 * @returns {string}
 */
function permitLabel(status) {
  if (status === 'permitted') return 'Permitted';
  if (status === 'unpermitted') return 'Unpermitted';
  return 'Not chosen';
}
