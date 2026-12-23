/**
 * App boot: load or start a job, catch up offline time, run the tick loop,
 * mount the UI, and persist on every state change plus page hide.
 *
 * UI actions call Gameplay Engineer helpers when they exist. Until issues
 * #3 and #9 land, missing helpers fall back to local state mutation so the
 * phone UI stays playable and every action still saves.
 */

import { TUNE } from './tune.js';
import {
  JOB_STATUS,
  PERMIT_STATUS,
  RAISE_STATUS,
  cloneState,
  createInitialState,
} from './state.js';
import {
  loadState,
  saveState,
  clearSave,
  computeOfflineElapsedMs,
} from './save.js';
import * as Sim from './sim.js';
import * as Office from './office.js';
import { mountUI, renderUI } from './ui.js';

const TICK_MS = 200;

/** @type {import('./state.js').GameState} */
let state = createInitialState();
let lastLoopAt = 0;
let loopHandle = 0;
let lastOfflineElapsedMs = 0;

const FALLBACK_PERMIT_COST = 250;
const FALLBACK_SAFETY_COST = 75;
const FALLBACK_ELECTRIC_UPFRONT = 350;
const FALLBACK_BRIBE_COST = 150;
const FALLBACK_HIRE = {
  beginner: { wage: 16, hireCost: 100, speed: 0.85, name: 'Luis Ortega' },
  intermediate: { wage: 20, hireCost: 200, speed: 1.0, name: 'Hank Briggs' },
  experienced: { wage: 25, hireCost: 400, speed: 1.15, name: 'Wes Harlan' },
};

const actions = {
  setSchedule(startHour, endHour) {
    commit(callSim('setSchedule', [state, startHour, endHour, TUNE], () =>
      fallbackSetSchedule(state, startHour, endHour),
    ));
  },
  choosePermit(permitStatus) {
    commit(applyPermitChoice(state, permitStatus));
  },
  setAwayPolicy(awayPolicy) {
    commit(callSim('setAwayPolicy', [state, awayPolicy, TUNE], () => {
      const next = cloneState(state);
      next.awayPolicy = awayPolicy;
      return next;
    }));
  },
  assignOperator(equipmentId, operatorId) {
    commit(callSim('assignOperator', [state, equipmentId, operatorId, TUNE], () =>
      fallbackAssign(state, equipmentId, operatorId),
    ));
  },
  resolveInboxItem(inboxItemId, choiceId) {
    commit(applyInboxChoice(state, inboxItemId, choiceId));
  },
  setSpeed(speedMultiplier) {
    commit(callSim('setSpeed', [state, speedMultiplier, TUNE], () => {
      const next = cloneState(state);
      next.speedMultiplier = speedMultiplier;
      return next;
    }));
  },
  hireOperator(candidateId) {
    commit(applyHire(state, candidateId));
  },
  retryJob() {
    commit(Office.retryJobFromOffice(state, TUNE, Math.random));
  },
  returnToOffice() {
    commit(applyReturnToOffice(state));
  },
  startFresh() {
    commit(Office.newCompany(TUNE, Math.random));
  },
  logSiteCheck() {
    if (typeof Sim.logSiteCheck === 'function') {
      commit(Sim.logSiteCheck(state, TUNE));
    }
  },
  setSiteSafety(enabled) {
    commit(applySiteSafety(state, Boolean(enabled)));
  },
  setMachineTier(tierId) {
    commit(applyMachineTier(state, tierId));
  },
  startJob() {
    commit(applyStartJob(state));
  },
  launchJob(options) {
    const pooled = ensurePool(state);
    commit(Office.launchJob(pooled, options || {}, TUNE, Math.random));
  },
  purchaseMachine(machineId) {
    commit(Office.purchaseMachine(state, machineId, TUNE));
  },
  purchaseUpgrade(upgradeId) {
    commit(Office.purchaseUpgrade(state, upgradeId, TUNE));
  },
  approveOfficeRaise(operatorId) {
    commit(Office.approveOfficeRaise(state, operatorId, TUNE));
  },
  declineOfficeRaise(operatorId) {
    commit(Office.declineOfficeRaise(state, operatorId, TUNE, Math.random));
  },
  hireRosterOperator(candidateId) {
    commit(Office.hireRosterOperator(state, candidateId, TUNE));
  },
  refreshCandidatePool() {
    commit(Office.refreshCandidatePool(state, TUNE, Math.random));
  },
  ensureCandidatePool() {
    const next = ensurePool(state);
    if (next !== state) commit(next);
  },
};

function persist() {
  state.lastTickAt = Date.now();
  saveState(state);
}

