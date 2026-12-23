/**
 * Phone-first 4-tab Office Hub, step-by-step pre-job setup, full-screen jobsite,
 * Site Inbox overlays, and end-of-job modals. Every control binds to the v2
 * office engine selectors and actions. Gameplay numbers come from TUNE.
 *
 * @typedef {import('./state.js').GameState} GameState
 */

import { TUNE } from './tune.js';
import {
  AWAY_POLICY,
  FINANCING,
  JOB_STATUS,
  PERMIT_STATUS,
  crewLevelFromHours,
  getActiveJob,
  getAssignedOperator,
  getCurrentPhase,
  getJobPhases,
  getPadStage,
} from './state.js';
import { hasUpgrade } from './company.js';
import {
  selectCrew,
  selectFinancing,
  selectFleet,
  selectJobBoard,
  selectNeighborWatchHint,
  selectOfficeSummary,
  selectUpgrades,
} from './office.js';
import { mountJobsiteCanvas, syncJobsiteCanvas } from './jobsite-canvas.js';
import { initAudio, isMuted, toggleMute, syncEngineAudio, playSfx } from './audio.js';

/** @type {HTMLElement|null} */
let rootEl = null;
/** @type {object|null} */
let boundActions = null;
/** @type {object|null} */
let artManifest = null;
let lastInboxSig = '';
let lastLogSig = '';
let lastOfficeSig = '';
let lastSetupSig = '';
let lastStagePainted = -1;
let officeTab = 'jobs';
let planningJobId = null;
let setupStep = 1;
let officeOpen = false;
let hubOverlay = false;
let eventMinimized = false;
let lastEventSig = '';
let wasOfficeOpen = true;
let audioUnlockBound = false;
let lastAlertSig = '';
let lastMidDrawPaid = false;
let lastWon = false;
let payoutPrimed = false;
let neighborHintCache = { key: '', result: null };

const draft = {
  financing: FINANCING.CASH,
  permit: null,
  safetyPrep: false,
  machineIds: ['standardDieselSkid'],
  operatorId: null,
  candidateId: null,
};

const PAD_STAGE_LABELS = [
  'Stage 0 Raw Lot',
  'Stage 1 Mobilized',
  'Stage 2 Excavated',
  'Stage 3 Base Hauled',
  'Stage 4 Compacted Pad',
];

const PNG = ['.', 'p', 'n', 'g'].join('');

const PORTRAIT_FALLBACKS = {
  beginner: `art/portraits/operator-beginner${PNG}`,
  intermediate: `art/portraits/operator-intermediate${PNG}`,
  experienced: `art/portraits/operator-experienced${PNG}`,
  master: `art/portraits/operator-experienced${PNG}`,
};

const MACHINE_SPRITE_FALLBACKS = {
  loudDieselSkid: `art/sprites/skid-loud${PNG}`,
  standardDieselSkid: `art/sprites/skid-standard${PNG}`,
  electricSkid: `art/sprites/skid-electric${PNG}`,
  miniExcavator: `art/sprites/mini-excavator${PNG}`,
  compactDozer: `art/sprites/compact-dozer${PNG}`,
  loudDiesel: `art/sprites/skid-loud${PNG}`,
  standardDiesel: `art/sprites/skid-standard${PNG}`,
  electric: `art/sprites/skid-electric${PNG}`,
};

const ASSET_SPRITE_FALLBACKS = {
  miniExcavator: `assets/mini-excavator${PNG}`,
  compactDozer: `assets/compact-dozer${PNG}`,
};

const SETUP_STEPS = [
  { id: 1, label: '1. Financing' },
  { id: 2, label: '2. Permit' },
  { id: 3, label: '3. Machine' },
  { id: 4, label: '4. Crew' },
  { id: 5, label: '5. Mobilize' },
];

const UPGRADE_BLURBS = {
  upg_811_protocol: 'Cuts utility strike odds with a standing 811 locate protocol.',
  upg_safety_kit: 'Owns site safety prep. No per-job safety fee.',
  upg_yard_trailer: 'Raises roster cap to 4 and grants a free candidate refresh.',
  upg_service_truck: 'Lowers owned-machine wear and shortens mistake downtime.',
  upg_permit_runner: 'Cuts permit cost 20 percent and adds a 50 percent VIP Neighbor Watch Hint.',
  upg_commercial_bond: 'Unlocks Tier 3 jobs and a $6,000 credit line.',
};

/**
 * Mount the shell once and bind controls.
 *
 * @param {HTMLElement} root
 * @param {GameState} state
 * @param {object} actions
 * @returns {void}
 */
export function mountUI(root, state, actions) {
  rootEl = root;
  boundActions = actions;
  root.innerHTML = '';
  root.appendChild(buildShell());
  bindControls();
  bindAudioUnlock();
  loadArtManifest();
  const canvasHost = root.querySelector('[data-jobsite="art"]');
  if (canvasHost) mountJobsiteCanvas(canvasHost);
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

  const officeOpenNow = isOfficeSurface(state);
  if (officeOpenNow && !wasOfficeOpen) {
    officeTab = 'jobs';
    planningJobId = null;
    setupStep = 1;
    officeOpen = false;
    hubOverlay = false;
    eventMinimized = false;
    lastOfficeSig = '';
    lastSetupSig = '';
  }
  wasOfficeOpen = officeOpenNow;

  const play = rootEl.querySelector('[data-view="play"]');
  const office = rootEl.querySelector('[data-view="office"]');
  const shell = rootEl.querySelector('.app-shell');
  if (play) play.hidden = officeOpenNow;
  if (office) office.hidden = !officeOpenNow;
  if (shell) {
    shell.classList.toggle('office-mode', officeOpenNow);
    shell.classList.toggle('play-mode', !officeOpenNow);
  }
  document.body.classList.toggle('play-lock', !officeOpenNow);

  renderHud(state);
  renderMuteButtons();
  renderOfficeHub(state);
  renderJobsite(state);
  renderOfficeDrawer(state);
  renderEventOverlay(state);
  renderModals(state);
  syncEngineAudio(state);
  syncPayoutSfx(state);
}

function isOfficeSurface(state) {
  if (hubOverlay && state.jobSetupComplete && state.jobStatus === JOB_STATUS.RUNNING) return true;
  if (state.jobStatus === JOB_STATUS.WON || state.jobStatus === JOB_STATUS.FAILED) return false;
  return state.jobSetupComplete !== true;
}

function isPlanning() {
  return Boolean(planningJobId);
}

function officeCash(state) {
  return Number.isFinite(state.companyCash) ? state.companyCash : state.cash;
}

