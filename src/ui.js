/**
 * Phone-first HUD, jobsite, job setup, schedule, Site Inbox, and end-of-job modals.
 * Reads gameplay numbers from TUNE with safe fallbacks so the UI works before
 * issues #3, #8, and #9 land, and keeps working after those merges.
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
 * @property {() => void} [logSiteCheck]
 * @property {() => void} [retryJob]
 * @property {(candidateId: string) => void} [hireOperator]
 * @property {(enabled: boolean) => void} [setSiteSafety]
 * @property {(tierId: string) => void} [setMachineTier]
 * @property {() => void} [startJob]
 * @property {() => void} [ensureCandidatePool]
 */

import { TUNE } from './tune.js';
import {
  AWAY_POLICY,
  JOB_STATUS,
  PERMIT_STATUS,
  getAssignedOperator,
  getCurrentPhase,
  getPadStage,
} from './state.js';

/** @type {HTMLElement|null} */
let rootEl = null;
/** @type {UiActions|null} */
let boundActions = null;
/** @type {object|null} */
let artManifest = null;
let lastInboxSig = '';
let lastLogSig = '';
let lastPoolSig = '';
let lastStagePainted = -1;

const PAD_STAGE_LABELS = [
  'Stage 0 Raw Lot',
  'Stage 1 Mobilized',
  'Stage 2 Excavated',
  'Stage 3 Base Hauled',
  'Stage 4 Compacted Pad',
];

const FALLBACK = {
  permitCost: 250,
  safetyCost: 75,
  bribeCost: 150,
  quietStart: 8,
  quietEnd: 18,
  shiftStart: 5,
  shiftEnd: 21,
  maxHours: 14,
  totalHours: 44,
  speeds: [1, 10, 60],
  machines: {
    loudDiesel: { id: 'loudDiesel', name: 'Loud Cheap Diesel', hourly: 8, upfront: 0, noise: 'High noise' },
    standardDiesel: { id: 'standardDiesel', name: 'Standard Diesel', hourly: 11, upfront: 0, noise: 'Moderate noise' },
    electric: { id: 'electric', name: 'Silent Electric', hourly: 5, upfront: 350, noise: 'Near-zero complaint odds' },
  },
  operators: {
    beginner: { tier: 'beginner', label: 'Beginner', wage: 16, hireCost: 100, speed: 0.85, risk: 'High mistake and strike risk' },
    intermediate: { tier: 'intermediate', label: 'Intermediate', wage: 20, hireCost: 200, speed: 1.0, risk: 'Balanced risk' },
    experienced: { tier: 'experienced', label: 'Experienced', wage: 25, hireCost: 400, speed: 1.15, risk: 'Low risk' },
  },
};

/**
 * Mount the shell once and bind controls.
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
 * Refresh every player-facing surface from the latest state.
 *
 * @param {GameState} state
 * @returns {void}
 */
export function renderUI(state) {
  if (!rootEl || !state) return;

  const setupOpen = isSetupOpen(state);
  const play = rootEl.querySelector('[data-view="play"]');
  const setup = rootEl.querySelector('[data-view="setup"]');
  if (play) play.hidden = setupOpen;
  if (setup) setup.hidden = !setupOpen;

  renderHud(state);
  renderSetup(state);
  renderJobsite(state);
  renderCrew(state);
  renderSchedule(state);
  renderInbox(state);
  renderModals(state);
}

function isSetupOpen(state) {
  if (state.jobStatus === JOB_STATUS.WON || state.jobStatus === JOB_STATUS.FAILED) return false;
  return state.jobSetupComplete !== true;
}

function renderHud(state) {
  setText('[data-hud="cash"]', formatCash(state.cash));
  setText('[data-hud="clock"]', `Day ${state.day || 1}  ${formatClock(state.inGameHour)}`);

  const phase = safePhase(state);
  const needed = phase ? phase.machineHours : 0;
  const banked = Number.isFinite(state.phaseHoursBanked) ? state.phaseHoursBanked : 0;
  const totalNeeded = firstNumber(TUNE.TOTAL_MACHINE_HOURS, FALLBACK.totalHours);
  const totalBanked = totalHoursBanked(state);
  if (phase) {
    setText(
      '[data-hud="phase"]',
      `${phase.name}: ${formatHours(banked)} / ${formatHours(needed)} hrs`,
    );
  } else {
    setText('[data-hud="phase"]', 'Job complete');
  }
  setText(
    '[data-hud="phase-total"]',
    `${formatHours(totalBanked)} / ${formatHours(totalNeeded)} machine-hrs`,
  );
  const phaseBar = rootEl.querySelector('[data-hud="phase-bar"]');
  if (phaseBar) {
    const ratio = needed > 0 ? clamp(banked / needed, 0, 1) : 1;
    phaseBar.style.width = `${Math.round(ratio * 100)}%`;
  }
  const totalBar = rootEl.querySelector('[data-hud="total-bar"]');
  if (totalBar) {
    const ratio = totalNeeded > 0 ? clamp(totalBanked / totalNeeded, 0, 1) : 0;
    totalBar.style.width = `${Math.round(ratio * 100)}%`;
  }

  const permitEl = rootEl.querySelector('[data-hud="permit"]');
  if (permitEl) {
    permitEl.textContent = permitLabel(state.permitStatus);
    permitEl.dataset.status = state.permitStatus || PERMIT_STATUS.UNDECIDED;
  }

  rootEl.querySelectorAll('[data-speed]').forEach((button) => {
    const value = Number(button.getAttribute('data-speed'));
    button.setAttribute('aria-pressed', value === state.speedMultiplier ? 'true' : 'false');
  });

  const awayBtn = rootEl.querySelector('[data-action="away-policy"]');
  if (awayBtn) {
    const hold = state.awayPolicy === AWAY_POLICY.HOLD_FOR_ME;
    awayBtn.textContent = hold ? 'Hold for Me' : 'Play It Safe';
    awayBtn.setAttribute('aria-pressed', hold ? 'true' : 'false');
    awayBtn.dataset.policy = hold ? AWAY_POLICY.HOLD_FOR_ME : AWAY_POLICY.PLAY_IT_SAFE;
  }
}