/**
 * @param {import('./state.js').GameState} next
 */
function commit(next) {
  state = next;
  persist();
  renderUI(state);
}

/**
 * @param {string} name
 * @param {unknown[]} args
 * @param {() => import('./state.js').GameState} fallback
 */
function callSim(name, args, fallback) {
  const fn = Sim[name];
  if (typeof fn === 'function') {
    try {
      const result = fn(...args);
      if (result && typeof result === 'object') return result;
    } catch {
      return fallback();
    }
  }
  return fallback();
}

function permitCost() {
  return firstNumber(
    TUNE.PERMIT_COST,
    TUNE.permitCost,
    FALLBACK_PERMIT_COST,
  );
}

function safetyCost() {
  return firstNumber(
    TUNE.inspection && TUNE.inspection.safetyPrepCost,
    TUNE.SAFETY_PREP_COST,
    TUNE.SITE_SAFETY_SETUP_COST,
    FALLBACK_SAFETY_COST,
  );
}

function bribeCost() {
  return firstNumber(
    TUNE.neighborEncounter && TUNE.neighborEncounter.bribeCost,
    TUNE.NEIGHBOR_BRIBE_COST,
    TUNE.NEIGHBOR_PAYOFF_COST,
    FALLBACK_BRIBE_COST,
  );
}

function electricUpfront() {
  const tiers = TUNE.machineNoiseTiers || TUNE.MACHINE_NOISE_TIERS || {};
  const electric = tiers.electric || tiers.silentElectric || {};
  return firstNumber(electric.upfrontCost, TUNE.ELECTRIC_UPFRONT_COST, FALLBACK_ELECTRIC_UPFRONT);
}