function renderHud(state) {
  setText('[data-hud="cash"]', formatCash(state.cash));
  setText('[data-hud="clock"]', `Day ${state.day || 1}  ${formatClock(state.inGameHour)}`);

  const phase = safePhase(state);
  const needed = phase ? phase.machineHours : 0;
  const banked = Number.isFinite(state.phaseHoursBanked) ? state.phaseHoursBanked : 0;
  const job = getActiveJob(state, TUNE);
  const totalNeeded = firstNumber(job.totalMachineHours, TUNE.totalMachineHours, 44);
  const totalBanked = totalHoursBanked(state, job);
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

function renderOfficeHub(state) {
  if (!isOfficeSurface(state)) return;
  if (boundActions && boundActions.ensureCandidatePool) {
    const pool = state.candidatePool || [];
    if (pool.length === 0) boundActions.ensureCandidatePool();
  }

  const summary = selectOfficeSummary(state);
  const crew = selectCrew(state, TUNE);
  const fleet = selectFleet(state, TUNE);
  const ownedFleet = fleet.filter((machine) => machine.owned).length;
  setText('[data-office="cash"]', formatCash(summary.companyCash));
  setText('[data-office="tier"]', `Tier ${summary.unlockedTier || 1}`);
  setText('[data-office="crew-count"]', String((crew.roster || []).length));
  setText('[data-office="fleet-count"]', String(ownedFleet));

  const raiseCount = (crew.pendingRaises || []).length;
  const crewTab = rootEl.querySelector('[data-office-tab="crew"]');
  if (crewTab) {
    const badge = crewTab.querySelector('[data-tab-badge="crew"]');
    if (badge) {
      badge.hidden = raiseCount === 0;
      badge.textContent = String(raiseCount);
    }
  }

  rootEl.querySelectorAll('[data-office-tab]').forEach((button) => {
    const tab = button.getAttribute('data-office-tab');
    const active = !isPlanning() && tab === officeTab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  const hub = rootEl.querySelector('[data-office-hub]');
  const setup = rootEl.querySelector('[data-office-setup]');
  const backJob = rootEl.querySelector('[data-action="back-jobsite"]');
  if (hub) hub.hidden = isPlanning();
  if (setup) setup.hidden = !isPlanning();
  if (backJob) backJob.hidden = !hubOverlay;

  if (isPlanning()) {
    renderSetup(state);
    return;
  }

  rootEl.querySelectorAll('[data-office-panel]').forEach((panel) => {
    panel.hidden = panel.getAttribute('data-office-panel') !== officeTab;
  });

  const sig = JSON.stringify({
    tab: officeTab,
    cash: summary.companyCash,
    tier: summary.unlockedTier,
    history: (summary.jobHistory || []).length,
    fleet: fleet.map((machine) => [machine.id, machine.owned, machine.canPurchase]),
    roster: (crew.roster || []).map((entry) => [entry.id, entry.wage, entry.totalMachineHrs, entry.pendingRaise]),
    raises: crew.pendingRaises,
    upgrades: selectUpgrades(state, TUNE).map((upgrade) => [upgrade.id, upgrade.owned, upgrade.canPurchase]),
    overlay: hubOverlay,
  });
  if (sig === lastOfficeSig && rootEl.querySelector('[data-office-panel]:not([hidden])')?.childElementCount) {
    paintOfficeArt();
    return;
  }
  lastOfficeSig = sig;

  renderJobsTab(state);
  renderFleetTab(state, fleet);
  renderCrewTab(state, crew);
  renderOfficeTab(state, summary);
  paintOfficeArt();
}

function renderJobsTab(state) {
  const host = rootEl.querySelector('[data-office-panel="jobs"]');
  if (!host) return;
  const jobs = selectJobBoard(state, TUNE);
  host.innerHTML = '';
  const intro = document.createElement('p');
  intro.className = 'panel-note';
  intro.textContent = 'Tap an unlocked North Texas contract to open pre-job planning.';
  host.appendChild(intro);
  jobs.forEach((job) => {
    const card = document.createElement('article');
    card.className = `pin-card job-card${job.unlocked ? '' : ' is-locked'}`;
    card.dataset.jobId = job.id;
    const draws = (job.draws || []).reduce((sum, draw) => sum + (draw.amount || 0), 0);
    const payout = draws + (job.payoutFinal || 0);
    card.innerHTML = `
      <span class="pushpin" aria-hidden="true"></span>
      <span class="tier-badge">Tier ${job.tier}</span>
      <span class="choice-title">${escapeHtml(job.shortName || job.name)}</span>
      <span class="choice-meta">${escapeHtml(job.area || '')}, ${job.totalMachineHours} machine-hrs, ${job.targetDays} day target</span>
      <span class="choice-meta">Payout ${formatCash(payout)}, on-time bonus ${formatCash(job.onTimeBonus)}</span>
      <span class="choice-meta">Permit ${formatCash(job.permitCost)}</span>
      ${job.unlocked
        ? `<button type="button" class="btn btn-primary" data-plan-job="${escapeHtml(job.id)}">Plan Job</button>`
        : `<p class="lock-note">${escapeHtml(job.lockReason || 'Locked.')}</p>`}
    `;
    host.appendChild(card);
  });
}

function renderFleetTab(state, fleet) {
  const host = rootEl.querySelector('[data-office-panel="fleet"]');
  if (!host) return;
  const cash = officeCash(state);
  const unlockedTier = state.unlockedTier || 1;
  host.innerHTML = '';
  fleet.forEach((machine) => {
    const locked = (machine.classTier || 1) > unlockedTier;
    const hourlyOwned = (machine.fuelPerHrOwned || 0) + (machine.wearPerHrOwned || 0);
    const hourlyRented = (machine.fuelPerHrRented || 0) + (machine.wearPerHrRented || 0);
    const card = document.createElement('article');
    card.className = `pin-card fleet-card${locked ? ' is-locked' : ''}`;
    card.dataset.machineId = machine.id;
    let buyLabel = 'Buy Machine';
    let buyDisabled = false;
    let reason = '';
    if (machine.owned) {
      buyLabel = 'Owned';
      buyDisabled = true;
      reason = 'Already owned.';
    } else if (machine.rentalOnly || !machine.purchasePrice) {
      buyLabel = 'Rental Only';
      buyDisabled = true;
      reason = 'This machine is rental only.';
    } else if (locked) {
      buyDisabled = true;
      reason = `Unlocks at Tier ${machine.classTier}.`;
    } else if (cash < machine.purchasePrice) {
      buyDisabled = true;
      reason = `Need ${formatCash(machine.purchasePrice)}.`;
    } else if (state.jobSetupComplete) {
      buyDisabled = true;
      reason = 'Finish the current job first.';
    }
    card.innerHTML = `
      <span class="punch-hole" aria-hidden="true"></span>
      <span class="slot-art fleet-art" data-machine-art="${escapeHtml(machine.id)}"></span>
      <span class="tier-badge">Tier ${machine.classTier}</span>
      <span class="own-badge">${machine.owned ? 'Owned' : 'Rented'}</span>
      <span class="choice-title">${escapeHtml(machine.name)}</span>
      <span class="choice-meta">Rental ${formatCash(machine.rentalCost)} this job</span>
      <span class="choice-meta">Hourly ${formatCash(machine.owned ? hourlyOwned : hourlyRented)}/hr, noise x${machine.owned ? machine.noiseMulOwned : machine.noiseMulRented}</span>
      <span class="choice-meta">Owned perks: $0 rental, ${formatCash(hourlyOwned)}/hr, noise x${machine.noiseMulOwned}, speed +${Math.round((machine.ownedSpeedBonus || 0) * 100)}%</span>
      ${locked ? `<p class="lock-note">Locked until company Tier ${machine.classTier}.</p>` : ''}
      ${machine.purchasePrice ? `<span class="choice-meta">Buy ${formatCash(machine.purchasePrice)}</span>` : ''}
      <button type="button" class="btn btn-primary" data-buy-machine="${escapeHtml(machine.id)}" ${buyDisabled ? 'disabled' : ''}>${buyLabel}</button>
      ${reason ? `<p class="lock-note">${escapeHtml(reason)}</p>` : ''}
    `;
    host.appendChild(card);
  });
}

function renderCrewTab(state, crew) {
  const host = rootEl.querySelector('[data-office-panel="crew"]');
  if (!host) return;
  host.innerHTML = '';
  const raises = crew.pendingRaises || [];
  raises.forEach((raise) => {
    const card = document.createElement('article');
    card.className = 'pin-card raise-card';
    card.dataset.raiseId = raise.operatorId;
    const quitPct = Math.round((TUNE.crewProgression.declineQuitChance || 0.5) * 100);
    card.innerHTML = `
      <span class="pushpin" aria-hidden="true"></span>
      <p class="zone-label">Raise Request</p>
      <span class="choice-title">${escapeHtml(raise.operatorName)}</span>
      <span class="choice-meta">Asks +${formatCash(raise.raiseAsk)}/hr at Lv ${raise.level} ${escapeHtml(raise.title || '')}</span>
      <p class="lock-note">Decline quit risk: ${quitPct} percent.</p>
      <div class="crew-actions">
        <button type="button" class="btn btn-primary" data-raise-approve="${escapeHtml(raise.operatorId)}">Approve</button>
        <button type="button" class="btn btn-secondary" data-raise-decline="${escapeHtml(raise.operatorId)}">Decline</button>
      </div>
    `;
    host.appendChild(card);
  });

  if ((crew.roster || []).length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.dataset.crewEmpty = 'true';
    empty.textContent = 'No hired crew yet. Hire your first operator when planning a job.';
    host.appendChild(empty);
    return;
  }

  crew.roster.forEach((entry, index) => {
    const card = document.createElement('article');
    card.className = 'choice-card polaroid-card roster-card';
    card.dataset.tilt = String((index % 3) - 1);
    const portraitTier = portraitTierForLevel(entry);
    const morale = entry.moraleBoostNextJob
      ? `Morale +${Math.round((TUNE.crewProgression.moraleSpeedBonus || 0.1) * 100)}% next job`
      : 'Morale steady';
    const status = entry.pendingRaise ? 'Raise pending' : 'Ready for the next job';
    card.innerHTML = `
      <span class="pushpin" aria-hidden="true"></span>
      <span class="polaroid-photo" data-portrait="${escapeHtml(portraitTier)}"></span>
      <span class="choice-title">${escapeHtml(entry.name)}</span>
      <span class="choice-meta">Lv ${entry.level} ${escapeHtml(entry.title || '')}</span>
      <span class="choice-meta">${formatHours(entry.totalMachineHrs || 0)} cumulative hrs</span>
      <span class="choice-meta">${formatCash(entry.wage)}/hr, ${escapeHtml(morale)}</span>
      <span class="choice-meta">${escapeHtml(status)}</span>
    `;
    host.appendChild(card);
  });
}

function renderOfficeTab(state, summary) {
  const host = rootEl.querySelector('[data-office-panel="office"]');
  if (!host) return;
  host.innerHTML = '';
  const upgrades = selectUpgrades(state, TUNE);
  const cash = officeCash(state);
  upgrades.forEach((upgrade) => {
    const card = document.createElement('article');
    card.className = 'pin-card upgrade-card';
    card.dataset.upgradeId = upgrade.id;
    let reason = '';
    let disabled = !upgrade.canPurchase;
    if (upgrade.owned) reason = 'Owned.';
    else if (cash < upgrade.cost) reason = `Need ${formatCash(upgrade.cost)}.`;
    else if (state.jobSetupComplete) reason = 'Finish the current job first.';
    card.innerHTML = `
      <span class="tape tape-left" aria-hidden="true"></span>
      <span class="choice-title">${escapeHtml(upgrade.name)}</span>
      <span class="choice-meta">${formatCash(upgrade.cost)}</span>
      <span class="choice-meta">${escapeHtml(UPGRADE_BLURBS[upgrade.id] || '')}</span>
      <span class="own-badge">${upgrade.owned ? 'Owned' : 'Buy'}</span>
      <button type="button" class="btn btn-primary" data-buy-upgrade="${escapeHtml(upgrade.id)}" ${disabled ? 'disabled' : ''}>${upgrade.owned ? 'Owned' : 'Buy'}</button>
      ${reason && !upgrade.owned ? `<p class="lock-note">${escapeHtml(reason)}</p>` : ''}
    `;
    host.appendChild(card);
  });

  const historyHead = document.createElement('p');
  historyHead.className = 'zone-label';
  historyHead.textContent = 'Completed Job History';
  host.appendChild(historyHead);
  const history = summary.jobHistory || [];
  if (history.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.dataset.historyEmpty = 'true';
    empty.textContent = 'No completed jobs yet. Finish a contract to log profit here.';
    host.appendChild(empty);
    return;
  }
  history.forEach((entry) => {
    const row = document.createElement('article');
    row.className = 'log-row history-row';
    row.innerHTML = `
      <p class="choice-title">${escapeHtml(entry.jobName || entry.jobId)}</p>
      <p class="choice-meta">Net ${formatCash(entry.netProfit)}, payout ${formatCash(entry.grossPayout)}</p>
      <p class="choice-meta">${entry.onTimeBonusEarned ? 'On-time badge' : 'Late finish'}, Day ${entry.daysTaken || 1} of ${entry.targetDays || 0}</p>
    `;
    host.appendChild(row);
  });
}

function renderSetup(state) {
  const job = selectJobBoard(state, TUNE).find((entry) => entry.id === planningJobId);
  if (!job) {
    planningJobId = null;
    return;
  }
  const board = rootEl.querySelector('[data-office-setup]');
  if (board) board.dataset.step = String(setupStep);

  rootEl.querySelectorAll('[data-setup-panel]').forEach((panel) => {
    panel.hidden = Number(panel.getAttribute('data-setup-panel')) !== setupStep;
  });
  rootEl.querySelectorAll('[data-step-jump]').forEach((button) => {
    const step = Number(button.getAttribute('data-step-jump'));
    button.classList.toggle('is-current', step === setupStep);
    button.classList.toggle('is-done', stepDone(state, job, step) && step !== setupStep);
    button.disabled = step > setupStep && !canEnterStep(state, job, step);
    button.setAttribute('aria-current', step === setupStep ? 'step' : 'false');
  });

  setText('[data-setup="job-name"]', job.shortName || job.name);
  renderFinancingStep(state, job);
  renderPermitStep(state, job);
  renderMachineStep(state, job);
  renderCrewStep(state);
  renderFinalBoard(state, job);
  paintSetupArt();
}

function renderFinancingStep(state, job) {
  const financing = selectFinancing(state, job.id, TUNE);
  const cash = officeCash(state);
  const creditCapital = cash + (financing.credit.available ? financing.credit.cap : 0);
  setText('[data-setup="cash-capital"]', `Working capital ${formatCash(cash)}`);
  setText(
    '[data-setup="credit-meta"]',
    financing.credit.available
      ? `Cap ${formatCash(financing.credit.cap)}, 10% flat fee, working capital ${formatCash(creditCapital)}`
      : `Credit unlocks after ${financing.credit.unlockAfterCompletedJobs} completed job, or when cash cannot cover upfront.`,
  );
  rootEl.querySelectorAll('[data-financing]').forEach((button) => {
    const id = button.getAttribute('data-financing');
    button.setAttribute('aria-pressed', draft.financing === id ? 'true' : 'false');
    if (id === FINANCING.CREDIT) button.disabled = !financing.credit.available;
  });
}

function renderPermitStep(state, job) {
  const permitCost = job.permitCost;
  setText('[data-setup="permit-cost"]', formatCash(permitCost));
  rootEl.querySelectorAll('[data-permit]').forEach((button) => {
    button.setAttribute('aria-pressed', draft.permit === button.getAttribute('data-permit') ? 'true' : 'false');
  });
  const safety = rootEl.querySelector('[data-action="site-safety"]');
  const kitOwned = hasUpgrade(state, 'upg_safety_kit');
  if (safety) {
    const on = kitOwned || draft.safetyPrep;
    safety.setAttribute('aria-pressed', on ? 'true' : 'false');
    safety.disabled = kitOwned;
    const label = safety.querySelector('[data-setup="safety-label"]');
    if (label) {
      label.textContent = kitOwned
        ? 'DOT Safety Kit covers site safety'
        : on
          ? `Site Safety Setup on (${formatCash(TUNE.inspection.safetyPrepCost)})`
          : `Site Safety Setup (${formatCash(TUNE.inspection.safetyPrepCost)})`;
    }
  }
  const hint = rootEl.querySelector('[data-setup="vip-hint"]');
  if (hint) {
    const owned = hasUpgrade(state, 'upg_permit_runner');
    hint.hidden = !owned;
    if (owned) {
      const chance = Math.round((TUNE.officeUpgrades.upg_permit_runner.vipHintChance || 0.5) * 100);
      hint.textContent = `VIP Neighbor Watch Hint: ${chance}% chance to flag a VIP complainant during neighbor visits.`;
    }
  }
}

function renderMachineStep(state, job) {
  const host = rootEl.querySelector('[data-setup="machines"]');
  if (!host) return;
  const fleet = selectFleet(state, TUNE);
  const allowed = machinesForJob(job);
  const sig = JSON.stringify({
    job: job.id,
    selected: draft.machineIds,
    fleet: fleet.map((machine) => [machine.id, machine.owned, machine.rentalCost]),
  });
  if (host.dataset.sig === sig && host.childElementCount > 0) {
    host.querySelectorAll('[data-machine]').forEach((button) => {
      button.setAttribute('aria-pressed', draft.machineIds.includes(button.getAttribute('data-machine')) ? 'true' : 'false');
    });
    return;
  }
  host.dataset.sig = sig;
  host.innerHTML = '';
  fleet.filter((machine) => allowed.includes(machine.id)).forEach((machine) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'pin-card rental-tag';
    card.dataset.machine = machine.id;
    card.setAttribute('aria-pressed', draft.machineIds.includes(machine.id) ? 'true' : 'false');
    const hourly = machine.fuelPerHr + machine.wearPerHr;
    card.innerHTML = `
      <span class="punch-hole" aria-hidden="true"></span>
      <span class="slot-art" data-machine-art="${escapeHtml(machine.id)}"></span>
      <span class="choice-title">${escapeHtml(machine.name)}</span>
      <span class="choice-meta">${machine.owned ? 'Owned - $0 rental' : `Rental ${formatCash(machine.rentalCost)}`}</span>
      <span class="choice-meta">${formatCash(hourly)}/hr</span>
    `;
    host.appendChild(card);
  });
}

function renderCrewStep(state) {
  const rosterHost = rootEl.querySelector('[data-setup="roster"]');
  const poolHost = rootEl.querySelector('[data-setup="pool"]');
  const crew = selectCrew(state, TUNE);
  if (rosterHost) {
    rosterHost.innerHTML = '';
    if ((crew.roster || []).length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty-note';
      empty.textContent = 'No roster crew yet. Hire a new operator below.';
      rosterHost.appendChild(empty);
    } else {
      crew.roster.forEach((entry, index) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'choice-card polaroid-card';
        card.dataset.roster = entry.id;
        card.dataset.tilt = String((index % 3) - 1);
        card.setAttribute('aria-pressed', draft.operatorId === entry.id ? 'true' : 'false');
        card.innerHTML = `
          <span class="pushpin" aria-hidden="true"></span>
          <span class="polaroid-photo" data-portrait="${escapeHtml(portraitTierForLevel(entry))}"></span>
          <span class="choice-title">${escapeHtml(entry.name)}</span>
          <span class="choice-meta">Lv ${entry.level} ${escapeHtml(entry.title || '')}</span>
          <span class="choice-meta">${formatHours(entry.totalMachineHrs || 0)} hrs, ${formatCash(entry.wage)}/hr</span>
          <span class="choice-meta">${entry.moraleBoostNextJob ? 'Morale bonus ready' : 'Roster assign $0'}</span>
        `;
        rosterHost.appendChild(card);
      });
    }
  }
  if (poolHost) {
    const pool = candidateList(state);
    poolHost.innerHTML = '';
    pool.forEach((candidate, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'choice-card polaroid-card';
      card.dataset.hire = candidate.id;
      card.dataset.tilt = String((index % 3) - 1);
      card.setAttribute('aria-pressed', draft.candidateId === candidate.id ? 'true' : 'false');
      const tier = operatorTierInfo(candidate.tier);
      card.innerHTML = `
        <span class="pushpin" aria-hidden="true"></span>
        <span class="polaroid-photo" data-portrait="${escapeHtml(candidate.tier || 'intermediate')}"></span>
        <span class="choice-title">${escapeHtml(candidate.name)}</span>
        <span class="choice-meta">${escapeHtml(tier.label)} operator</span>
        <span class="choice-meta">${formatCash(candidate.wage)}/hr, hire ${formatCash(candidate.hireCost)}</span>
        <span class="scribble-note">${escapeHtml(tier.risk)}</span>
      `;
      poolHost.appendChild(card);
    });
  }
}

function renderFinalBoard(state, job) {
  const draws = (job.draws || []).reduce((sum, draw) => sum + (draw.amount || 0), 0);
  setText('[data-setup="payout"]', formatCash(draws + (job.payoutFinal || 0)));
  setText('[data-setup="bonus"]', formatCash(job.onTimeBonus));
  setText('[data-setup="job-brief"]', job.shortName || job.name);
  const phases = rootEl.querySelector('[data-setup="phases"]');
  if (phases) {
    phases.innerHTML = '';
    (job.phases || []).forEach((phase) => {
      const li = document.createElement('li');
      li.textContent = phase.name;
      phases.appendChild(li);
    });
  }
  const preview = rootEl.querySelector('[data-setup-art="pad"]');
  if (preview) preview.setAttribute('aria-label', `${job.shortName || job.name} staked pad preview`);

  const financing = selectFinancing(state, job.id, TUNE);
  setText(
    '[data-slot-preview="financing"]',
    draft.financing === FINANCING.CREDIT
      ? `Credit line, cap ${formatCash(financing.credit.cap)}, 10% fee`
      : 'Self-funded cash',
  );
  setText(
    '[data-slot-preview="permit"]',
    draft.permit === PERMIT_STATUS.PERMITTED
      ? `City permit ${formatCash(job.permitCost)}`
      : draft.permit === PERMIT_STATUS.UNPERMITTED
        ? 'Fly-by-night: skip permit $0'
        : 'No permit pinned yet',
  );
  const fleet = selectFleet(state, TUNE);
  const machineSlot = rootEl.querySelector('[data-slot-preview="machine"]');
  const machineDetail = rootEl.querySelector('[data-slot-preview="machine-detail"]');
  if (draft.machineIds.length >= 2) {
    let rentalTotal = 0;
    const shortNames = draft.machineIds.map((id) => {
      const machine = fleet.find((entry) => entry.id === id);
      if (machine && !machine.owned) rentalTotal += machine.rentalCost || 0;
      if (!machine) return id;
      if (machine.id === 'miniExcavator') return 'Mini';
      if (machine.id === 'compactDozer') return 'Dozer';
      if (machine.id === 'electricSkid') return 'Electric';
      if (machine.id === 'loudDieselSkid') return 'Loud skid';
      return 'Skid';
    });
    setText('[data-slot-preview="machine"]', `${draft.machineIds.length} machines assigned`);
    if (machineDetail) {
      machineDetail.hidden = false;
      machineDetail.textContent = `${shortNames.join(', ')}. Rental ${formatCash(rentalTotal)}`;
    }
    if (machineSlot) machineSlot.classList.add('is-condensed');
  } else {
    const machineText = draft.machineIds
      .map((id) => {
        const machine = fleet.find((entry) => entry.id === id);
        if (!machine) return id;
        return `${machine.name}, ${machine.owned ? 'Owned - $0 rental' : `Rental ${formatCash(machine.rentalCost)}`}`;
      })
      .join('; ');
    setText('[data-slot-preview="machine"]', machineText || 'No machine pinned');
    if (machineDetail) {
      machineDetail.hidden = true;
      machineDetail.textContent = '';
    }
    if (machineSlot) machineSlot.classList.remove('is-condensed');
  }
  const crew = selectCrew(state, TUNE);
  const rosterOp = (crew.roster || []).find((entry) => entry.id === draft.operatorId);
  const hired = candidateList(state).find((entry) => entry.id === draft.candidateId);
  if (rosterOp) {
    setText('[data-slot-preview="crew"]', `${rosterOp.name}, Lv ${rosterOp.level}, ${formatCash(rosterOp.wage)}/hr`);
  } else if (hired) {
    setText('[data-slot-preview="crew"]', `${hired.name}, ${operatorTierInfo(hired.tier).label}, hire ${formatCash(hired.hireCost)}`);
  } else {
    setText('[data-slot-preview="crew"]', 'No operator pinned');
  }

  const upfront = setupUpfront(state, job);
  const remaining = officeCash(state) - upfront;
  setText('[data-setup="upfront"]', `Upfront due at start: ${formatCash(upfront)}`);
  setText('[data-setup="cash-left"]', `Cash left after lock-in: ${formatCash(remaining)}`);

  const startBtn = rootEl.querySelector('[data-action="start-job"]');
  if (startBtn) {
    const ready = canStartJob(state, job);
    startBtn.disabled = !ready;
    if (ready) {
      startBtn.innerHTML = '<span class="stamp-kicker">MOBILIZE</span><span class="stamp-title">START JOB</span>';
    } else {
      startBtn.textContent = startBlockReason(state, job);
    }
  }
}

function stepDone(state, job, step) {
  if (step === 1) return draft.financing === FINANCING.CASH || draft.financing === FINANCING.CREDIT;
  if (step === 2) return draft.permit === PERMIT_STATUS.PERMITTED || draft.permit === PERMIT_STATUS.UNPERMITTED;
  if (step === 3) return machinesSatisfyDraft(job);
  if (step === 4) return Boolean(draft.operatorId || draft.candidateId);
  return canStartJob(state, job);
}

function canEnterStep(state, job, step) {
  if (step <= 1) return true;
  if (step === 2) return stepDone(state, job, 1);
  if (step === 3) return stepDone(state, job, 2);
  if (step === 4) return stepDone(state, job, 3);
  if (step === 5) return stepDone(state, job, 4);
  return false;
}

function canStartJob(state, job) {
  return stepDone(state, job, 1) && stepDone(state, job, 2) && stepDone(state, job, 3) && stepDone(state, job, 4);
}

function startBlockReason(state, job) {
  if (!stepDone(state, job, 2)) return 'Choose a permit option';
  if (!stepDone(state, job, 3)) return 'Choose a machine';
  if (!stepDone(state, job, 4)) return 'Hire an operator';
  return 'Finish planning';
}

function machinesForJob(job) {
  const required = job.requiredMachineTypes || [];
  const optional = job.optionalMachineTypes || [];
  const types = new Set([...required, ...optional, 'skidSteer']);
  if (job.tier >= 2) types.add('miniExcavator');
  if (job.tier >= 3) types.add('compactDozer');
  return (TUNE.machineOrder || []).filter((id) => types.has(TUNE.machines[id].machineType));
}

function defaultMachineIds(job) {
  const required = job.requiredMachineTypes || ['skidSteer'];
  if (required.includes('miniExcavator') && required.includes('compactDozer')) {
    return ['miniExcavator', 'compactDozer'];
  }
  if (required.includes('miniExcavator')) return ['miniExcavator'];
  return ['standardDieselSkid'];
}

function machinesSatisfyDraft(job) {
  const types = draft.machineIds.map((id) => (TUNE.machines[id] ? TUNE.machines[id].machineType : null));
  const required = job.requiredMachineTypes || [];
  if (job.id === 'job_02_shop_pad' || job.id === 'job_01_house_pad') {
    return types.some((type) => type === 'skidSteer' || type === 'miniExcavator');
  }
  if (job.tier < 3) {
    return required.every((type) => types.includes(type) || (type === 'skidSteer' && types.includes('miniExcavator')));
  }
  const hasMini = types.includes('miniExcavator');
  const hasDozer = types.includes('compactDozer');
  const hasSkid = types.includes('skidSteer');
  if (job.id === 'job_05_retail_pad') return (hasMini && hasDozer) || hasSkid;
  return hasMini && hasDozer;
}

function toggleMachine(job, machineId) {
  const spec = TUNE.machines[machineId];
  if (!spec) return;
  const multi = (job.requiredMachineTypes || []).length > 1 || job.tier >= 3;
  if (!multi) {
    draft.machineIds = [machineId];
    return;
  }
  const selected = new Set(draft.machineIds);
  if (selected.has(machineId)) selected.delete(machineId);
  else selected.add(machineId);
  draft.machineIds = Array.from(selected);
  if (draft.machineIds.length === 0) draft.machineIds = [machineId];
}

function setupUpfront(state, job) {
  let total = 0;
  if (draft.permit === PERMIT_STATUS.PERMITTED) total += job.permitCost;
  if (!hasUpgrade(state, 'upg_safety_kit') && draft.safetyPrep) total += TUNE.inspection.safetyPrepCost;
  const fleet = selectFleet(state, TUNE);
  draft.machineIds.forEach((id) => {
    const machine = fleet.find((entry) => entry.id === id);
    if (machine && !machine.owned) total += machine.rentalCost || 0;
  });
  if (draft.candidateId) {
    const hired = candidateList(state).find((entry) => entry.id === draft.candidateId);
    if (hired) total += firstNumber(hired.hireCost, hired.hireFee, 0);
  }
  return total;
}

function renderJobsite(state) {
  const stage = safePadStage(state);
  setText('[data-jobsite="stage"]', PAD_STAGE_LABELS[stage] || PAD_STAGE_LABELS[0]);
  paintJobsite(stage, state);
}

function renderOfficeDrawer(state) {
  const drawer = rootEl.querySelector('[data-office-drawer]');
  if (!drawer) return;
  const officeSurface = isOfficeSurface(state);
  drawer.hidden = officeSurface || !officeOpen;

  const job = getActiveJob(state, TUNE);
  setText('[data-crew="job"]', job.shortName || job.name);
  const machine = (state.equipment && state.equipment[0]) || null;
  const assigned = machine ? safeAssigned(state, machine.id) : null;
  const idle = !assigned;
  paintCrewArt();
  setText('[data-crew="machine"]', (machine && machine.name) || TUNE.startingMachineName || 'Skid Steer');
  const fleetMachine = machine && machine.machineId ? TUNE.machines[machine.machineId] : null;
  const hourly = fleetMachine
    ? (machine.owned ? fleetMachine.fuelPerHrOwned + fleetMachine.wearPerHrOwned : fleetMachine.fuelPerHrRented + fleetMachine.wearPerHrRented)
    : 11;
  setText('[data-crew="machine-tier"]', fleetMachine ? `${fleetMachine.name}, ${formatCash(hourly)}/hr` : 'Standard Diesel');

  if (assigned) {
    setText('[data-crew="operator"]', assigned.name || 'Operator');
    const wage = Number.isFinite(assigned.wage) ? assigned.wage : firstNumber(TUNE.operatorTiers.intermediate.wagePerHr, 20);
    setText('[data-crew="wage"]', `${formatCash(wage)}/hr`);
    setText('[data-crew="skill"]', skillLabel(assigned, machine));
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
    const needsHire = operatorsAvailable(state).length === 0 && state.jobSetupComplete;
    hireHost.hidden = !needsHire;
    if (needsHire) renderReplacementPool(state);
  }

  renderSchedule(state);
  renderInboxLog(state);
}

function renderReplacementPool(state) {
  const host = rootEl.querySelector('[data-crew="pool"]');
  if (!host) return;
  const pool = candidateList(state);
  host.innerHTML = '';
  pool.forEach((candidate, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'choice-card polaroid-card';
    card.dataset.hire = candidate.id;
    card.dataset.tilt = String((index % 3) - 1);
    const tier = operatorTierInfo(candidate.tier);
    card.innerHTML = `
      <span class="polaroid-photo" data-portrait="${escapeHtml(candidate.tier || 'intermediate')}"></span>
      <span class="choice-title">${escapeHtml(candidate.name)}</span>
      <span class="choice-meta">${escapeHtml(tier.label)} operator</span>
      <span class="choice-meta">${formatCash(candidate.wage)}/hr, hire ${formatCash(candidate.hireCost)}</span>
    `;
    host.appendChild(card);
  });
  paintSetupArt();
}

function renderSchedule(state) {
  const startSel = rootEl.querySelector('[data-schedule="start"]');
  const endSel = rootEl.querySelector('[data-schedule="end"]');
  const startHour = state.schedule ? state.schedule.startHour : firstNumber(TUNE.baselineScheduleStart, 8);
  const endHour = state.schedule ? state.schedule.endHour : firstNumber(TUNE.baselineScheduleEnd, 17);
  if (startSel && document.activeElement !== startSel) startSel.value = String(startHour);
  if (endSel && document.activeElement !== endSel) endSel.value = String(endHour);

  const hours = Math.max(0, endHour - startHour);
  setText('[data-schedule="hours"]', `${hours} scheduled ${hours === 1 ? 'hr' : 'hrs'}`);
  setText(
    '[data-schedule="quiet-hint"]',
    `City quiet hours: permitted daytime ${formatHourLabel(quietHoursStart())} to ${formatHourLabel(quietHoursEnd())}.`,
  );

  const offQuiet = offQuietHours(startHour, endHour, quietHoursStart(), quietHoursEnd());
  const warn = rootEl.querySelector('[data-schedule="warning"]');
  if (warn) {
    warn.hidden = offQuiet === 0;
    warn.textContent = offQuiet === 1
      ? 'Warning: 1 hr falls outside quiet hours. Neighbor complaint risk is higher.'
      : offQuiet
        ? `Warning: ${offQuiet} hrs fall outside quiet hours. Neighbor complaint risk is higher.`
        : '';
  }

  setText('[data-schedule="burn"]', `Live daily burn: ${formatCash(dailyBurn(state, hours))}`);
  setText('[data-schedule="risk"]', complaintCue(state, offQuiet));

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
      const quiet = hour >= quietHoursStart() && hour < quietHoursEnd();
      cell.classList.toggle('is-scheduled', scheduled);
      cell.classList.toggle('is-quiet', quiet);
      cell.classList.toggle('is-loud', scheduled && !quiet);
    });
  }
}