function renderSetup(state) {
  if (!isSetupOpen(state)) return;
  if (boundActions && boundActions.ensureCandidatePool) {
    const pool = state.candidatePool || [];
    if (pool.length === 0) boundActions.ensureCandidatePool();
  }

  rootEl.querySelectorAll('[data-permit]').forEach((button) => {
    const value = button.getAttribute('data-permit');
    button.setAttribute('aria-pressed', state.permitStatus === value ? 'true' : 'false');
  });

  const safety = rootEl.querySelector('[data-action="site-safety"]');
  if (safety) {
    const safetyOn = Boolean(state.safetyPrep);
    safety.setAttribute('aria-pressed', safetyOn ? 'true' : 'false');
    safety.textContent = safetyOn
      ? `Site Safety Setup on (${formatCash(safetyCost())})`
      : `Site Safety Setup (${formatCash(safetyCost())} cones and signage)`;
  }

  const tier = machineTierId(state);
  rootEl.querySelectorAll('[data-machine]').forEach((button) => {
    button.setAttribute('aria-pressed', button.getAttribute('data-machine') === tier ? 'true' : 'false');
  });

  setText('[data-setup="permit-cost"]', formatCash(permitCost()));
  setText('[data-setup="safety-cost"]', formatCash(safetyCost()));

  const machines = machineCatalog();
  Object.keys(machines).forEach((id) => {
    const info = machines[id];
    setText(`[data-machine-meta="${id}"]`, machineMeta(info));
  });

  renderCandidatePool(state, '[data-setup="pool"]');

  const startBtn = rootEl.querySelector('[data-action="start-job"]');
  if (startBtn) {
    const ready = canStartJob(state);
    startBtn.disabled = !ready;
    startBtn.textContent = ready ? 'Start Job 01' : startBlockReason(state);
  }

  const upfront = setupUpfront(state);
  setText('[data-setup="upfront"]', `Upfront due at start: ${formatCash(upfront)}`);
}

function renderCandidatePool(state, selector) {
  const host = rootEl.querySelector(selector);
  if (!host) return;
  const pool = candidateList(state);
  const hiredId = state.pendingHireId || state.activeOperatorId;
  const sig = JSON.stringify({
    pool: pool.map((c) => [c.id, c.wage, c.hireCost, c.tier]),
    hiredId,
    cash: state.cash,
    view: selector,
  });
  if (selector === '[data-setup="pool"]' && sig === lastPoolSig && host.childElementCount > 0) {
    host.querySelectorAll('[data-hire]').forEach((button) => {
      button.setAttribute('aria-pressed', button.getAttribute('data-hire') === hiredId ? 'true' : 'false');
    });
    return;
  }
  if (selector === '[data-setup="pool"]') lastPoolSig = sig;

  host.innerHTML = '';
  pool.forEach((candidate) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'choice-card';
    card.dataset.hire = candidate.id;
    card.setAttribute('aria-pressed', hiredId === candidate.id ? 'true' : 'false');
    const tier = operatorTierInfo(candidate.tier);
    card.innerHTML = `
      <span class="choice-title">${escapeHtml(candidate.name)}</span>
      <span class="choice-meta">${escapeHtml(tier.label)} operator</span>
      <span class="choice-meta">${formatCash(candidate.wage)}/hr, hire ${formatCash(candidate.hireCost)}</span>
      <span class="choice-meta">${formatSpeed(candidate.speedMultiplier)} speed, ${escapeHtml(tier.risk)}</span>
    `;
    host.appendChild(card);
  });
}

function renderJobsite(state) {
  const stage = safePadStage(state);
  setText('[data-jobsite="stage"]', PAD_STAGE_LABELS[stage] || PAD_STAGE_LABELS[0]);
  paintJobsite(stage, state);
}

function renderCrew(state) {
  const machine = (state.equipment && state.equipment[0]) || null;
  const assigned = machine ? safeAssigned(state, machine.id) : null;
  const idle = !assigned;
  const crew = rootEl.querySelector('[data-crew="card"]');
  if (crew) crew.dataset.idle = idle ? 'true' : 'false';

  paintCrewArt();
  setText('[data-crew="machine"]', (machine && machine.name) || TUNE.STARTING_MACHINE_NAME || 'Skid Steer');
  const tier = machineCatalog()[machineTierId(state)];
  setText('[data-crew="machine-tier"]', tier ? `${tier.name}, ${formatCash(tier.hourly)}/hr` : 'Standard Diesel');

  if (assigned) {
    setText('[data-crew="operator"]', assigned.name || 'Operator');
    const skill = skillLabel(assigned, machine);
    const wage = Number.isFinite(assigned.wage) ? assigned.wage : firstNumber(TUNE.OPERATOR_WAGE, 20);
    setText('[data-crew="wage"]', `${formatCash(wage)}/hr`);
    setText('[data-crew="skill"]', skill);
    setText('[data-crew="tier"]', operatorTierInfo(assigned.tier).label);
    setText('[data-crew="status"]', 'Operator assigned. Machine can bank hours.');
  } else {
    setText('[data-crew="operator"]', 'No operator assigned');
    setText('[data-crew="wage"]', 'Wage paused');
    setText('[data-crew="skill"]', 'Skill n/a');
    setText('[data-crew="tier"]', 'Unassigned');
    setText('[data-crew="status"]', 'Machine idle: no operator assigned, so it banks 0 hours.');
  }

  const assignBtn = rootEl.querySelector('[data-action="assign"]');
  const unassignBtn = rootEl.querySelector('[data-action="unassign"]');
  const hireHost = rootEl.querySelector('[data-crew="rehire"]');
  const quit = Boolean(assigned && assigned.quitFlag) || operatorsAvailable(state).length === 0;
  if (assignBtn) assignBtn.hidden = !idle || quit;
  if (unassignBtn) unassignBtn.hidden = idle;
  if (hireHost) {
    const needsHire = operatorsAvailable(state).length === 0;
    hireHost.hidden = !needsHire;
    if (needsHire) renderCandidatePool(state, '[data-crew="pool"]');
  }
}

function renderSchedule(state) {
  const startSel = rootEl.querySelector('[data-schedule="start"]');
  const endSel = rootEl.querySelector('[data-schedule="end"]');
  const startHour = state.schedule ? state.schedule.startHour : firstNumber(TUNE.BASELINE_SCHEDULE_START, 8);
  const endHour = state.schedule ? state.schedule.endHour : firstNumber(TUNE.BASELINE_SCHEDULE_END, 17);
  if (startSel && document.activeElement !== startSel) startSel.value = String(startHour);
  if (endSel && document.activeElement !== endSel) endSel.value = String(endHour);

  const hours = Math.max(0, endHour - startHour);
  setText('[data-schedule="hours"]', `${hours} scheduled ${hours === 1 ? 'hr' : 'hrs'}`);

  const quietStart = quietHoursStart();
  const quietEnd = quietHoursEnd();
  setText(
    '[data-schedule="quiet-hint"]',
    `City quiet hours: permitted daytime ${formatHourLabel(quietStart)} to ${formatHourLabel(quietEnd)}.`,
  );

  const offQuiet = offQuietHours(startHour, endHour, quietStart, quietEnd);
  const warn = rootEl.querySelector('[data-schedule="warning"]');
  if (warn) {
    warn.hidden = offQuiet === 0;
    warn.textContent = offQuiet === 1
      ? 'Warning: 1 hr falls outside quiet hours. Neighbor complaint risk is higher.'
      : offQuiet
        ? `Warning: ${offQuiet} hrs fall outside quiet hours. Neighbor complaint risk is higher.`
        : '';
  }

  const burn = dailyBurn(state, hours);
  setText('[data-schedule="burn"]', `Live daily burn: ${formatCash(burn)}`);
  setText('[data-schedule="risk"]', complaintCue(state, startHour, endHour, offQuiet));

  const strip = rootEl.querySelector('[data-schedule="strip"]');
  if (strip) {
    const minH = shiftStart();
    const maxH = shiftEnd();
    if (strip.childElementCount !== maxH - minH) {
      strip.innerHTML = '';
      for (let hour = minH; hour < maxH; hour += 1) {
        const cell = document.createElement('span');
        cell.className = 'hour-cell';
        cell.dataset.hour = String(hour);
        cell.textContent = formatHourShort(hour);
        strip.appendChild(cell);
      }
    }
    strip.querySelectorAll('.hour-cell').forEach((cell) => {
      const hour = Number(cell.dataset.hour);
      const scheduled = hour >= startHour && hour < endHour;
      const quiet = hour >= quietStart && hour < quietEnd;
      cell.classList.toggle('is-scheduled', scheduled);
      cell.classList.toggle('is-quiet', quiet);
      cell.classList.toggle('is-loud', scheduled && !quiet);
      cell.title = quiet ? 'Inside quiet hours' : 'Outside quiet hours';
    });
  }
}