function firstNumber(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function fallbackSetSchedule(current, startHour, endHour) {
  const next = cloneState(current);
  const minH = firstNumber(TUNE.ALLOWED_SHIFT_START, 5);
  const maxH = firstNumber(TUNE.ALLOWED_SHIFT_END, 21);
  const maxLen = firstNumber(TUNE.MAX_SCHEDULED_HOURS_PER_DAY, 14);
  const start = clampHour(startHour, minH, maxH);
  const end = clampHour(endHour, minH, maxH);
  if (end <= start) return next;
  if (end - start > maxLen) return next;
  next.schedule = { startHour: start, endHour: end };
  return next;
}

function fallbackAssign(current, equipmentId, operatorId) {
  const next = cloneState(current);
  const machine = next.equipment.find((item) => item.id === equipmentId);
  if (!machine) return next;
  if (operatorId !== null && !next.operators.some((op) => op.id === operatorId && !op.quitFlag)) {
    return next;
  }
  machine.assignedOperatorId = operatorId;
  if (operatorId) next.activeOperatorId = operatorId;
  return next;
}

function isOfficeSetup(current) {
  return current.jobStatus === JOB_STATUS.RUNNING && current.jobSetupComplete !== true;
}

function applyPermitChoice(current, permitStatus) {
  if (
    permitStatus !== PERMIT_STATUS.PERMITTED &&
    permitStatus !== PERMIT_STATUS.UNPERMITTED
  ) {
    return current;
  }
  if (!isOfficeSetup(current)) return current;
  const next = cloneState(current);
  next.permitStatus = permitStatus;
  next.hasPermit = permitStatus === PERMIT_STATUS.PERMITTED;
  return next;
}

function applySiteSafety(current, enabled) {
  if (!isOfficeSetup(current)) return current;
  const next = cloneState(current);
  next.safetyPrep = Boolean(enabled);
  return next;
}

function applyMachineTier(current, tierId) {
  const allowed = ['loudDiesel', 'standardDiesel', 'electric', 'silentElectric'];
  if (!allowed.includes(tierId)) return current;
  if (!isOfficeSetup(current)) return current;
  const normalized = tierId === 'silentElectric' ? 'electric' : tierId;
  const next = cloneState(current);
  next.machineTier = normalized;
  if (next.equipment && next.equipment[0]) {
    next.equipment[0].tier = normalized;
    next.equipment[0].noiseTier = normalized;
  }
  return next;
}

function ensurePool(current) {
  if (Array.isArray(current.candidatePool) && current.candidatePool.length > 0) {
    return current;
  }
  const next = cloneState(current);
  if (typeof Sim.generateCandidatePool === 'function') {
    next.candidatePool = Sim.generateCandidatePool(
      TUNE,
      Math.random,
      Number.isFinite(next.candidatePoolGeneration) ? next.candidatePoolGeneration : 0,
    );
  }
  if (Array.isArray(next.candidatePool) && next.candidatePool.length > 0) return next;
  next.candidatePool = buildFallbackPool();
  return next;
}

function buildFallbackPool() {
  const tiers = TUNE.OPERATOR_TIERS || TUNE.operatorTiers || TUNE.HIRE_TIERS || {};
  return ['beginner', 'intermediate', 'experienced'].map((tier) => {
    const fromTune = tiers[tier] || {};
    const fallback = FALLBACK_HIRE[tier];
    const wage = firstNumber(fromTune.wage, fromTune.wagePerHr, fromTune.hourlyWage, fallback.wage);
    const hireCost = firstNumber(fromTune.hireCost, fromTune.hireFee, fromTune.upfront, fallback.hireCost);
    const speed = firstNumber(fromTune.speed, fromTune.speedMul, fromTune.speedMultiplier, fallback.speed);
    return {
      id: `cand-${tier}`,
      name: fromTune.name || fallback.name,
      wage,
      hireCost,
      speedMultiplier: speed,
      tier,
      skillHoursByMachine: { [TUNE.STARTING_MACHINE_TYPE || 'skidSteer']: tier === 'experienced' ? 50 : tier === 'intermediate' ? 20 : 0 },
    };
  });
}

function applyHire(current, candidateId) {
  const pooled = ensurePool(current);
  const candidate = (pooled.candidatePool || []).find((entry) => entry.id === candidateId);
  if (!candidate) return pooled;

  if (isOfficeSetup(pooled)) {
    const next = cloneState(pooled);
    next.pendingHireId = candidate.id;
    next.activeOperatorId = candidate.id;
    if (next.equipment && next.equipment[0]) {
      next.equipment[0].assignedOperatorId = null;
    }
    return next;
  }

  return callSim('hireOperator', [pooled, candidateId, TUNE], () => cloneState(pooled));
}

function applyStartJob(current) {
  if (!isOfficeSetup(current)) return current;
  if (
    current.permitStatus !== PERMIT_STATUS.PERMITTED &&
    current.permitStatus !== PERMIT_STATUS.UNPERMITTED
  ) {
    return current;
  }
  const candidateId = current.pendingHireId || current.activeOperatorId;
  const candidate = (current.candidatePool || []).find((entry) => entry.id === candidateId);
  if (!candidate) return current;

  const noiseTier = current.machineTier
    || (current.equipment && current.equipment[0] && current.equipment[0].noiseTier)
    || 'standardDiesel';
  let next = callSim(
    'setupJob',
    [
      current,
      {
        permit: current.permitStatus === PERMIT_STATUS.PERMITTED,
        safetyPrep: Boolean(current.safetyPrep),
        noiseTier,
        candidateId: candidate.id,
      },
      TUNE,
    ],
    () => cloneState(current),
  );
  next = cloneState(next);
  next.pendingHireId = null;
  next.pendingPermitFee = 0;
  next.pendingSafetyFee = 0;
  next.pendingMachineFee = 0;
  next.pendingHireFee = 0;
  next.machineTier = noiseTier === 'silentElectric' ? 'electric' : noiseTier;
  if (next.jobSetupComplete) {
    next.eventLog = [
      ...(next.eventLog || []),
      {
        id: `job-start-${Date.now()}`,
        at: Date.now(),
        day: next.day,
        type: 'jobStart',
        message: 'Job 01 started. Oak Creek House Pad is open for work.',
      },
    ];
  }
  return next;
}

function applyInboxChoice(current, inboxItemId, choiceId) {
  const item = (current.siteInbox || []).find((entry) => entry.id === inboxItemId);
  const beforeCash = current.cash;
  let next = callSim('resolveInboxItem', [current, inboxItemId, choiceId, TUNE], () => cloneState(current));
  next = cloneState(next);
  next.siteInbox = (next.siteInbox || []).filter((entry) => entry.id !== inboxItemId);
  if (!item) return next;

  const alreadyLogged = (next.eventLog || []).some((entry) =>
    String(entry.message || '').includes(choiceId) && entry.type === item.type,
  );
  if (next.cash === beforeCash) {
    if (item.type === 'neighbor' && (choiceId === 'bribe' || choiceId === 'tryBribe')) {
      next.cash -= bribeCost();
    }
    if (item.type === 'raise' && (choiceId === 'accept' || choiceId === 'grant')) {
      const op = next.operators.find((entry) => entry.id === next.activeOperatorId);
      if (op) {
        op.wage += firstNumber(TUNE.OPERATOR_RAISE_AMOUNT, 2);
        op.raiseStatus = RAISE_STATUS.GRANTED;
      }
    }
    if (item.type === 'raise' && (choiceId === 'decline' || choiceId === 'refuse')) {
      const op = next.operators.find((entry) => entry.id === next.activeOperatorId);
      if (op) op.raiseStatus = RAISE_STATUS.REFUSED;
    }
    if ((item.type === 'stopWork' || item.type === 'inspector') && (choiceId === 'pay' || choiceId === 'payFine')) {
      const fine = firstNumber(TUNE.UNPERMITTED_STOP_WORK_FINE, 1000)
        + firstNumber(TUNE.UNPERMITTED_FORCED_PERMIT_COST, permitCost());
      next.cash -= fine;
      next.permitStatus = PERMIT_STATUS.PERMITTED;
      next.permitFeePaid = true;
    }
  }

  if (!alreadyLogged) {
    next.eventLog = [
      ...(next.eventLog || []),
      {
        id: `inbox-${Date.now()}`,
        at: Date.now(),
        day: next.day,
        type: item.type,
        message: `Resolved ${item.title} with ${labelForChoice(item, choiceId)}.`,
      },
    ];
  }

  if (next.cash <= firstNumber(TUNE.neighborEncounter && TUNE.neighborEncounter.bankruptcyThreshold, 0)
    && next.jobStatus === JOB_STATUS.RUNNING
    && next.jobSetupComplete) {
    next.jobStatus = JOB_STATUS.FAILED;
    next.jobAutopsy = next.jobAutopsy || {
      reason: 'Cash hit $0 or below after a site cost.',
      topCostHits: [{ label: item.title, amount: Math.max(0, beforeCash - next.cash) }],
    };
  }
  return next;
}

function labelForChoice(item, choiceId) {
  const match = (item.choices || []).find((choice) => choice.id === choiceId);
  return match ? match.label : choiceId;
}

function applyReturnToOffice(current) {
  if (current.jobStatus === JOB_STATUS.FAILED) {
    return ensurePool(Office.retryJobFromOffice(current, TUNE, Math.random));
  }
  return ensurePool(Office.returnToOffice(current, TUNE, Math.random));
}

function boot() {
  const loaded = loadState(TUNE);
  if (loaded) {
    const elapsed = computeOfflineElapsedMs(loaded.lastTickAt, Date.now(), TUNE);
    lastOfflineElapsedMs = elapsed;
    state = callSim('catchUpOffline', [loaded, elapsed, TUNE], () => loaded);
  } else {
    state = createInitialState(Date.now(), TUNE);
  }
  if (!state.machineTier) {
    state.machineTier = (state.equipment && state.equipment[0] && state.equipment[0].noiseTier) || 'standardDiesel';
  }
  if (typeof state.safetyPrep !== 'boolean') state.safetyPrep = false;
  if (!state.jobSetupComplete) {
    state = ensurePool(state);
  } else if (
    state.jobStatus === JOB_STATUS.RUNNING &&
    !(state.operators || []).some((op) => !op.quitFlag)
  ) {
    state = ensurePool(state);
  }
  persist();

  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Missing #app root element');
  }
  mountUI(root, state, actions);

  lastLoopAt = performance.now();
  loopHandle = window.setInterval(onTick, TICK_MS);

  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', onVisibility);
}