function pendingEvents(state) {
  const items = Array.isArray(state.siteInbox) ? state.siteInbox.slice() : [];
  const needsHire = state.jobSetupComplete
    && state.jobStatus === JOB_STATUS.RUNNING
    && operatorsAvailable(state).length === 0;
  return { items, needsHire };
}

function renderEventOverlay(state) {
  const overlay = rootEl.querySelector('[data-event-layer]');
  const badge = rootEl.querySelector('[data-event-badge]');
  if (!overlay) return;

  const officeSurface = isOfficeSurface(state);
  const won = state.jobStatus === JOB_STATUS.WON;
  const failed = state.jobStatus === JOB_STATUS.FAILED;
  const pending = pendingEvents(state);
  const count = pending.items.length + (pending.needsHire ? 1 : 0);
  const sig = JSON.stringify({
    items: pending.items.map((item) => [item.id, item.type, item.title]),
    hire: pending.needsHire,
    min: eventMinimized,
    neighbor: state.pendingNeighbor,
  });

  if (badge) {
    badge.hidden = officeSurface || won || failed || count === 0 || !eventMinimized;
    badge.textContent = count > 0 ? `Site decision (${count})` : 'Site decision';
    badge.classList.toggle('is-pulsing', count > 0);
  }

  if (officeSurface || won || failed || count === 0) {
    overlay.hidden = true;
    if (count === 0) eventMinimized = false;
    return;
  }

  overlay.hidden = eventMinimized;
  if (sig !== lastAlertSig) {
    lastAlertSig = sig;
    playSfx('alert');
  }
  if (sig === lastEventSig && overlay.dataset.ready === 'true') return;
  lastEventSig = sig;
  overlay.dataset.ready = 'true';

  const host = overlay.querySelector('[data-event-body]');
  if (!host) return;
  host.innerHTML = '';
  pending.items.forEach((item) => host.appendChild(buildInboxCard(state, item)));
  if (pending.needsHire) {
    const card = document.createElement('article');
    card.className = 'inbox-card';
    card.innerHTML = `
      <h3>Hire Replacement</h3>
      <p>The machine is idle until a replacement operator is hired.</p>
      <div class="choice-grid polaroid-row" data-crew="pool"></div>
    `;
    host.appendChild(card);
    renderReplacementPool(state);
  }
}