function renderInbox(state) {
  const inboxHost = rootEl.querySelector('[data-inbox="list"]');
  const logHost = rootEl.querySelector('[data-inbox="log"]');
  const items = Array.isArray(state.siteInbox) ? state.siteInbox : [];
  const inboxSig = JSON.stringify(items.map((item) => [item.id, item.type, item.title, item.choices]));
  if (inboxHost && inboxSig !== lastInboxSig) {
    lastInboxSig = inboxSig;
    inboxHost.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty-note';
      empty.textContent = 'No decisions waiting. The Site Inbox is clear.';
      inboxHost.appendChild(empty);
    } else {
      items.forEach((item) => inboxHost.appendChild(buildInboxCard(item)));
    }
  }

  const log = Array.isArray(state.eventLog) ? state.eventLog.slice().reverse() : [];
  const logSig = JSON.stringify(log.map((entry) => [entry.id, entry.message]));
  if (logHost && logSig !== lastLogSig) {
    lastLogSig = logSig;
    logHost.innerHTML = '';
    if (log.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty-note';
      empty.textContent = 'No shift notes yet.';
      logHost.appendChild(empty);
    } else {
      log.forEach((entry) => {
        const row = document.createElement('article');
        row.className = 'log-row';
        row.innerHTML = `<p class="log-day">Day ${entry.day || 1}</p><p>${escapeHtml(entry.message || '')}</p>`;
        logHost.appendChild(row);
      });
    }
  }
}

function buildInboxCard(item) {
  const card = document.createElement('article');
  card.className = 'inbox-card';
  card.dataset.inboxId = item.id;
  const choices = normalizedChoices(item);
  const buttons = choices
    .map(
      (choice) =>
        `<button type="button" class="btn" data-inbox-choice="${escapeHtml(choice.id)}" data-inbox-id="${escapeHtml(item.id)}">${escapeHtml(choice.label)}</button>`,
    )
    .join('');
  card.innerHTML = `
    <h3>${escapeHtml(item.title || inboxTitle(item.type))}</h3>
    <p>${escapeHtml(item.body || inboxBody(item.type))}</p>
    <div class="inbox-actions">${buttons}</div>
  `;
  return card;
}

function normalizedChoices(item) {
  if (Array.isArray(item.choices) && item.choices.length > 0) return item.choices;
  if (item.type === 'neighbor') {
    return [
      { id: 'shutDown', label: 'Shut Down for the Day' },
      { id: 'bribe', label: `Try to Bribe (${formatCash(bribeCost())})` },
    ];
  }
  if (item.type === 'raise') {
    return [
      { id: 'accept', label: 'Accept Raise' },
      { id: 'decline', label: 'Decline Raise' },
    ];
  }
  if (item.type === 'stopWork' || item.type === 'inspector') {
    return [
      { id: 'pay', label: 'Pay Fine and Permit' },
      { id: 'hold', label: 'Hold Work' },
    ];
  }
  return [{ id: 'ack', label: 'Acknowledge' }];
}

function renderModals(state) {
  const win = rootEl.querySelector('[data-modal="win"]');
  const fail = rootEl.querySelector('[data-modal="autopsy"]');
  const won = state.jobStatus === JOB_STATUS.WON;
  const failed = state.jobStatus === JOB_STATUS.FAILED;
  if (win) win.hidden = !won;
  if (fail) fail.hidden = !failed;

  if (won) {
    const summary = winSummary(state);
    setText('[data-win="payout"]', formatCash(summary.payout));
    setText('[data-win="bonus"]', formatCash(summary.bonus));
    setText('[data-win="costs"]', formatCash(summary.costs));
    setText('[data-win="profit"]', formatCash(summary.profit));
  }

  if (failed) {
    const autopsy = autopsySummary(state);
    setText('[data-autopsy="reason"]', autopsy.reason);
    setText('[data-autopsy="total"]', formatCash(autopsy.totalCosts));
    const list = rootEl.querySelector('[data-autopsy="hits"]');
    if (list) {
      list.innerHTML = '';
      autopsy.topHits.forEach((hit) => {
        const li = document.createElement('li');
        li.textContent = `${hit.label}: ${formatCash(hit.amount)}`;
        list.appendChild(li);
      });
    }
  }
}

