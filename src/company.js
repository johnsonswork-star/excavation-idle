/**
 * Persistent company helpers: upgrades, snapshots, settlement, and unlocks.
 * Gameplay numbers come from TUNE.
 */

import { TUNE } from './tune.js';
import {
  FINANCING,
  JOB_STATUS,
  SCREEN,
  cloneState,
  crewLevelFromHours,
  emptyDayFlags,
  emptyLedger,
  generateCandidatePool,
  getActiveJob,
  rosterFromOperator,
} from './state.js';

/**
 * @param {object} state
 * @param {string} upgradeId
 * @returns {boolean}
 */
export function hasUpgrade(state, upgradeId) {
  return Array.isArray(state.officeUpgrades) && state.officeUpgrades.includes(upgradeId);
}

/**
 * Completed job count from history.
 * @param {object} state
 * @returns {number}
 */
export function completedJobCount(state) {
  return Array.isArray(state.jobHistory) ? state.jobHistory.length : 0;
}

/**
 * Highest unlocked board tier.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {1|2|3}
 */
export function computeUnlockedTier(state, tune = TUNE) {
  const done = completedJobCount(state);
  if (done >= 4 && hasUpgrade(state, tune.financing.tier3RequiresUpgrade)) return 3;
  if (done >= 2) return 2;
  return 1;
}

/**
 * Whether a job is currently unlocked and repeatable.
 * @param {object} state
 * @param {object} job
 * @param {typeof TUNE} [tune]
 * @returns {boolean}
 */
export function isJobUnlocked(state, job, tune = TUNE) {
  if (!job) return false;
  if (completedJobCount(state) < (job.unlockCompletedJobs || 0)) return false;
  if (job.requiresUpgrade && !hasUpgrade(state, job.requiresUpgrade)) return false;
  void tune;
  return true;
}

/**
 * Credit line cap for a job tier.
 * @param {object} state
 * @param {number} tier
 * @param {typeof TUNE} [tune]
 * @returns {number}
 */
export function creditCapForTier(state, tier, tune = TUNE) {
  const caps = tune.financing.capsByTier || {};
  if (tier >= 3) {
    if (!hasUpgrade(state, tune.financing.tier3RequiresUpgrade)) return 0;
    return caps[3] || tune.officeUpgrades.upg_commercial_bond.creditCap;
  }
  return caps[tier] || 0;
}

/**
 * Credit is available after one completed job, or when cash cannot cover upfront.
 * @param {object} state
 * @param {number} minUpfrontCost
 * @param {typeof TUNE} [tune]
 * @returns {boolean}
 */
export function isCreditAvailable(state, minUpfrontCost = 0, tune = TUNE) {
  if (completedJobCount(state) >= tune.financing.unlockAfterCompletedJobs) return true;
  const cash = Number.isFinite(state.companyCash) ? state.companyCash : state.cash;
  return cash < minUpfrontCost;
}

/**
 * Permit cost after the Permit Runner upgrade.
 * @param {object} state
 * @param {object} job
 * @param {typeof TUNE} [tune]
 * @returns {number}
 */
export function effectivePermitCost(state, job, tune = TUNE) {
  const base = job && Number.isFinite(job.permitCost) ? job.permitCost : tune.permitCost;
  if (!hasUpgrade(state, 'upg_permit_runner')) return base;
  return Math.round(base * tune.officeUpgrades.upg_permit_runner.permitCostMul);
}

/**
 * Capture a serialized pre-job snapshot for Retry Job.
 * @param {object} state
 * @returns {object}
 */
export function capturePreJobSnapshot(state) {
  const next = cloneState(state);
  const snap = cloneState(state);
  snap.preJobSnapshot = null;
  next.preJobSnapshot = JSON.stringify(snap);
  next.preJobCash = Number.isFinite(state.companyCash) ? state.companyCash : state.cash;
  return next;
}

/**
 * Restore the pre-job snapshot, or a starter company when cash was already gone.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object|null}
 */