function renderInboxLog(state) {
  const logHost = rootEl.querySelector('[data-inbox="log"]');
  const log = Array.isArray(state.eventLog) ? state.eventLog.slice().reverse() : [];
  const latest = log[0];
  setText('[data-inbox="ticker"]', latest ? latest.message : 'No shift notes yet.');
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

function neighborHint(state) {
  const key = JSON.stringify(state.pendingNeighbor || null);
  if (neighborHintCache.key === key && neighborHintCache.result) return neighborHintCache.result;
  const result = selectNeighborWatchHint(state, Math.random, TUNE);
  neighborHintCache = { key, result };
  return result;
}

function buildInboxCard(state, item) {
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
  let hintHtml = '';
  if (item.type === 'neighbor') {
    const hint = neighborHint(state);
    if (hint.shown && hint.text) {
      hintHtml = `<p class="vip-hint" data-vip-hint="true">${escapeHtml(hint.text)}</p>`;
    }
  }
  card.innerHTML = `
    <h3>${escapeHtml(item.title || inboxTitle(item.type))}</h3>
    <p>${escapeHtml(item.body || inboxBody(item.type))}</p>
    ${hintHtml}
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
    setText('[data-win="job"]', summary.jobName);
    setText('[data-win="payout"]', formatCash(summary.payout));
    setText('[data-win="bonus"]', formatCash(summary.bonus));
    setText('[data-win="credit"]', summary.creditText);
    setText('[data-win="costs"]', formatCash(summary.costs));
    setText('[data-win="profit"]', formatCash(summary.profit));
    setText('[data-win="xp"]', summary.xpText);
    const levelBadge = rootEl.querySelector('[data-win="level"]');
    if (levelBadge) {
      levelBadge.hidden = !summary.leveledUp;
      levelBadge.textContent = summary.leveledUp ? `Level up: Lv ${summary.level} ${summary.levelTitle}` : '';
    }
    const tierBanner = rootEl.querySelector('[data-win="tier"]');
    if (tierBanner) {
      tierBanner.hidden = !summary.tierUnlock;
      tierBanner.textContent = summary.tierUnlock || '';
    }
    const ledgerHost = rootEl.querySelector('[data-win="ledger"]');
    if (ledgerHost) {
      ledgerHost.innerHTML = '';
      summary.ledgerRows.forEach((row) => {
        const li = document.createElement('li');
        li.textContent = `${row.label}: ${formatCash(row.amount)}`;
        ledgerHost.appendChild(li);
      });
    }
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
  app.className = 'app-shell office-mode';
  app.innerHTML = `
    <section class="office-board" data-view="office" aria-label="The Office">
      <div class="board-frame">
        <span class="frame-screw screw-tl" aria-hidden="true"></span>
        <span class="frame-screw screw-tr" aria-hidden="true"></span>
        <span class="frame-screw screw-bl" aria-hidden="true"></span>
        <span class="frame-screw screw-br" aria-hidden="true"></span>
        <div class="board-surface">
          <header class="board-head">
            <div class="board-head-row">
              <div>
                <p class="marker-kicker">North Texas Dirtwork Co.</p>
                <h2>The Office</h2>
              </div>
              <button type="button" class="btn btn-mute" data-action="toggle-mute" aria-pressed="false" aria-label="Mute sound">
                ${iconSpeaker(false)}
              </button>
            </div>
            <div class="company-header" data-company-header>
              <span>Cash <strong data-office="cash">$2,500</strong></span>
              <span class="tier-badge" data-office="tier">Tier 1</span>
              <span>Crew <strong data-office="crew-count">0</strong></span>
              <span>Fleet <strong data-office="fleet-count">0</strong></span>
            </div>
            <button type="button" class="btn btn-secondary" data-action="back-jobsite" hidden>Back to Jobsite</button>
          </header>

          <div data-office-hub>
            <nav class="office-tabs" aria-label="Office tabs">
              <button type="button" class="tab-chip is-active" data-office-tab="jobs" aria-selected="true">Jobs</button>
              <button type="button" class="tab-chip" data-office-tab="fleet" aria-selected="false">Fleet</button>
              <button type="button" class="tab-chip" data-office-tab="crew" aria-selected="false">Crew <span class="tab-badge" data-tab-badge="crew" hidden>0</span></button>
              <button type="button" class="tab-chip" data-office-tab="office" aria-selected="false">Office</button>
            </nav>
            <section class="office-panel" data-office-panel="jobs"></section>
            <section class="office-panel" data-office-panel="fleet" hidden></section>
            <section class="office-panel" data-office-panel="crew" hidden></section>
            <section class="office-panel" data-office-panel="office" hidden></section>
          </div>

          <div data-office-setup hidden data-step="1">
            <button type="button" class="btn btn-secondary back-jobs" data-action="back-to-jobs">Back to Jobs</button>
            <p class="zone-label" data-setup="job-name">Blue Ridge House Pad</p>
            <nav class="step-indicator" aria-label="Job setup steps">
              ${SETUP_STEPS.map((step) => `<button type="button" class="step-chip${step.id === 1 ? ' is-current' : ''}" data-step-jump="${step.id}">${step.label}</button>`).join('')}
            </nav>

            <section class="setup-panel" data-setup-panel="1">
              <p class="zone-label">Step 1: Financing</p>
              <p class="panel-note">Pin cash or the short-term job credit line before you mobilize.</p>
              <div class="card-row">
                <button type="button" class="pin-card permit-slip" data-financing="cash" aria-pressed="true">
                  <span class="pushpin" aria-hidden="true"></span>
                  <span class="choice-title">Self-Funded Cash</span>
                  <span class="choice-meta" data-setup="cash-capital">Working capital $2,500</span>
                </button>
                <button type="button" class="pin-card sticky-note" data-financing="credit" aria-pressed="false">
                  <span class="tape tape-top" aria-hidden="true"></span>
                  <span class="choice-title">Short-Term Job Credit Line</span>
                  <span class="choice-meta" data-setup="credit-meta">Cap and 10% fee</span>
                </button>
              </div>
            </section>

            <section class="setup-panel" data-setup-panel="2" hidden>
              <p class="zone-label">Step 2: Permit</p>
              <p class="vip-hint" data-setup="vip-hint" hidden></p>
              <div class="card-row permit-row">
                <button type="button" class="pin-card permit-slip" data-permit="permitted" aria-pressed="false">
                  <span class="pushpin" aria-hidden="true"></span>
                  <span class="stamp-permit">PERMITTED</span>
                  <span class="choice-title">Pull City Permit</span>
                  <span class="choice-meta"><span data-setup="permit-cost">$250</span>, lower inspector risk</span>
                </button>
                <button type="button" class="pin-card sticky-note" data-permit="unpermitted" aria-pressed="false">
                  <span class="tape tape-top" aria-hidden="true"></span>
                  <span class="choice-title">Skip Permit $0</span>
                  <span class="choice-meta">FLY-BY-NIGHT sticky note</span>
                </button>
              </div>
              <button type="button" class="pin-card safety-slip" data-action="site-safety" aria-pressed="false">
                <span class="tape tape-left" aria-hidden="true"></span>
                <span class="choice-title">Site Safety Setup</span>
                <span class="choice-meta"><span data-setup="safety-label">Site Safety Setup ($75)</span></span>
              </button>
            </section>

            <section class="setup-panel" data-setup-panel="3" hidden>
              <p class="zone-label">Step 3: Machine</p>
              <p class="panel-note">Owned machines cost $0 rental. Tap every machine this job needs.</p>
              <div class="card-row machine-row" data-setup="machines"></div>
            </section>

            <section class="setup-panel" data-setup-panel="4" hidden>
              <p class="zone-label">Step 4: Crew</p>
              <p class="panel-note">Pick a roster operator or hire a new candidate. Hire fees charge at Mobilize.</p>
              <p class="zone-label">Roster</p>
              <div class="choice-grid polaroid-row" data-setup="roster"></div>
              <p class="zone-label">New Operator</p>
              <div class="choice-grid polaroid-row" data-setup="pool"></div>
            </section>

            <section class="setup-panel" data-setup-panel="5" hidden>
              <p class="zone-label">Step 5: Final Board and Mobilize</p>
              <article class="pin-card blueprint-slip board-brief">
                <span class="tape tape-left" aria-hidden="true"></span>
                <span class="pushpin" aria-hidden="true"></span>
                <p class="zone-label">Job Brief</p>
                <div class="brief-photo" data-setup-art="pad"></div>
                <h3 data-setup="job-brief">Blue Ridge House Pad</h3>
                <p class="type-line">Target payout <span data-setup="payout">$3,800</span></p>
                <p class="type-line">On-time bonus <span data-setup="bonus">$400</span></p>
                <ol class="phase-notes" data-setup="phases"></ol>
              </article>
              <div class="summary-picks">
                <button type="button" class="pin-card summary-pick" data-step-jump="1">
                  <span class="zone-label">Financing</span>
                  <span data-slot-preview="financing">Self-funded cash</span>
                </button>
                <button type="button" class="pin-card summary-pick" data-step-jump="2">
                  <span class="zone-label">Permit</span>
                  <span data-slot-preview="permit">No permit pinned yet</span>
                </button>
                <button type="button" class="pin-card summary-pick" data-step-jump="3">
                  <span class="zone-label">Machine</span>
                  <span data-slot-preview="machine">No machine pinned</span>
                  <span class="choice-meta" data-slot-preview="machine-detail" hidden></span>
                </button>
                <button type="button" class="pin-card summary-pick" data-step-jump="4">
                  <span class="zone-label">Crew</span>
                  <span data-slot-preview="crew">No operator pinned</span>
                </button>
              </div>
              <p class="type-line" data-setup="upfront">Upfront due at start: $0</p>
              <p class="type-line" data-setup="cash-left">Cash left after lock-in: $2,500</p>
              <button type="button" class="mobilize-stamp" data-action="start-job">Choose a permit option</button>
            </section>
          </div>

          <div class="marker-tray" aria-hidden="true">
            <span class="marker marker-black"></span>
            <span class="marker marker-red"></span>
            <span class="marker marker-blue"></span>
          </div>
        </div>
      </div>
    </section>

    <div class="play-stage" data-view="play" hidden>
      <div class="jobsite-art" data-jobsite="art"></div>
      <header class="play-hud" aria-label="Job HUD">
        <div class="play-hud-row">
          <div class="hud-chip">
            <span class="hud-chip-label">${iconCash()} Cash</span>
            <strong data-hud="cash">$0</strong>
          </div>
          <div class="hud-chip">
            <span class="hud-chip-label">${iconClock()} Day</span>
            <strong data-hud="clock">Day 1</strong>
          </div>
          <div class="speed-buttons" data-speed-host></div>
          <div class="hud-tools">
            <button type="button" class="btn btn-mute" data-action="toggle-mute" aria-pressed="false" aria-label="Mute sound">
              ${iconSpeaker(false)}
            </button>
            <button type="button" class="btn btn-office" data-action="toggle-office">Office</button>
          </div>
        </div>
        <div class="play-phase">
          <p data-hud="phase">Phase</p>
          <div class="phase-track" aria-hidden="true">
            <div class="phase-fill" data-hud="phase-bar"></div>
          </div>
          <p class="phase-total" data-hud="phase-total">0 / 44 machine-hrs</p>
          <p class="jobsite-stage-label" data-jobsite="stage">Stage 0 Raw Lot</p>
        </div>
      </header>
      <button type="button" class="event-badge" data-event-badge data-action="open-events" hidden>Site decision</button>
      <div class="office-drawer" data-office-drawer hidden>
        <div class="office-drawer-card">
          <div class="drawer-head">
            <h2>The Office</h2>
            <button type="button" class="btn btn-secondary" data-action="toggle-office">Close</button>
          </div>
          <p class="panel-note" data-crew="job">Current job</p>
          <button type="button" class="btn btn-secondary" data-action="open-hub">Company Hub</button>
          <button type="button" class="btn btn-away" data-action="away-policy" aria-pressed="false">Play It Safe</button>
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
          <section class="panel inbox-panel" aria-label="Shift log">
            <h2>${iconInbox()} Shift log</h2>
            <div class="log-ticker">
              <p data-inbox="ticker">No shift notes yet.</p>
            </div>
            <div class="log-drawer" data-inbox="drawer">
              <div data-inbox="log"></div>
            </div>
          </section>
        </div>
      </div>
      <div class="event-layer" data-event-layer hidden>
        <div class="event-sheet" role="dialog" aria-modal="true" aria-label="Site decision">
          <div class="drawer-head">
            <h2>Site decision</h2>
            <button type="button" class="btn btn-secondary" data-action="minimize-event">Hold</button>
          </div>
          <div data-event-body></div>
        </div>
      </div>
    </div>

    <div class="modal" data-modal="win" hidden>
      <div class="modal-card" role="dialog" aria-labelledby="win-title" aria-modal="true">
        <h2 id="win-title">Job complete</h2>
        <p class="choice-title" data-win="job">Job</p>
        <p class="tier-unlock" data-win="tier" hidden></p>
        <dl class="summary-list">
          <div><dt>Contract payout</dt><dd data-win="payout">$0</dd></div>
          <div><dt>On-time bonus</dt><dd data-win="bonus">$0</dd></div>
          <div><dt>Credit-line repayment</dt><dd data-win="credit">None</dd></div>
          <div><dt>Total costs</dt><dd data-win="costs">$0</dd></div>
          <div><dt>Net profit</dt><dd data-win="profit">$0</dd></div>
          <div><dt>Crew XP gained</dt><dd data-win="xp">0 hrs</dd></div>
        </dl>
        <p class="level-badge" data-win="level" hidden></p>
        <ul class="hit-list" data-win="ledger"></ul>
        <button type="button" class="btn btn-block btn-primary" data-action="return-office">Return to Office</button>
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
        <button type="button" class="btn btn-block btn-primary" data-action="retry">Retry Job</button>
        <button type="button" class="btn btn-block btn-secondary" data-action="return-office">Return to Office</button>
        <button type="button" class="btn btn-block btn-secondary" data-action="start-fresh">Start Fresh</button>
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

    initAudio();
    if (target.dataset.action === 'toggle-mute') {
      toggleMute();
      renderMuteButtons();
      syncEngineAudio(currentState());
      return;
    }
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
    if (target.dataset.officeTab) {
      officeTab = target.dataset.officeTab;
      planningJobId = null;
      lastOfficeSig = '';
      playSfx('cardSnap');
      renderUI(currentState());
      return;
    }
    if (target.dataset.planJob) {
      beginPlanning(target.dataset.planJob);
      return;
    }
    if (target.dataset.action === 'back-to-jobs') {
      planningJobId = null;
      setupStep = 1;
      lastOfficeSig = '';
      playSfx('cardSnap');
      renderUI(currentState());
      return;
    }
    if (target.dataset.action === 'back-jobsite') {
      hubOverlay = false;
      officeOpen = false;
      planningJobId = null;
      renderUI(currentState());
      return;
    }
    if (target.dataset.action === 'open-hub') {
      hubOverlay = true;
      officeOpen = false;
      officeTab = 'jobs';
      lastOfficeSig = '';
      renderUI(currentState());
      return;
    }
    if (target.dataset.stepJump) {
      const step = Number(target.dataset.stepJump);
      const state = currentState();
      const job = state && selectJobBoard(state, TUNE).find((entry) => entry.id === planningJobId);
      if (job && (step <= setupStep || canEnterStep(state, job, step) || stepDone(state, job, step))) {
        setupStep = clamp(step, 1, 5);
        playSfx('cardSnap');
        renderUI(state);
      }
      return;
    }
    if (target.dataset.financing) {
      if (target.disabled) return;
      draft.financing = target.dataset.financing;
      setupStep = 2;
      playSfx('cardSnap');
      renderUI(currentState());
      return;
    }
    if (target.dataset.permit) {
      draft.permit = target.dataset.permit;
      setupStep = 3;
      playSfx('cardSnap');
      renderUI(currentState());
      return;
    }
    if (target.dataset.action === 'site-safety') {
      if (target.disabled) return;
      draft.safetyPrep = target.getAttribute('aria-pressed') !== 'true';
      playSfx('cardSnap');
      renderUI(currentState());
      return;
    }
    if (target.dataset.machine) {
      const state = currentState();
      const job = state && selectJobBoard(state, TUNE).find((entry) => entry.id === planningJobId);
      if (job) toggleMachine(job, target.dataset.machine);
      if (job && machinesSatisfyDraft(job) && (job.tier < 3 || (job.requiredMachineTypes || []).length <= 1)) {
        setupStep = 4;
      }
      playSfx('cardSnap');
      lastSetupSig = '';
      const machinesHost = rootEl.querySelector('[data-setup="machines"]');
      if (machinesHost) machinesHost.dataset.sig = '';
      renderUI(state);
      return;
    }
    if (target.dataset.roster) {
      draft.operatorId = target.dataset.roster;
      draft.candidateId = null;
      setupStep = 5;
      playSfx('cardSnap');
      renderUI(currentState());
      return;
    }
    if (target.dataset.hire) {
      playSfx('cardSnap');
      const state = currentState();
      if (state && isPlanning()) {
        draft.candidateId = target.dataset.hire;
        draft.operatorId = null;
        setupStep = 5;
        renderUI(state);
        return;
      }
      lastEventSig = '';
      if (boundActions.hireOperator) boundActions.hireOperator(target.dataset.hire);
      return;
    }
    if (target.dataset.buyMachine) {
      playSfx('cardSnap');
      lastOfficeSig = '';
      if (boundActions.purchaseMachine) boundActions.purchaseMachine(target.dataset.buyMachine);
      return;
    }
    if (target.dataset.buyUpgrade) {
      playSfx('cardSnap');
      lastOfficeSig = '';
      if (boundActions.purchaseUpgrade) boundActions.purchaseUpgrade(target.dataset.buyUpgrade);
      return;
    }
    if (target.dataset.raiseApprove) {
      playSfx('cardSnap');
      lastOfficeSig = '';
      if (boundActions.approveOfficeRaise) boundActions.approveOfficeRaise(target.dataset.raiseApprove);
      return;
    }
    if (target.dataset.raiseDecline) {
      playSfx('cardSnap');
      lastOfficeSig = '';
      if (boundActions.declineOfficeRaise) boundActions.declineOfficeRaise(target.dataset.raiseDecline);
      return;
    }
    if (target.dataset.action === 'toggle-office') {
      officeOpen = !officeOpen;
      renderUI(currentState());
      return;
    }
    if (target.dataset.action === 'minimize-event') {
      eventMinimized = true;
      lastEventSig = '';
      renderUI(currentState());
      return;
    }
    if (target.dataset.action === 'open-events') {
      eventMinimized = false;
      lastEventSig = '';
      renderUI(currentState());
      return;
    }
    if (target.dataset.action === 'start-job') {
      playSfx('cardSnap');
      launchDraft();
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
      lastEventSig = '';
      eventMinimized = false;
      neighborHintCache = { key: '', result: null };
      return;
    }
    if (target.dataset.action === 'retry') {
      resetUiFlow();
      if (boundActions.retryJob) boundActions.retryJob();
      return;
    }
    if (target.dataset.action === 'return-office') {
      resetUiFlow();
      if (boundActions.returnToOffice) boundActions.returnToOffice();
      return;
    }
    if (target.dataset.action === 'start-fresh') {
      resetUiFlow();
      if (boundActions.startFresh) boundActions.startFresh();
    }
  });

  const startSel = rootEl.querySelector('[data-schedule="start"]');
  const endSel = rootEl.querySelector('[data-schedule="end"]');
  const onSchedule = () => {
    let start = Number(startSel.value);
    let end = Number(endSel.value);
    const maxHours = firstNumber(TUNE.maxScheduledHoursPerDay, 14);
    if (end <= start) end = Math.min(shiftEnd(), start + 1);
    if (end - start > maxHours) end = start + maxHours;
    boundActions.setSchedule(start, end);
  };
  if (startSel) startSel.addEventListener('change', onSchedule);
  if (endSel) endSel.addEventListener('change', onSchedule);
}