function buildShell() {
  const app = document.createElement('div');
  app.className = 'app-shell';
  app.innerHTML = `
    <header class="hud" aria-label="Job HUD">
      <div class="hud-top">
        <div class="hud-brand">
          <p class="hud-kicker">Job 01</p>
          <h1>Oak Creek House Pad</h1>
        </div>
        <div class="speed-row" role="group" aria-label="Test speed">
          <span class="speed-label">Speed</span>
          <div class="speed-buttons" data-speed-host></div>
        </div>
      </div>
      <dl class="hud-stats">
        <div>
          <dt>${iconCash()} Cash</dt>
          <dd data-hud="cash">$0</dd>
        </div>
        <div>
          <dt>${iconClock()} Day and clock</dt>
          <dd data-hud="clock">Day 1</dd>
        </div>
        <div class="hud-permit">
          <dt>Permit</dt>
          <dd><span class="permit-badge" data-hud="permit">Pending</span></dd>
        </div>
      </dl>
      <div class="phase-block">
        <p data-hud="phase">Phase</p>
        <div class="phase-track" aria-hidden="true">
          <div class="phase-fill" data-hud="phase-bar"></div>
        </div>
        <p class="phase-total" data-hud="phase-total">0 / 44 machine-hrs</p>
        <div class="phase-track phase-track-total" aria-hidden="true">
          <div class="phase-fill" data-hud="total-bar"></div>
        </div>
      </div>
      <button type="button" class="btn btn-away" data-action="away-policy" aria-pressed="false">Play It Safe</button>
    </header>

    <section class="panel setup-panel" data-view="setup" aria-label="The Office">
      <h2>The Office</h2>
      <p class="panel-note">Home base for Job 01. Configure the job here before Day 1 starts.</p>

      <h3>Permit choice</h3>
      <div class="choice-grid">
        <button type="button" class="choice-card" data-permit="permitted" aria-pressed="false">
          <span class="choice-title">Pull Permit</span>
          <span class="choice-meta"><span data-setup="permit-cost">$250</span>, lower inspector risk</span>
        </button>
        <button type="button" class="choice-card" data-permit="unpermitted" aria-pressed="false">
          <span class="choice-title">Skip Permit</span>
          <span class="choice-meta">$0, higher risk</span>
        </button>
      </div>
      <button type="button" class="btn btn-block" data-action="site-safety" aria-pressed="false">
        Site Safety Setup (<span data-setup="safety-cost">$75</span> cones and signage)
      </button>

      <h3>Machine tier</h3>
      <div class="choice-grid choice-grid-3">
        <button type="button" class="choice-card" data-machine="loudDiesel" aria-pressed="false">
          <span class="choice-title">Loud Cheap Diesel</span>
          <span class="choice-meta" data-machine-meta="loudDiesel">$8/hr, high noise</span>
        </button>
        <button type="button" class="choice-card" data-machine="standardDiesel" aria-pressed="true">
          <span class="choice-title">Standard Diesel</span>
          <span class="choice-meta" data-machine-meta="standardDiesel">$11/hr, default</span>
        </button>
        <button type="button" class="choice-card" data-machine="electric" aria-pressed="false">
          <span class="choice-title">Silent Electric</span>
          <span class="choice-meta" data-machine-meta="electric">$5/hr + $350 upfront</span>
        </button>
      </div>

      <h3>Operator hiring pool</h3>
      <div class="choice-grid" data-setup="pool"></div>
      <p class="panel-note" data-setup="upfront">Upfront due at start: $0</p>
      <button type="button" class="btn btn-block btn-primary" data-action="start-job">Start Job 01</button>
      <article class="upgrade-card" data-office="upgrades">
        <h3>Upgrades (Coming Soon)</h3>
        <p class="panel-note">Office upgrades will be available here after Job 01.</p>
      </article>
    </section>

    <div data-view="play">
      <main class="panel jobsite-panel" aria-label="Jobsite">
        <div class="jobsite-head">
          <h2>Jobsite</h2>
          <p data-jobsite="stage">Stage 0 Raw Lot</p>
        </div>
        <div class="jobsite-art" data-jobsite="art"></div>
      </main>

      <section class="panel crew-card" data-crew="card" data-idle="false" aria-label="Equipment and operator">
        <h2>Equipment and operator</h2>
        <div class="crew-art">
          <div class="crew-art-slot" data-crew="machine-art"></div>
          <div class="crew-art-slot" data-crew="operator-art"></div>
        </div>
        <dl class="crew-stats">
          <div><dt>Machine</dt><dd data-crew="machine">Skid Steer</dd></div>
          <div><dt>Tier</dt><dd data-crew="machine-tier">Standard Diesel</dd></div>
          <div><dt>Operator</dt><dd data-crew="operator">None</dd></div>
          <div><dt>Skill tier</dt><dd data-crew="tier">Unassigned</dd></div>
          <div><dt>Wage</dt><dd data-crew="wage">Wage paused</dd></div>
          <div><dt>Skill</dt><dd data-crew="skill">Skill n/a</dd></div>
        </dl>
        <p class="crew-status" data-crew="status">Machine idle: no operator assigned, so it banks 0 hours.</p>
        <div class="crew-actions">
          <button type="button" class="btn" data-action="assign">Assign</button>
          <button type="button" class="btn btn-secondary" data-action="unassign">Unassign</button>
        </div>
        <div data-crew="rehire" hidden>
          <h3>Hire Replacement</h3>
          <div class="choice-grid" data-crew="pool"></div>
        </div>
      </section>

      <section class="panel schedule-panel" aria-label="Daily schedule">
        <h2>Daily schedule</h2>
        <div class="schedule-pickers">
          <label>Start
            <select data-schedule="start"></select>
          </label>
          <label>End
            <select data-schedule="end"></select>
          </label>
        </div>
        <p data-schedule="hours">9 scheduled hrs</p>
        <p class="panel-note" data-schedule="quiet-hint">City quiet hours</p>
        <div class="hour-strip" data-schedule="strip" aria-hidden="true"></div>
        <p class="legend"><span class="swatch quiet"></span> Inside quiet hours <span class="swatch loud"></span> Outside quiet hours</p>
        <p class="warn-banner" data-schedule="warning" hidden></p>
        <p data-schedule="burn">Live daily burn: $0</p>
        <p data-schedule="risk">Complaint risk: low</p>
      </section>

      <section class="panel inbox-panel" aria-label="Site Inbox">
        <h2>${iconInbox()} Site Inbox</h2>
        <div data-inbox="list"></div>
        <h3>Shift Summary</h3>
        <div data-inbox="log"></div>
      </section>
    </div>

    <div class="modal" data-modal="win" hidden>
      <div class="modal-card" role="dialog" aria-labelledby="win-title" aria-modal="true">
        <h2 id="win-title">Job complete</h2>
        <dl class="summary-list">
          <div><dt>Payout</dt><dd data-win="payout">$0</dd></div>
          <div><dt>On-time bonus</dt><dd data-win="bonus">$0</dd></div>
          <div><dt>Total costs</dt><dd data-win="costs">$0</dd></div>
          <div><dt>Net profit</dt><dd data-win="profit">$0</dd></div>
        </dl>
        <button type="button" class="btn btn-block btn-primary" data-action="retry">Return to Office</button>
      </div>
    </div>

    <div class="modal" data-modal="autopsy" hidden>
      <div class="modal-card" role="dialog" aria-labelledby="autopsy-title" aria-modal="true">
        <h2 id="autopsy-title">Out of Business</h2>
        <p class="panel-note">Job Autopsy</p>
        <p data-autopsy="reason">The job could not continue.</p>
        <ul class="hit-list" data-autopsy="hits"></ul>
        <dl class="summary-list">
          <div><dt>Total costs</dt><dd data-autopsy="total">$0</dd></div>
        </dl>
        <button type="button" class="btn btn-block btn-primary" data-action="retry">Retry Job 01</button>
      </div>
    </div>
  `;

  const host = app.querySelector('[data-speed-host]');
  speedOptions().forEach((speed) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-speed';
    button.dataset.speed = String(speed);
    button.textContent = `${speed}x`;
    button.setAttribute('aria-pressed', 'false');
    host.appendChild(button);
  });

  fillHourSelect(app.querySelector('[data-schedule="start"]'), true);
  fillHourSelect(app.querySelector('[data-schedule="end"]'), false);
  return app;
}