function onTick() {
  const now = performance.now();
  const delta = Math.max(0, now - lastLoopAt);
  lastLoopAt = now;
  if (state.jobStatus !== JOB_STATUS.RUNNING || !state.jobSetupComplete) {
    persist();
    renderUI(state);
    return;
  }
  state = callSim('tick', [state, delta * state.speedMultiplier, TUNE], () => state);
  if (!(state.operators || []).some((op) => !op.quitFlag)) {
    state = ensurePool(state);
  }
  persist();
  renderUI(state);
}

function onHide() {
  persist();
}

function onVisibility() {
  if (document.visibilityState === 'hidden') {
    persist();
    return;
  }
  if (document.visibilityState === 'visible') {
    const elapsed = computeOfflineElapsedMs(state.lastTickAt, Date.now(), TUNE);
    lastOfflineElapsedMs = elapsed;
    if (elapsed > 0) {
      state = callSim('catchUpOffline', [state, elapsed, TUNE], () => state);
      persist();
      renderUI(state);
    }
    lastLoopAt = performance.now();
  }
}

function clampHour(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

window.__ei = {
  getState: () => state,
  setState(next) {
    commit(next);
  },
  save: persist,
  load: () => loadState(TUNE),
  clearSave,
  computeOfflineElapsedMs,
  getLastOfflineElapsedMs: () => lastOfflineElapsedMs,
  TUNE,
  actions,
  office: Office,
  Office,
};

boot();

void loopHandle;