function beginPlanning(jobId) {
  const state = currentState();
  const job = state && selectJobBoard(state, TUNE).find((entry) => entry.id === jobId);
  if (!job || !job.unlocked) return;
  planningJobId = jobId;
  setupStep = 1;
  draft.financing = FINANCING.CASH;
  draft.permit = null;
  draft.safetyPrep = hasUpgrade(state, 'upg_safety_kit');
  draft.machineIds = defaultMachineIds(job);
  draft.operatorId = (state.crewRoster && state.crewRoster[0] && state.crewRoster[0].id) || null;
  draft.candidateId = null;
  lastSetupSig = '';
  playSfx('cardSnap');
  renderUI(state);
}

function launchDraft() {
  const state = currentState();
  const job = state && selectJobBoard(state, TUNE).find((entry) => entry.id === planningJobId);
  if (!job || !canStartJob(state, job) || !boundActions.launchJob) return;
  boundActions.launchJob({
    jobId: job.id,
    financing: draft.financing,
    permit: draft.permit === PERMIT_STATUS.PERMITTED,
    permitStatus: draft.permit,
    safetyPrep: draft.safetyPrep,
    machineIds: draft.machineIds.slice(),
    operatorId: draft.operatorId,
    candidateId: draft.candidateId,
  });
  const next = currentState();
  if (next && next.jobSetupComplete) {
    planningJobId = null;
    hubOverlay = false;
  }
}