function fillHourSelect(select, isStart) {
  if (!select) return;
  const minH = shiftStart();
  const maxH = shiftEnd();
  select.innerHTML = '';
  for (let hour = minH; hour <= maxH; hour += 1) {
    if (isStart && hour === maxH) continue;
    if (!isStart && hour === minH) continue;
    const option = document.createElement('option');
    option.value = String(hour);
    option.textContent = formatHourLabel(hour);
    select.appendChild(option);
  }
}

function bindControls() {
  if (!rootEl || !boundActions) return;

  rootEl.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target || !rootEl.contains(target)) return;

    if (target.dataset.speed) {
      boundActions.setSpeed(Number(target.dataset.speed));
      return;
    }
    if (target.dataset.action === 'away-policy') {
      const next = target.dataset.policy === AWAY_POLICY.HOLD_FOR_ME
        ? AWAY_POLICY.PLAY_IT_SAFE
        : AWAY_POLICY.HOLD_FOR_ME;
      boundActions.setAwayPolicy(next);
      return;
    }
    if (target.dataset.permit) {
      boundActions.choosePermit(target.dataset.permit);
      return;
    }
    if (target.dataset.action === 'site-safety') {
      const pressed = target.getAttribute('aria-pressed') === 'true';
      if (boundActions.setSiteSafety) boundActions.setSiteSafety(!pressed);
      return;
    }
    if (target.dataset.machine) {
      if (boundActions.setMachineTier) boundActions.setMachineTier(target.dataset.machine);
      return;
    }
    if (target.dataset.hire) {
      if (boundActions.hireOperator) boundActions.hireOperator(target.dataset.hire);
      return;
    }
    if (target.dataset.action === 'start-job') {
      if (boundActions.startJob) boundActions.startJob();
      return;
    }
    if (target.dataset.action === 'assign') {
      const state = currentState();
      const machine = state && state.equipment && state.equipment[0];
      const preferred = state && state.activeOperatorId
        ? operatorsAvailable(state).find((op) => op.id === state.activeOperatorId)
        : null;
      const hired = operatorsAvailable(state).find((op) => String(op.id).startsWith('cand-'));
      const op = preferred || hired || operatorsAvailable(state)[0];
      if (machine && op) boundActions.assignOperator(machine.id, op.id);
      return;
    }
    if (target.dataset.action === 'unassign') {
      const state = currentState();
      const machine = state && state.equipment && state.equipment[0];
      if (machine) boundActions.assignOperator(machine.id, null);
      return;
    }
    if (target.dataset.inboxChoice) {
      boundActions.resolveInboxItem(target.dataset.inboxId, target.dataset.inboxChoice);
      return;
    }
    if (target.dataset.action === 'retry') {
      if (boundActions.retryJob) boundActions.retryJob();
    }
  });

  const startSel = rootEl.querySelector('[data-schedule="start"]');
  const endSel = rootEl.querySelector('[data-schedule="end"]');
  const onSchedule = () => {
    let start = Number(startSel.value);
    let end = Number(endSel.value);
    const maxHours = firstNumber(TUNE.MAX_SCHEDULED_HOURS_PER_DAY, FALLBACK.maxHours);
    if (end <= start) end = Math.min(shiftEnd(), start + 1);
    if (end - start > maxHours) end = start + maxHours;
    boundActions.setSchedule(start, end);
  };
  if (startSel) startSel.addEventListener('change', onSchedule);
  if (endSel) endSel.addEventListener('change', onSchedule);
}

function currentState() {
  return window.__ei && typeof window.__ei.getState === 'function' ? window.__ei.getState() : null;
}

function loadArtManifest() {
  fetch('art/manifest.json')
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest) => {
      artManifest = manifest;
      lastStagePainted = -1;
      if (rootEl) {
        const stage = Number(rootEl.querySelector('[data-jobsite="art"]')?.dataset.stage || 0);
        paintJobsite(stage, currentState());
        paintCrewArt();
      }
    })
    .catch(() => {
      artManifest = null;
    });
}

function paintJobsite(stage, state) {
  if (!rootEl) return;
  const host = rootEl.querySelector('[data-jobsite="art"]');
  if (!host) return;
  const assigned = state && state.equipment && state.equipment[0]
    ? Boolean(state.equipment[0].assignedOperatorId)
    : false;
  const paintKey = `${stage}:${assigned}:${artManifest ? 'art' : 'svg'}`;
  if (host.dataset.paintKey === paintKey && lastStagePainted === stage) return;
  host.dataset.stage = String(stage);
  host.dataset.paintKey = paintKey;
  lastStagePainted = stage;

  const key = `pad.stage${stage}`;
  const asset = artAsset(key);
  host.innerHTML = '';
  if (asset && asset.path) {
    const img = document.createElement('img');
    img.src = asset.path;
    img.alt = asset.label || PAD_STAGE_LABELS[stage] || 'Jobsite';
    img.addEventListener('error', () => {
      host.innerHTML = placeholderLotSvg(stage, assigned);
    });
    host.appendChild(img);
  } else {
    host.innerHTML = placeholderLotSvg(stage, assigned);
  }

  if (!(asset && asset.path)) {
    const overlay = document.createElement('div');
    overlay.className = 'jobsite-overlay';
    overlay.innerHTML = skidSteerSvg() + (assigned ? operatorSvg() : '');
    host.appendChild(overlay);
  }
}

function paintCrewArt() {
  if (!rootEl) return;
  const machineHost = rootEl.querySelector('[data-crew="machine-art"]');
  const operatorHost = rootEl.querySelector('[data-crew="operator-art"]');
  const machineAsset = artAsset('machine.skidSteer');
  const operatorAsset = artAsset('crew.operator');
  const machineKey = machineAsset && machineAsset.path ? machineAsset.path : 'svg';
  const operatorKey = operatorAsset && operatorAsset.path ? operatorAsset.path : 'svg';
  if (machineHost && machineHost.dataset.ready !== machineKey) {
    if (machineAsset && machineAsset.path) {
      machineHost.innerHTML = `<img src="${escapeHtml(machineAsset.path)}" alt="${escapeHtml(machineAsset.label || 'Skid Steer')}" />`;
    } else {
      machineHost.innerHTML = skidSteerSvg();
    }
    machineHost.dataset.ready = machineKey;
  }
  if (operatorHost && operatorHost.dataset.ready !== operatorKey) {
    if (operatorAsset && operatorAsset.path) {
      operatorHost.innerHTML = `<img src="${escapeHtml(operatorAsset.path)}" alt="${escapeHtml(operatorAsset.label || 'Operator')}" />`;
    } else {
      operatorHost.innerHTML = operatorSvg();
    }
    operatorHost.dataset.ready = operatorKey;
  }
}