export function restorePreJobSnapshot(state, tune = TUNE, rng = Math.random) {
  if (!state || !state.preJobSnapshot) return null;
  const preCash = Number.isFinite(state.preJobCash) ? state.preJobCash : 0;
  if (preCash <= tune.neighborEncounter.bankruptcyThreshold) return null;
  try {
    const parsed = JSON.parse(state.preJobSnapshot);
    if (!parsed || typeof parsed !== 'object') return null;
    parsed.jobStatus = JOB_STATUS.RUNNING;
    parsed.jobSetupComplete = false;
    parsed.jobAutopsy = null;
    parsed.winSummary = null;
    parsed.screen = SCREEN.OFFICE;
    parsed.officeLaunch = false;
    parsed.settledJob = false;
    parsed.paused = false;
    parsed.siteInbox = [];
    parsed.pendingNeighbor = null;
    parsed.pendingStopWork = false;
    parsed.preJobSnapshot = state.preJobSnapshot;
    parsed.preJobCash = state.preJobCash;
    if (!Array.isArray(parsed.candidatePool) || parsed.candidatePool.length === 0) {
      parsed.candidatePool = generateCandidatePool(tune, rng, parsed.candidatePoolGeneration || 0);
    }
    void rng;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Record a finished job, repay credit, award XP, and refresh office unlocks.
 * Safe to call more than once for the same win.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function settleCompanyAfterJob(state, tune = TUNE, rng = Math.random) {
  const next = cloneState(state);
  if (next.settledJob) return next;
  if (next.jobStatus !== JOB_STATUS.WON) return next;

  repayCreditLine(next, tune);

  const job = getActiveJob(next, tune);
  const operator = (next.operators || []).find((op) => !op.quitFlag) || (next.operators || [])[0] || null;
  const hours = operator
    ? Number.isFinite(operator.hoursLogged)
      ? operator.hoursLogged
      : next.scheduledHoursLogged || 0
    : next.scheduledHoursLogged || 0;

  if (operator) {
    upsertRosterAfterJob(next, operator, hours, tune);
  }

  const gross =
    (next.ledger.draws || 0) + (next.ledger.finalPayout || 0) + (next.ledger.onTimeBonus || 0);
  const totalCosts = sumJobCosts(next);
  const record = {
    jobId: job.id,
    jobName: job.name,
    tier: job.tier,
    completedAt: new Date().toISOString(),
    daysTaken: next.day,
    targetDays: job.targetDays,
    onTimeBonusEarned: (next.ledger.onTimeBonus || 0) > 0,
    grossPayout: gross,
    totalCosts,
    netProfit: gross - totalCosts,
    operatorName: operator ? operator.name : 'Unassigned',
    operatorLevel: operator
      ? crewLevelFromHours(
          ((next.crewRoster || []).find((entry) => entry.id === operator.id) || {}).totalMachineHrs ||
            hours,
          tune,
        ).level
      : 1,
    machineIds: (next.equipment || []).map((machine) => machine.machineId || machine.noiseTier || machine.type),
    finesPaid:
      (next.ledger.noiseFines || 0) +
      (next.ledger.vipFines || 0) +
      (next.ledger.unpermittedFines || 0) +
      (next.ledger.safetyFines || 0),
    strikesCount:
      ((next.ledger.utilityWater || 0) > 0 ? 1 : 0) + ((next.ledger.utilityElectric || 0) > 0 ? 1 : 0),
    cleanRun: false,
  };
  record.cleanRun = record.finesPaid === 0 && record.strikesCount === 0;
  next.jobHistory = [record, ...(next.jobHistory || [])];
  next.unlockedTier = computeUnlockedTier(next, tune);
  next.companyCash = next.cash;
  next.lastJobAutopsy = {
    ...record,
    ledger: { ...next.ledger },
    cash: next.cash,
  };
  next.settledJob = true;
  refreshOfficePool(next, tune, rng);
  return next;
}

/**
 * Reset job runtime fields and return to The Office with company progress kept.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function resetJobRuntimeForOffice(state, tune = TUNE, rng = Math.random) {
  const next = cloneState(state);
  const cash = Number.isFinite(next.companyCash) ? next.companyCash : next.cash;
  next.cash = cash;
  next.companyCash = cash;
  next.day = 1;
  next.inGameHour = tune.baselineScheduleStart;
  next.schedule = {
    startHour: tune.baselineScheduleStart,
    endHour: tune.baselineScheduleEnd,
  };
  next.permitStatus = 'undecided';
  next.hasPermit = false;
  next.safetyPrep = hasUpgrade(next, 'upg_safety_kit');
  next.jobSetupComplete = false;
  next.proximity = tune.defaultProximity;
  next.phaseIndex = 0;
  next.phaseHoursBanked = 0;
  next.totalMachineHoursBanked = 0;
  next.scheduledHoursLogged = 0;
  next.jobStatus = JOB_STATUS.RUNNING;
  next.jobAutopsy = null;
  next.winSummary = null;
  next.midDrawPaid = false;
  next.finalPayoutPaid = false;
  next.paidDrawPhases = [];
  next.siteInbox = [];
  next.pendingNeighbor = null;
  next.pendingRaiseOperatorId = null;
  next.pendingStopWork = false;
  next.dayFlags = emptyDayFlags();
  next.ledger = emptyLedger();
  next.paused = false;
  next.neighborEscalation = 0;
  next.screen = SCREEN.OFFICE;
  next.officeLaunch = false;
  next.settledJob = false;
  next.financingMode = FINANCING.CASH;
  next.creditPrincipal = 0;
  next.creditFee = 0;
  next.creditRepaid = false;
  next.activeJobId = tune.defaultJobId;
  next.jobId = tune.jobId;
  next.operators = (next.crewRoster || []).map((entry) => operatorFromRoster(entry, tune));
  next.activeOperatorId = null;
  next.equipment = [
    {
      id: tune.startingMachineId,
      type: tune.startingMachineType,
      name: tune.startingMachineName,
      noiseTier: tune.defaultNoiseTier,
      assignedOperatorId: null,
    },
  ];
  next.assignedMachineIds = [];
  next.assignedRosterIds = [];
  refreshOfficePool(next, tune, rng);
  return next;
}

/**
 * Office summary strip derived from jobHistory.
 * @param {object} state
 * @returns {object}
 */
export function officeSummary(state) {
  const history = Array.isArray(state.jobHistory) ? state.jobHistory : [];
  const profits = history.map((entry) => entry.netProfit || 0);
  return {
    totalJobsCompleted: history.length,
    lifetimeNetProfit: profits.reduce((sum, value) => sum + value, 0),
    bestSingleJobProfit: profits.length ? Math.max(...profits) : 0,
    cleanRunCount: history.filter((entry) => entry.cleanRun).length,
  };
}

function repayCreditLine(state, tune) {
  if (state.creditRepaid) return;
  const principal = Number.isFinite(state.creditPrincipal) ? state.creditPrincipal : 0;
  if (principal <= 0) {
    state.creditRepaid = true;
    return;
  }
  const fee = Number.isFinite(state.creditFee)
    ? state.creditFee
    : Math.round(principal * tune.financing.feeRate);
  state.cash -= principal + fee;
  state.ledger.creditPrincipal = (state.ledger.creditPrincipal || 0) + principal;
  state.ledger.financeFee = (state.ledger.financeFee || 0) + fee;
  state.creditRepaid = true;
}

function upsertRosterAfterJob(state, operator, hours, tune) {
  const roster = Array.isArray(state.crewRoster) ? [...state.crewRoster] : [];
  const existing = roster.find((entry) => entry.id === operator.id);
  const beforeHours = existing ? existing.totalMachineHrs || 0 : 0;
  const afterHours = beforeHours + Math.max(0, hours);
  const beforeLevel = crewLevelFromHours(beforeHours, tune);
  const afterLevel = crewLevelFromHours(afterHours, tune);
  const record = rosterFromOperator(
    {
      ...operator,
      totalMachineHrs: afterHours,
      wage: existing ? existing.wage : operator.wage,
      moraleBoostNextJob: false,
    },
    tune,
  );
  record.totalMachineHrs = afterHours;
  record.level = afterLevel.level;
  record.title = afterLevel.title;
  record.wage = existing ? existing.wage : operator.wage;
  record.hoursAtLastRaiseAsk = existing ? existing.hoursAtLastRaiseAsk || 0 : 0;

  const leveledUp = afterLevel.level > beforeLevel.level;
  const maxLevel = tune.crewProgression.levels[tune.crewProgression.levels.length - 1];
  const hoursSinceAsk = afterHours - (record.hoursAtLastRaiseAsk || 0);
  const postMaxAsk =
    afterLevel.level >= maxLevel.level &&
    record.wage < tune.crewProgression.wageCap &&
    hoursSinceAsk + 1e-9 >= tune.crewProgression.raiseEveryHoursAfterMax;

  if ((leveledUp || postMaxAsk) && record.wage < tune.crewProgression.wageCap) {
    const ask = leveledUp ? afterLevel.raiseAsk : maxLevel.raiseAsk;
    record.pendingRaise = true;
    record.raiseAsk = ask;
    record.hoursAtLastRaiseAsk = afterHours;
    state.pendingOfficeRaises = [
      ...(state.pendingOfficeRaises || []).filter((item) => item.operatorId !== record.id),
      {
        operatorId: record.id,
        operatorName: record.name,
        raiseAsk: ask,
        level: record.level,
        title: record.title,
      },
    ];
  } else if (existing && existing.pendingRaise) {
    record.pendingRaise = true;
    record.raiseAsk = existing.raiseAsk;
  }

  const index = roster.findIndex((entry) => entry.id === record.id);
  if (index >= 0) roster[index] = record;
  else if (roster.length < (state.maxRosterSize || tune.defaultMaxRosterSize)) roster.push(record);
  state.crewRoster = roster;
}

function operatorFromRoster(entry, tune) {
  const level = crewLevelFromHours(entry.totalMachineHrs || 0, tune);
  return {
    id: entry.id,
    name: entry.name,
    tier: level.id === 'master' ? 'experienced' : level.id,
    wage: entry.wage,
    skillHoursByMachine: { ...(entry.skillHoursByMachine || {}) },
    primaryMachine: entry.primaryMachine || tune.startingMachineType,
    raiseStatus: 'none',
    quitFlag: false,
    hoursLogged: 0,
    totalMachineHrs: entry.totalMachineHrs || 0,
    moraleBoostNextJob: Boolean(entry.moraleBoostNextJob),
    level: level.level,
  };
}

function refreshOfficePool(state, tune, rng) {
  state.candidatePoolGeneration = (state.candidatePoolGeneration || 0) + 1;
  state.candidatePool = generateCandidatePool(tune, rng, state.candidatePoolGeneration);
  if (hasUpgrade(state, 'upg_yard_trailer')) {
    state.candidateRefreshCredits =
      (state.candidateRefreshCredits || 0) + tune.officeUpgrades.upg_yard_trailer.extraCandidateRefresh;
  }
}

function sumJobCosts(state) {
  const ledger = state.ledger || {};
  return (
    (ledger.permit || 0) +
    (ledger.safetyPrep || 0) +
    (ledger.machineUpfront || 0) +
    (ledger.hireFees || 0) +
    (ledger.wages || 0) +
    (ledger.fuel || 0) +
    (ledger.wear || 0) +
    (ledger.bribes || 0) +
    (ledger.noiseFines || 0) +
    (ledger.vipFines || 0) +
    (ledger.unpermittedFines || 0) +
    (ledger.safetyFines || 0) +
    (ledger.utilityWater || 0) +
    (ledger.utilityElectric || 0) +
    (ledger.financeFee || 0)
  );
}