function resetUiFlow() {
  planningJobId = null;
  setupStep = 1;
  officeTab = 'jobs';
  officeOpen = false;
  hubOverlay = false;
  eventMinimized = false;
  lastOfficeSig = '';
  lastSetupSig = '';
  lastEventSig = '';
}

function currentState() {
  return window.__ei && typeof window.__ei.getState === 'function' ? window.__ei.getState() : null;
}

function bindAudioUnlock() {
  if (audioUnlockBound) return;
  audioUnlockBound = true;
  const unlock = () => {
    initAudio();
    syncEngineAudio(currentState());
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('click', unlock);
}

function renderMuteButtons() {
  if (!rootEl) return;
  const muted = isMuted();
  rootEl.querySelectorAll('[data-action="toggle-mute"]').forEach((button) => {
    button.setAttribute('aria-pressed', muted ? 'true' : 'false');
    button.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    button.innerHTML = iconSpeaker(muted);
  });
}

function syncPayoutSfx(state) {
  const mid = Boolean(state.midDrawPaid);
  const won = state.jobStatus === JOB_STATUS.WON;
  if (!payoutPrimed) {
    lastMidDrawPaid = mid;
    lastWon = won;
    payoutPrimed = true;
    return;
  }
  if ((mid && !lastMidDrawPaid) || (won && !lastWon)) playSfx('payout');
  lastMidDrawPaid = mid;
  lastWon = won;
}

function paintOfficeArt() {
  paintSetupArt();
}

function paintSetupArt() {
  if (!rootEl) return;
  rootEl.querySelectorAll('[data-setup-art="pad"]').forEach((host) => {
    const key = 'site-preview-textures';
    if (host.dataset.ready === key) return;
    host.innerHTML = `
      <div class="site-preview" role="img" aria-label="Staked job pad on grass">
        <span class="site-preview-pad" aria-hidden="true"></span>
        <span class="site-preview-grade" aria-hidden="true"></span>
        <span class="site-preview-stake stake-tl" aria-hidden="true"></span>
        <span class="site-preview-stake stake-tr" aria-hidden="true"></span>
        <span class="site-preview-stake stake-bl" aria-hidden="true"></span>
        <span class="site-preview-stake stake-br" aria-hidden="true"></span>
      </div>
    `;
    host.dataset.ready = key;
  });

  rootEl.querySelectorAll('[data-machine-art]').forEach((host) => {
    const id = host.getAttribute('data-machine-art') || 'standardDieselSkid';
    const path = machineSpritePath(id);
    const key = path || `svg:${id}`;
    if (host.dataset.ready === key) return;
    if (path) {
      host.innerHTML = '';
      const img = document.createElement('img');
      img.alt = (TUNE.machines[id] && TUNE.machines[id].name) || 'Machine';
      img.onload = () => {
        host.dataset.ready = key;
      };
      img.onerror = () => {
        const fallback = ASSET_SPRITE_FALLBACKS[id];
        if (fallback && img.src.indexOf(fallback) === -1) {
          img.src = fallback;
          return;
        }
        host.innerHTML = skidSteerSvg(id);
        host.dataset.ready = `svg:${id}`;
      };
      img.src = path;
      host.appendChild(img);
    } else {
      host.innerHTML = skidSteerSvg(id);
      host.dataset.ready = key;
    }
  });

  rootEl.querySelectorAll('[data-portrait]').forEach((host) => {
    const tier = host.getAttribute('data-portrait') || 'intermediate';
    const path = listedArtPath(portraitKeys(tier), PORTRAIT_FALLBACKS[tier] || PORTRAIT_FALLBACKS.intermediate);
    const key = path || `svg:${tier}`;
    if (host.dataset.ready === key) return;
    if (path) {
      host.innerHTML = '';
      const img = document.createElement('img');
      img.alt = `${operatorTierInfo(tier === 'master' ? 'experienced' : tier).label} operator`;
      img.onload = () => {
        host.dataset.ready = key;
      };
      img.onerror = () => {
        host.innerHTML = operatorSvg(tier);
        host.dataset.ready = `svg:${tier}`;
      };
      img.src = path;
      host.appendChild(img);
    } else {
      host.innerHTML = operatorSvg(tier);
      host.dataset.ready = key;
    }
  });
}

function machineSpritePath(id) {
  const spec = TUNE.machines[id];
  if (id === 'miniExcavator' || (spec && spec.machineType === 'miniExcavator')) {
    return listedArtPath(['sprite.miniExcavator'], MACHINE_SPRITE_FALLBACKS.miniExcavator);
  }
  if (id === 'compactDozer' || (spec && spec.machineType === 'compactDozer')) {
    return listedArtPath(['sprite.compactDozer'], MACHINE_SPRITE_FALLBACKS.compactDozer);
  }
  const noise = spec ? spec.noiseTier : id;
  if (noise === 'loudDiesel' || id === 'loudDieselSkid') {
    return listedArtPath(['sprite.skidLoud'], MACHINE_SPRITE_FALLBACKS.loudDieselSkid);
  }
  if (noise === 'electric' || id === 'electricSkid') {
    return listedArtPath(['sprite.skidElectric'], MACHINE_SPRITE_FALLBACKS.electricSkid);
  }
  return listedArtPath(['sprite.skidStandard', 'machine.skidSteer'], MACHINE_SPRITE_FALLBACKS.standardDieselSkid);
}

function loadArtManifest() {
  fetch('art/manifest.json')
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest) => {
      artManifest = manifest;
      lastStagePainted = -1;
      lastOfficeSig = '';
      if (rootEl) {
        const stage = Number(rootEl.querySelector('[data-jobsite="art"]')?.dataset.stage || 0);
        paintJobsite(stage, currentState());
        paintCrewArt();
        paintSetupArt();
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
  host.dataset.stage = String(stage);
  lastStagePainted = stage;
  if (!host.querySelector('canvas')) mountJobsiteCanvas(host);
  syncJobsiteCanvas(state || currentState());
}

function paintCrewArt() {
  if (!rootEl) return;
  const machineHost = rootEl.querySelector('[data-crew="machine-art"]');
  const operatorHost = rootEl.querySelector('[data-crew="operator-art"]');
  const state = currentState();
  const machine = state && state.equipment && state.equipment[0];
  const machineId = (machine && (machine.machineId || machine.noiseTier)) || 'standardDieselSkid';
  const machinePath = machineSpritePath(machineId);
  const assigned = machine ? safeAssigned(state, machine.id) : null;
  const opTier = (assigned && assigned.tier) || 'intermediate';
  const operatorPath = listedArtPath(portraitKeys(opTier), PORTRAIT_FALLBACKS[opTier]);
  paintHostArt(machineHost, machinePath, 'svg-machine', () => skidSteerSvg(machineId), (machine && machine.name) || 'Machine');
  paintHostArt(operatorHost, operatorPath, 'svg-operator', () => operatorSvg(opTier), 'Operator');
}

function paintHostArt(host, path, fallbackKey, fallbackHtml, alt) {
  if (!host) return;
  const key = path || fallbackKey;
  if (host.dataset.ready === key) return;
  if (path) {
    host.innerHTML = '';
    const img = document.createElement('img');
    img.alt = alt;
    img.onload = () => {
      host.dataset.ready = key;
    };
    img.onerror = () => {
      host.innerHTML = fallbackHtml();
      host.dataset.ready = fallbackKey;
    };
    img.src = path;
    host.appendChild(img);
  } else {
    host.innerHTML = fallbackHtml();
    host.dataset.ready = fallbackKey;
  }
}

function listedArtPath(keys, fallback) {
  if (artManifest && artManifest.assets) {
    for (const key of keys) {
      const entry = artManifest.assets[key];
      if (entry && entry.path) return entry.path;
    }
  }
  if (fallback) return fallback;
  return '';
}

function portraitKeys(tier) {
  if (tier === 'beginner') return ['portrait.operatorBeginner'];
  if (tier === 'experienced' || tier === 'master') return ['portrait.operatorExperienced'];
  return ['portrait.operatorIntermediate', 'crew.operator'];
}

function portraitTierForLevel(entry) {
  const hired = entry.hiredTier;
  if (hired === 'beginner' || hired === 'intermediate' || hired === 'experienced') return hired;
  if ((entry.level || 1) >= 3) return 'experienced';
  if ((entry.level || 1) === 2) return 'intermediate';
  return 'beginner';
}

function skidSteerSvg(tier) {
  const body = tier === 'electric' || tier === 'electricSkid' ? '#3d6d78' : tier === 'loudDiesel' || tier === 'loudDieselSkid' ? '#b85a12' : '#d97706';
  return `
    <svg viewBox="0 0 96 64" role="img" aria-label="Machine">
      <rect x="10" y="24" width="70" height="22" rx="4" fill="${body}"/>
      <rect x="22" y="10" width="30" height="18" rx="3" fill="#f59e0b"/>
      <circle cx="26" cy="50" r="9" fill="#1f2933"/>
      <circle cx="66" cy="50" r="9" fill="#1f2933"/>
    </svg>
  `;
}

function operatorSvg(tier) {
  const vest = tier === 'experienced' ? '#c45a0c' : tier === 'beginner' ? '#d4e03a' : '#f59e0b';
  return `
    <svg viewBox="0 0 64 80" role="img" aria-label="Operator">
      <circle cx="32" cy="18" r="12" fill="#f1d2a8"/>
      <rect x="18" y="8" width="28" height="8" rx="3" fill="#f4d35e"/>
      <rect x="16" y="32" width="32" height="28" rx="6" fill="${vest}"/>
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

function iconSpeaker(muted) {
  if (muted) {
    return '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.4 6.1 H5 L8.2 3.4 V12.6 L5 9.9 H2.4 Z" fill="currentColor"/><path d="M10.2 6.1 L13.6 9.9 M13.6 6.1 L10.2 9.9" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  }
  return '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.4 6.1 H5 L8.2 3.4 V12.6 L5 9.9 H2.4 Z" fill="currentColor"/><path d="M10.3 5.4 C11.5 6.4 11.5 9.6 10.3 10.6 M12.1 4 C14 5.7 14 10.3 12.1 12" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
}

function bribeCost() {
  return firstNumber(TUNE.neighborEncounter && TUNE.neighborEncounter.bribeCost, 150);
}

function quietHoursStart() {
  return firstNumber(TUNE.quietHoursStart, 8);
}

function quietHoursEnd() {
  return firstNumber(TUNE.quietHoursEnd, 18);
}

function shiftStart() {
  return firstNumber(TUNE.allowedShiftStart, 5);
}

function shiftEnd() {
  return firstNumber(TUNE.allowedShiftEnd, 21);
}

function speedOptions() {
  return Array.isArray(TUNE.testSpeedMultipliers) && TUNE.testSpeedMultipliers.length
    ? TUNE.testSpeedMultipliers
    : [1, 10, 60];
}

function operatorTierInfo(tier) {
  const key = TUNE.operatorTiers[tier] ? tier : 'intermediate';
  const fromTune = TUNE.operatorTiers[key];
  const risk = key === 'beginner' ? 'High mistake and strike risk' : key === 'experienced' ? 'Low risk' : 'Balanced risk';
  return {
    tier: key,
    label: fromTune.name,
    wage: fromTune.wagePerHr,
    hireCost: fromTune.hireFee,
    speed: fromTune.speedMul,
    risk,
  };
}

function candidateList(state) {
  const pool = Array.isArray(state.candidatePool) ? state.candidatePool : [];
  return pool.map((candidate) => {
    const tier = operatorTierInfo(candidate.tier);
    return {
      ...candidate,
      wage: firstNumber(candidate.wage, tier.wage),
      hireCost: firstNumber(candidate.hireCost, candidate.hireFee, tier.hireCost),
      speedMultiplier: firstNumber(candidate.speedMultiplier, candidate.speedMul, tier.speed),
      tier: candidate.tier || tier.tier,
    };
  });
}

function dailyBurn(state, hours) {
  const machine = state.equipment && state.equipment[0];
  const spec = machine && machine.machineId ? TUNE.machines[machine.machineId] : TUNE.machines.standardDieselSkid;
  const hourly = spec
    ? (machine && machine.owned ? spec.fuelPerHrOwned + spec.wearPerHrOwned : spec.fuelPerHrRented + spec.wearPerHrRented)
    : 11;
  const assigned = machine ? safeAssigned(state, machine.id) : null;
  const wage = assigned && Number.isFinite(assigned.wage) ? assigned.wage : 0;
  return (hourly + wage) * hours;
}

function complaintCue(state, offQuiet) {
  const machine = state.equipment && state.equipment[0];
  const noise = machine && machine.noiseTier;
  if (noise === 'electric' && offQuiet === 0) return 'Complaint risk: near zero with silent electric in daytime hours.';
  if (offQuiet === 0 && noise !== 'loudDiesel') return 'Complaint risk: low while hours stay inside quiet hours.';
  if (noise === 'loudDiesel' && offQuiet > 0) return 'Complaint risk: high. Loud equipment and off-hour work raise neighbor trouble.';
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

function totalHoursBanked(state, job) {
  const phases = (job && job.phases) || TUNE.phases || [];
  let total = 0;
  const index = Number.isFinite(state.phaseIndex) ? state.phaseIndex : 0;
  for (let i = 0; i < index && i < phases.length; i += 1) {
    total += phases[i].machineHours || 0;
  }
  total += Number.isFinite(state.phaseHoursBanked) ? state.phaseHoursBanked : 0;
  if (state.jobStatus === JOB_STATUS.WON) return firstNumber(job && job.totalMachineHours, 44);
  return total;
}

function safePhase(state) {
  try {
    return getCurrentPhase(state, TUNE);
  } catch {
    const phases = getJobPhases(state, TUNE);
    return phases[state.phaseIndex] || null;
  }
}

function safePadStage(state) {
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
  const type = (machine && machine.type) || TUNE.startingMachineType || 'skidSteer';
  const hours = operator.skillHoursByMachine && Number.isFinite(operator.skillHoursByMachine[type])
    ? operator.skillHoursByMachine[type]
    : operator.totalMachineHrs || 0;
  const level = crewLevelFromHours(operator.totalMachineHrs || hours, TUNE);
  return `Lv ${level.level} ${level.title} (${formatHours(hours)} hrs)`;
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
  'financeFee',
  'creditPrincipal',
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
  financeFee: 'Credit line fee',
  creditPrincipal: 'Credit line principal',
};

function ledgerValue(ledger, key) {
  return ledger && Number.isFinite(ledger[key]) ? ledger[key] : 0;
}

function ledgerCosts(ledger) {
  return LEDGER_COST_KEYS.reduce((sum, key) => sum + ledgerValue(ledger, key), 0);
}

function jobLedger(state) {
  if (state.jobStatus === 'failed' && state.jobAutopsy && state.jobAutopsy.ledger) {
    return state.jobAutopsy.ledger;
  }
  if (state.jobStatus === 'won' && state.winSummary && state.winSummary.ledger) {
    return state.winSummary.ledger;
  }
  if (state.jobStatus === 'won' && state.lastJobAutopsy && state.lastJobAutopsy.ledger) {
    return state.lastJobAutopsy.ledger;
  }
  if (state.jobAutopsy && state.jobAutopsy.ledger) return state.jobAutopsy.ledger;
  if (state.winSummary && state.winSummary.ledger) return state.winSummary.ledger;
  if (state.lastJobAutopsy && state.lastJobAutopsy.ledger) return state.lastJobAutopsy.ledger;
  return state.ledger || {};
}

function winSummary(state) {
  const autopsy = state.lastJobAutopsy || {};
  const ledger = jobLedger(state);
  const payout = ledgerValue(ledger, 'draws') + ledgerValue(ledger, 'finalPayout');
  const bonus = ledgerValue(ledger, 'onTimeBonus');
  const costs = ledgerCosts(ledger);
  const profit = firstNumber(autopsy.netProfit, payout + bonus - costs);
  const principal = ledgerValue(ledger, 'creditPrincipal') || firstNumber(state.creditPrincipal, 0);
  const fee = ledgerValue(ledger, 'financeFee') || firstNumber(state.creditFee, 0);
  const creditText = principal > 0
    ? `${formatCash(principal)} principal + ${formatCash(fee)} fee`
    : 'None';
  const operator = (state.operators || []).find((op) => !op.quitFlag) || (state.operators || [])[0] || null;
  const xpHours = operator && Number.isFinite(operator.hoursLogged) ? operator.hoursLogged : state.scheduledHoursLogged || 0;
  const roster = (state.crewRoster || []).find((entry) => operator && entry.id === operator.id);
  const afterHours = roster ? roster.totalMachineHrs || 0 : xpHours;
  const beforeHours = Math.max(0, afterHours - xpHours);
  const beforeLevel = crewLevelFromHours(beforeHours, TUNE);
  const afterLevel = crewLevelFromHours(afterHours, TUNE);
  const historyCount = (state.jobHistory || []).length;
  let tierUnlock = '';
  if (historyCount === 2) tierUnlock = 'Tier 2 Unlocked';
  if (historyCount >= 4 && hasUpgrade(state, 'upg_commercial_bond') && (state.unlockedTier || 1) >= 3) {
    tierUnlock = 'Tier 3 Unlocked';
  }
  const ledgerRows = LEDGER_COST_KEYS
    .filter((key) => Math.round(ledgerValue(ledger, key)) > 0)
    .map((key) => ({ label: LEDGER_COST_LABELS[key], amount: ledgerValue(ledger, key) }));
  return {
    jobName: autopsy.jobName || getActiveJob(state, TUNE).shortName || getActiveJob(state, TUNE).name,
    payout,
    bonus,
    costs,
    profit,
    creditText,
    xpText: `${formatHours(xpHours)} hrs`,
    leveledUp: afterLevel.level > beforeLevel.level,
    level: afterLevel.level,
    levelTitle: afterLevel.title,
    tierUnlock,
    ledgerRows,
  };
}

function autopsySummary(state) {
  const raw = state.jobAutopsy || state.autopsy || {};
  const ledger = jobLedger(state);
  const costLines = Array.isArray(raw.costLines) && raw.costLines.length > 0
    ? raw.costLines
    : hitsFromLedger(ledger, false);
  const topHits = costLines.map((hit) => ({
    label: hit.label || hit.name || LEDGER_COST_LABELS[hit.key] || 'Cost hit',
    amount: firstNumber(hit.amount, hit.cost, ledgerValue(ledger, hit.key), 0),
  }));
  const listedTotal = topHits.reduce((sum, hit) => sum + (Number(hit.amount) || 0), 0);
  const totalCosts = Number.isFinite(raw.totalCosts) ? raw.totalCosts : listedTotal;
  return {
    reason: formatAutopsyHeadline(raw.reason, topHits[0] && topHits[0].label),
    topHits,
    totalCosts: Math.abs(totalCosts - listedTotal) < 0.51 ? listedTotal : totalCosts,
  };
}

function formatAutopsyHeadline(reason, topLabel) {
  const text = String(reason || '').trim();
  if (text && /[.!?]$/.test(text) && text.split(/\s+/).length >= 4) return text;
  const label = text || topLabel || 'Job costs';
  return `${label} drained the last of your cash.`;
}

function hitsFromLedger(ledger, limitTop) {
  const rows = LEDGER_COST_KEYS
    .filter((key) => Math.round(ledgerValue(ledger, key)) > 0)
    .map((key) => ({ key, label: LEDGER_COST_LABELS[key], amount: ledgerValue(ledger, key) }))
    .sort((a, b) => b.amount - a.amount);
  return limitTop === false ? rows : rows.slice(0, 5);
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

function firstNumber(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }
  return 0;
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

void lastStagePainted;
void lastSetupSig;
void PERMIT_STATUS;