function artAsset(key) {
  if (!artManifest || !artManifest.assets) return null;
  const direct = artManifest.assets[key];
  if (direct) return direct;
  const aliases = {
    'ui.permit.permitted': 'ui.permitPermitted',
    'ui.inbox': 'ui.siteInbox',
  };
  return artManifest.assets[aliases[key]] || null;
}

function placeholderLotSvg(stage, assigned) {
  const skies = ['#9ec4e6', '#9ec4e6', '#93b7d6', '#93b7d6', '#a9cbe8'];
  const grounds = ['#6f8f4e', '#7a8650', '#6b4a2e', '#c4b48a', '#d8c7a0'];
  const pads = ['#5f7f42', '#8a7a4a', '#4a3424', '#d2c19a', '#ead9b0'];
  const extras = [
    `<ellipse cx="70" cy="78" rx="18" ry="10" fill="#3f6b32"/><ellipse cx="250" cy="70" rx="22" ry="12" fill="#3f6b32"/><rect x="40" y="150" width="8" height="22" fill="#6b4a2e"/>`,
    `<rect x="46" y="58" width="6" height="28" fill="#f4f1e8"/><rect x="268" y="58" width="6" height="28" fill="#f4f1e8"/><path d="M52 70 H268" stroke="#d97706" stroke-width="3"/><rect x="210" y="128" width="54" height="22" rx="3" fill="#8a5a32"/>`,
    `<ellipse cx="168" cy="118" rx="78" ry="36" fill="#3f2a1c"/><ellipse cx="248" cy="132" rx="28" ry="16" fill="#5a3b24"/>`,
    `<ellipse cx="160" cy="120" rx="86" ry="38" fill="#cbb892"/><circle cx="120" cy="118" r="6" fill="#b7a57a"/><circle cx="150" cy="130" r="5" fill="#b7a57a"/><circle cx="188" cy="116" r="7" fill="#b7a57a"/>`,
    `<rect x="78" y="86" width="164" height="64" rx="4" fill="#efe0b8"/><path d="M86 102 H234 M86 118 H234 M86 134 H234" stroke="#d8c7a0" stroke-width="2"/>`,
  ];
  const machine = `
    <g transform="translate(36 138)">
      <rect x="0" y="10" width="62" height="18" rx="3" fill="#d97706"/>
      <rect x="10" y="0" width="26" height="16" rx="2" fill="#f59e0b"/>
      <circle cx="14" cy="30" r="7" fill="#1f2933"/>
      <circle cx="50" cy="30" r="7" fill="#1f2933"/>
    </g>`;
  const operator = assigned
    ? `<g transform="translate(250 132)">
        <circle cx="12" cy="8" r="7" fill="#f1d2a8"/>
        <rect x="5" y="2" width="14" height="5" rx="2" fill="#f4d35e"/>
        <rect x="4" y="16" width="16" height="18" rx="3" fill="#f59e0b"/>
        <rect x="6" y="34" width="5" height="12" fill="#1f3b2c"/>
        <rect x="13" y="34" width="5" height="12" fill="#1f3b2c"/>
      </g>`
    : '';
  return `
    <svg viewBox="0 0 320 200" role="img" aria-label="${PAD_STAGE_LABELS[stage] || 'Jobsite'}">
      <rect width="320" height="200" fill="${skies[stage] || skies[0]}"/>
      <rect y="92" width="320" height="108" fill="${grounds[stage] || grounds[0]}"/>
      <rect x="48" y="70" width="224" height="96" rx="8" fill="${pads[stage] || pads[0]}"/>
      ${extras[stage] || extras[0]}
      ${machine}
      ${operator}
    </svg>
  `;
}

function skidSteerSvg() {
  return `
    <svg viewBox="0 0 96 64" role="img" aria-label="Skid Steer">
      <rect x="10" y="24" width="70" height="22" rx="4" fill="#d97706"/>
      <rect x="22" y="10" width="30" height="18" rx="3" fill="#f59e0b"/>
      <rect x="70" y="18" width="16" height="10" rx="2" fill="#b45309"/>
      <circle cx="26" cy="50" r="9" fill="#1f2933"/>
      <circle cx="66" cy="50" r="9" fill="#1f2933"/>
    </svg>
  `;
}

function operatorSvg() {
  return `
    <svg viewBox="0 0 64 80" role="img" aria-label="Operator">
      <circle cx="32" cy="18" r="12" fill="#f1d2a8"/>
      <rect x="18" y="8" width="28" height="8" rx="3" fill="#f4d35e"/>
      <rect x="16" y="32" width="32" height="28" rx="6" fill="#f59e0b"/>
      <rect x="20" y="60" width="10" height="16" fill="#1f3b2c"/>
      <rect x="34" y="60" width="10" height="16" fill="#1f3b2c"/>
    </svg>
  `;
}

function iconCash() {
  return '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="4" width="14" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8.5" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
}

function iconClock() {
  return '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.6 V8 L10.4 9.6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
}

function iconInbox() {
  return '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5 H14 V13 H2 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2 8.5 H5 L6.2 10.2 H9.8 L11 8.5 H14" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
}

function permitCost() {
  return firstNumber(TUNE.PERMIT_COST, TUNE.permitCost, FALLBACK.permitCost);
}

function safetyCost() {
  return firstNumber(
    TUNE.inspection && TUNE.inspection.safetyPrepCost,
    TUNE.SAFETY_PREP_COST,
    TUNE.SITE_SAFETY_SETUP_COST,
    FALLBACK.safetyCost,
  );
}

function bribeCost() {
  return firstNumber(
    TUNE.neighborEncounter && TUNE.neighborEncounter.bribeCost,
    TUNE.NEIGHBOR_BRIBE_COST,
    TUNE.NEIGHBOR_PAYOFF_COST,
    FALLBACK.bribeCost,
  );
}

function quietHoursStart() {
  return firstNumber(
    TUNE.PERMITTED_DAY_START,
    TUNE.ordinanceWindows && TUNE.ordinanceWindows.permittedDayStart,
    TUNE.QUIET_HOURS_START,
    FALLBACK.quietStart,
  );
}

function quietHoursEnd() {
  return firstNumber(TUNE.QUIET_HOURS_END, TUNE.PERMITTED_DAY_END, FALLBACK.quietEnd);
}

function shiftStart() {
  return firstNumber(TUNE.ALLOWED_SHIFT_START, FALLBACK.shiftStart);
}

function shiftEnd() {
  return firstNumber(TUNE.ALLOWED_SHIFT_END, FALLBACK.shiftEnd);
}

function speedOptions() {
  return Array.isArray(TUNE.TEST_SPEED_MULTIPLIERS) && TUNE.TEST_SPEED_MULTIPLIERS.length
    ? TUNE.TEST_SPEED_MULTIPLIERS
    : FALLBACK.speeds;
}

function machineCatalog() {
  const tiers = TUNE.machineNoiseTiers || TUNE.MACHINE_NOISE_TIERS || {};
  const catalog = {};
  ['loudDiesel', 'standardDiesel', 'electric'].forEach((id) => {
    const fallback = FALLBACK.machines[id];
    const fromTune = tiers[id] || (id === 'electric' ? tiers.silentElectric : null) || {};
    const fuel = optionalNumber(fromTune.fuelPerHr, fromTune.fuel);
    const wear = optionalNumber(fromTune.wearPerHr, fromTune.wear);
    const hourly = fuel != null || wear != null
      ? (fuel || 0) + (wear || 0)
      : firstNumber(fromTune.hourly, fromTune.costPerHr, fallback.hourly);
    catalog[id] = {
      id,
      name: fromTune.name || fallback.name,
      hourly,
      upfront: firstNumber(fromTune.upfrontCost, fromTune.upfront, fallback.upfront),
      noise: fallback.noise,
    };
  });
  return catalog;
}

function machineMeta(info) {
  const upfront = info.upfront ? ` + ${formatCash(info.upfront)} upfront` : '';
  return `${formatCash(info.hourly)}/hr${upfront}, ${info.noise}`;
}

function machineTierId(state) {
  const raw = state.machineTier || (state.equipment && state.equipment[0] && (state.equipment[0].tier || state.equipment[0].noiseTier)) || 'standardDiesel';
  return raw === 'silentElectric' ? 'electric' : raw;
}

function operatorTierInfo(tier) {
  const key = FALLBACK.operators[tier] ? tier : 'intermediate';
  const fallback = FALLBACK.operators[key];
  const fromTune = (TUNE.OPERATOR_TIERS || TUNE.operatorTiers || TUNE.HIRE_TIERS || {})[key] || {};
  return {
    tier: key,
    label: fromTune.label || fromTune.name || fallback.label,
    wage: firstNumber(fromTune.wage, fromTune.wagePerHr, fallback.wage),
    hireCost: firstNumber(fromTune.hireCost, fromTune.hireFee, fallback.hireCost),
    speed: firstNumber(fromTune.speed, fromTune.speedMul, fallback.speed),
    risk: fallback.risk,
  };
}

function candidateList(state) {
  const pool = Array.isArray(state.candidatePool) ? state.candidatePool : [];
  if (pool.length > 0) {
    return pool.map((candidate) => {
      const tier = operatorTierInfo(candidate.tier);
      return {
        ...candidate,
        wage: firstNumber(candidate.wage, tier.wage),
        hireCost: firstNumber(candidate.hireCost, tier.hireCost),
        speedMultiplier: firstNumber(candidate.speedMultiplier, candidate.speed, tier.speed),
        tier: candidate.tier || tier.tier,
      };
    });
  }
  return Object.keys(FALLBACK.operators).map((tier) => {
    const info = operatorTierInfo(tier);
    return {
      id: `cand-${tier}`,
      name: tier === 'beginner' ? 'Riley' : tier === 'experienced' ? 'Casey' : 'Morgan',
      wage: info.wage,
      hireCost: info.hireCost,
      speedMultiplier: info.speed,
      tier,
    };
  });
}

function canStartJob(state) {
  if (state.permitStatus !== PERMIT_STATUS.PERMITTED && state.permitStatus !== PERMIT_STATUS.UNPERMITTED) {
    return false;
  }
  const selectedId = state.pendingHireId || state.activeOperatorId;
  return Boolean((state.candidatePool || []).some((entry) => entry.id === selectedId));
}

function startBlockReason(state) {
  if (state.permitStatus !== PERMIT_STATUS.PERMITTED && state.permitStatus !== PERMIT_STATUS.UNPERMITTED) {
    return 'Choose a permit option';
  }
  return 'Hire an operator';
}

function setupUpfront(state) {
  let total = 0;
  if (state.permitStatus === PERMIT_STATUS.PERMITTED) total += permitCost();
  if (state.safetyPrep) total += safetyCost();
  if (machineTierId(state) === 'electric') total += machineCatalog().electric.upfront;
  const selectedId = state.pendingHireId || state.activeOperatorId;
  const hired = (state.candidatePool || []).find((entry) => entry.id === selectedId);
  if (hired) total += firstNumber(hired.hireCost, hired.hireFee, 0);
  return total;
}

function dailyBurn(state, hours) {
  const machine = machineCatalog()[machineTierId(state)] || FALLBACK.machines.standardDiesel;
  const assigned = state.equipment && state.equipment[0]
    ? safeAssigned(state, state.equipment[0].id)
    : null;
  const wage = assigned && Number.isFinite(assigned.wage) ? assigned.wage : 0;
  return (machine.hourly + wage) * hours;
}

function complaintCue(state, startHour, endHour, offQuiet) {
  const machine = machineTierId(state);
  if (machine === 'electric' && offQuiet === 0) return 'Complaint risk: near zero with silent electric in daytime hours.';
  if (offQuiet === 0 && machine !== 'loudDiesel') return 'Complaint risk: low while hours stay inside quiet hours.';
  if (machine === 'loudDiesel' && offQuiet > 0) return 'Complaint risk: high. Loud equipment and off-hour work raise neighbor trouble.';
  if (machine === 'loudDiesel') return 'Complaint risk: elevated. Loud cheap diesel raises neighbor complaint odds.';
  if (offQuiet >= 3) return 'Complaint risk: high. Hours outside quiet hours raise neighbor trouble.';
  return 'Complaint risk: elevated. Hours outside quiet hours raise neighbor complaint odds.';
}

function offQuietHours(startHour, endHour, quietStart, quietEnd) {
  let count = 0;
  for (let hour = startHour; hour < endHour; hour += 1) {
    if (hour < quietStart || hour >= quietEnd) count += 1;
  }
  return count;
}

function totalHoursBanked(state) {
  if (Number.isFinite(state.totalHoursBanked)) return state.totalHoursBanked;
  const phases = Array.isArray(TUNE.PHASES) ? TUNE.PHASES : [];
  let total = 0;
  const index = Number.isFinite(state.phaseIndex) ? state.phaseIndex : 0;
  for (let i = 0; i < index && i < phases.length; i += 1) {
    total += phases[i].machineHours || 0;
  }
  total += Number.isFinite(state.phaseHoursBanked) ? state.phaseHoursBanked : 0;
  if (state.jobStatus === JOB_STATUS.WON) return firstNumber(TUNE.TOTAL_MACHINE_HOURS, FALLBACK.totalHours);
  return total;
}

function safePhase(state) {
  try {
    return getCurrentPhase(state, TUNE);
  } catch {
    const phases = TUNE.PHASES || [];
    return phases[state.phaseIndex] || null;
  }
}

function safePadStage(state) {
  if (Number.isFinite(state.padStage)) return clamp(state.padStage, 0, 4);
  try {
    return getPadStage(state, TUNE);
  } catch {
    if (state.jobStatus === JOB_STATUS.WON) return 4;
    return clamp(state.phaseIndex || 0, 0, 4);
  }
}

function safeAssigned(state, equipmentId) {
  try {
    return getAssignedOperator(state, equipmentId);
  } catch {
    const machine = (state.equipment || []).find((item) => item.id === equipmentId);
    if (!machine || !machine.assignedOperatorId) return null;
    return (state.operators || []).find((op) => op.id === machine.assignedOperatorId) || null;
  }
}

function operatorsAvailable(state) {
  return (state.operators || []).filter((op) => !op.quitFlag);
}

function skillLabel(operator, machine) {
  const type = (machine && machine.type) || TUNE.STARTING_MACHINE_TYPE || 'skidSteer';
  const hours = operator.skillHoursByMachine && Number.isFinite(operator.skillHoursByMachine[type])
    ? operator.skillHoursByMachine[type]
    : 0;
  const tiers = Array.isArray(TUNE.SKILL_TIERS) ? TUNE.SKILL_TIERS : [];
  const match = tiers.find((tier) => hours >= tier.minHours && (tier.maxHours == null || hours <= tier.maxHours));
  if (match) return `Lv ${match.level} ${match.name} (${formatHours(hours)} hrs)`;
  return `${formatHours(hours)} hrs logged`;
}

const LEDGER_COST_KEYS = [
  'permit',
  'safetyPrep',
  'machineUpfront',
  'hireFees',
  'wages',
  'fuel',
  'wear',
  'bribes',
  'noiseFines',
  'vipFines',
  'unpermittedFines',
  'safetyFines',
  'utilityWater',
  'utilityElectric',
];

const LEDGER_COST_LABELS = {
  permit: 'Permit fees',
  safetyPrep: 'Site safety setup',
  machineUpfront: 'Machine rental or electric upfront',
  hireFees: 'Operator hire fees',
  wages: 'Operator wages',
  fuel: 'Fuel',
  wear: 'Wear and maintenance',
  bribes: 'Neighbor bribes',
  noiseFines: 'Noise citations',
  vipFines: 'VIP / HOA President fine',
  unpermittedFines: 'Unpermitted stop-work fine',
  safetyFines: 'Site safety fines',
  utilityWater: 'Water line strike',
  utilityElectric: 'Electrical line strike',
};

function ledgerValue(ledger, key) {
  return ledger && Number.isFinite(ledger[key]) ? ledger[key] : 0;
}

function ledgerCosts(ledger) {
  return LEDGER_COST_KEYS.reduce((sum, key) => sum + ledgerValue(ledger, key), 0);
}

function jobLedger(state) {
  if (state.winSummary && state.winSummary.ledger) return state.winSummary.ledger;
  if (state.jobAutopsy && state.jobAutopsy.ledger) return state.jobAutopsy.ledger;
  return state.ledger || {};
}

function winSummary(state) {
  const summary = state.winSummary && typeof state.winSummary === 'object' ? state.winSummary : {};
  const ledger = jobLedger(state);
  const payout = ledgerValue(ledger, 'draws') + ledgerValue(ledger, 'finalPayout');
  const bonus = ledgerValue(ledger, 'onTimeBonus');
  const costs = ledgerCosts(ledger);
  const startCash = firstNumber(TUNE.startCash, TUNE.STARTING_CASH, 2500);
  const profit = firstNumber(
    summary.profit,
    summary.netProfit,
    Number.isFinite(state.cash) ? state.cash - startCash : payout + bonus - costs,
  );
  return { payout, bonus, costs, profit };
}

function autopsySummary(state) {
  const raw = state.jobAutopsy || state.autopsy || {};
  const ledger = jobLedger(state);
  const sourceHits = Array.isArray(raw.topCostHits)
    ? raw.topCostHits
    : Array.isArray(raw.topHits)
      ? raw.topHits
      : Array.isArray(raw.costHits)
        ? raw.costHits
        : [];
  const topHits = (sourceHits.length > 0 ? sourceHits : hitsFromLedger(ledger)).map((hit) => ({
    label: hit.label || hit.name || LEDGER_COST_LABELS[hit.key] || 'Cost hit',
    amount: firstNumber(hit.amount, hit.cost, ledgerValue(ledger, hit.key), 0),
  }));
  return {
    reason: raw.reason || 'Cash hit $0 or below, or the operator walked out without rehire cash.',
    topHits,
    totalCosts: ledgerCosts(ledger),
  };
}

function hitsFromLedger(ledger) {
  return LEDGER_COST_KEYS
    .filter((key) => ledgerValue(ledger, key) > 0)
    .map((key) => ({ key, label: LEDGER_COST_LABELS[key], amount: ledgerValue(ledger, key) }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);
}

function inboxTitle(type) {
  if (type === 'neighbor') return 'Pissed-Off Neighbor';
  if (type === 'raise') return 'Operator Raise Request';
  if (type === 'stopWork' || type === 'inspector') return 'Unpermitted Stop-Work';
  return 'Site decision';
}

function inboxBody(type) {
  if (type === 'neighbor') return 'A neighbor is at the fence. Shut down for the day, or try a bribe.';
  if (type === 'raise') return 'Your operator asked for a raise. Accept to keep them, or decline and risk a walkout.';
  if (type === 'stopWork' || type === 'inspector') return 'An inspector issued a stop-work. Pay the fine and permit to resume.';
  return 'A site decision is waiting.';
}

function permitLabel(status) {
  if (status === PERMIT_STATUS.PERMITTED) return 'Permitted';
  if (status === PERMIT_STATUS.UNPERMITTED) return 'Unpermitted';
  return 'Pending';
}

function setText(selector, value) {
  const el = rootEl.querySelector(selector);
  if (el) el.textContent = value;
}

function formatCash(cash) {
  const value = Number.isFinite(cash) ? cash : 0;
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}$${Math.abs(rounded).toLocaleString('en-US')}`;
}

function formatClock(hour) {
  const safe = Number.isFinite(hour) ? hour : 0;
  const wrapped = ((safe % 24) + 24) % 24;
  const hours24 = Math.floor(wrapped);
  const minutes = Math.floor((wrapped - hours24) * 60);
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

function formatHourLabel(hour) {
  return formatClock(hour);
}

function formatHourShort(hour) {
  const suffix = hour >= 12 ? 'p' : 'a';
  const hours12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hours12}${suffix}`;
}

function formatHours(hours) {
  const value = Number.isFinite(hours) ? hours : 0;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatSpeed(speed) {
  const value = Number.isFinite(speed) ? speed : 1;
  return `${value.toFixed(2)}x`;
}

function firstNumber(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function optionalNumber(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }
  return null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
