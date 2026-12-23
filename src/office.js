/**
 * Office Hub action and selector APIs for the 4-tab UI.
 * Job Board, Fleet, Crew, financing, upgrades, launch, return, and retry.
 * All gameplay numbers come from TUNE.
 */

import { TUNE } from './tune.js';
import {
  FINANCING,
  JOB_STATUS,
  PERMIT_STATUS,
  SCREEN,
  cloneState,
  createInitialState,
  crewLevelFromHours,
  generateCandidatePool,
  getJobDefinition,
} from './state.js';
import {
  capturePreJobSnapshot,
  computeUnlockedTier,
  creditCapForTier,
  effectivePermitCost,
  hasUpgrade,
  isCreditAvailable,
  isJobUnlocked,
  officeSummary,
  resetJobRuntimeForOffice,
  restorePreJobSnapshot,
  settleCompanyAfterJob,
} from './company.js';
import { setupJob } from './sim.js';

/**
 * Job Board rows with unlock, payout, and machine requirement metadata.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {object[]}
 */
export function selectJobBoard(state, tune = TUNE) {
  return (tune.jobOrder || []).map((jobId) => {
    const job = tune.jobs[jobId];
    const unlocked = isJobUnlocked(state, job, tune);
    return {
      ...job,
      unlocked,
      repeatable: unlocked,
      lockReason: unlocked ? null : jobLockReason(state, job),
      permitCost: effectivePermitCost(state, job, tune),
    };
  });
}

/**
 * Fleet catalog with owned flags, rental, purchase, and owned perks.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {object[]}
 */
export function selectFleet(state, tune = TUNE) {
  const ownedIds = new Set((state.ownedMachines || []).map((machine) => machine.machineId || machine.id));
  return (tune.machineOrder || []).map((machineId) => {
    const spec = tune.machines[machineId];
    const owned = ownedIds.has(machineId);
    return {
      ...spec,
      owned,
      rentalCost: owned ? 0 : rentCostForMachine(state, spec),
      fuelPerHr: owned ? spec.fuelPerHrOwned : spec.fuelPerHrRented,
      wearPerHr: owned ? spec.wearPerHrOwned : spec.wearPerHrRented,
      noiseMul: owned ? spec.noiseMulOwned : spec.noiseMulRented,
      speedBonus: owned ? spec.ownedSpeedBonus : 0,
      canPurchase: Boolean(spec.purchasePrice) && !owned && !spec.rentalOnly,
    };
  });
}

/**
 * Persistent crew roster with XP progress and pending raises.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function selectCrew(state, tune = TUNE) {
  const roster = (state.crewRoster || []).map((entry) => {
    const level = crewLevelFromHours(entry.totalMachineHrs || 0, tune);
    const next = tune.crewProgression.levels.find((item) => item.level === level.level + 1);
    return {
      ...entry,
      level: level.level,
      title: level.title,
      speedMul: level.speedMul,
      nextLevelHours: next ? next.hoursToReach : null,
      idleBurn: tune.crewProgression.idleBurn,
      assignFee: tune.crewProgression.rosterAssignFee,
    };
  });
  return {
    roster,
    maxRosterSize: state.maxRosterSize || tune.defaultMaxRosterSize,
    pendingRaises: state.pendingOfficeRaises || [],
    candidatePool: state.candidatePool || [],
    refreshCredits: state.candidateRefreshCredits || 0,
  };
}

/**
 * Office upgrades with owned flags and affordability.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {object[]}
 */
export function selectUpgrades(state, tune = TUNE) {
  const cash = Number.isFinite(state.companyCash) ? state.companyCash : state.cash;
  return (tune.officeUpgradeOrder || []).map((upgradeId) => {
    const spec = tune.officeUpgrades[upgradeId];
    const owned = hasUpgrade(state, upgradeId);
    return {
      ...spec,
      owned,
      canPurchase: !owned && cash >= spec.cost && isOfficeIdle(state),
    };
  });
}

/**
 * Financing options for a selected job.
 * @param {object} state
 * @param {string} jobId
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function selectFinancing(state, jobId, tune = TUNE) {
  const job = getJobDefinition(jobId, tune);
  const minUpfront = estimateMinUpfront(state, job, tune);
  const cap = creditCapForTier(state, job.tier, tune);
  const creditOpen = isCreditAvailable(state, minUpfront, tune) && cap > 0;
  return {
    cash: {
      id: FINANCING.CASH,
      feeRate: 0,
      available: true,
    },
    credit: {
      id: FINANCING.CREDIT,
      feeRate: tune.financing.feeRate,
      cap,
      available: creditOpen,
      unlockAfterCompletedJobs: tune.financing.unlockAfterCompletedJobs,
    },
    minUpfrontCost: minUpfront,
  };
}

/**
 * Office summary strip and company cash.
 * @param {object} state
 * @returns {object}
 */
export function selectOfficeSummary(state) {
  return {
    companyCash: Number.isFinite(state.companyCash) ? state.companyCash : state.cash,
    unlockedTier: state.unlockedTier || 1,
    screen: state.screen,
    ...officeSummary(state),
    jobHistory: state.jobHistory || [],
    lastJobAutopsy: state.lastJobAutopsy || null,
  };
}

/**
 * Neighbor Watch Hint for a pending complaint when Permit Runner is owned.
 * 50 percent chance to reveal whether the neighbor is a VIP before Bribe vs Shut Down.
 * @param {object} state
 * @param {() => number} [rng]
 * @param {typeof TUNE} [tune]
 * @returns {{shown: boolean, vip: boolean|null, text: string|null}}
 */
export function selectNeighborWatchHint(state, rng = Math.random, tune = TUNE) {
  if (!hasUpgrade(state, 'upg_permit_runner')) {
    return { shown: false, vip: null, text: null };
  }
  if (!state.pendingNeighbor) {
    return { shown: false, vip: null, text: null };
  }
  if (rng() >= tune.officeUpgrades.upg_permit_runner.vipHintChance) {
    return { shown: false, vip: null, text: null };
  }
  const vip = Boolean(state.pendingNeighbor.vipHint || state.pendingNeighbor.vip);
  return {
    shown: true,
    vip,
    text: vip
      ? 'Neighbor Watch: this complainant looks like a VIP or HOA officer.'
      : 'Neighbor Watch: this complainant looks like an ordinary neighbor.',
  };
}

/**
 * Buy a permanent office upgrade between jobs.
 * @param {object} state
 * @param {string} upgradeId
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function purchaseUpgrade(state, upgradeId, tune = TUNE) {
  const next = cloneState(state);
  if (!isOfficeIdle(next)) return next;
  const spec = tune.officeUpgrades[upgradeId];
  if (!spec || hasUpgrade(next, upgradeId)) return next;
  const cash = officeCash(next);
  if (cash < spec.cost) return next;
  setOfficeCash(next, cash - spec.cost);
  next.officeUpgrades = [...(next.officeUpgrades || []), upgradeId];
  next.ledger.upgradePurchases = (next.ledger.upgradePurchases || 0) + spec.cost;
  if (upgradeId === 'upg_yard_trailer') {
    next.maxRosterSize = spec.maxRosterSize;
    next.candidateRefreshCredits =
      (next.candidateRefreshCredits || 0) + spec.extraCandidateRefresh;
  }
  if (upgradeId === 'upg_safety_kit') next.safetyPrep = true;
  next.unlockedTier = computeUnlockedTier(next, tune);
  return next;
}

/**
 * Purchase a machine for the company fleet.
 * @param {object} state
 * @param {string} machineId
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function purchaseMachine(state, machineId, tune = TUNE) {
  const next = cloneState(state);
  if (!isOfficeIdle(next)) return next;
  const spec = tune.machines[machineId];
  if (!spec || spec.rentalOnly || !spec.purchasePrice) return next;
  if ((next.ownedMachines || []).some((machine) => (machine.machineId || machine.id) === machineId)) {
    return next;
  }
  const cash = officeCash(next);
  if (cash < spec.purchasePrice) return next;
  setOfficeCash(next, cash - spec.purchasePrice);
  next.ownedMachines = [
    ...(next.ownedMachines || []),
    {
      id: `owned-${machineId}`,
      machineId,
      name: spec.name,
      machineType: spec.machineType,
    },
  ];
  next.ledger.machinePurchases = (next.ledger.machinePurchases || 0) + spec.purchasePrice;
  return next;
}

/**
 * Hire a candidate onto the persistent roster. Costs the listed hire fee.
 * @param {object} state
 * @param {string} candidateId
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function hireRosterOperator(state, candidateId, tune = TUNE) {
  const next = cloneState(state);
  if (!isOfficeIdle(next)) return next;
  const cap = next.maxRosterSize || tune.defaultMaxRosterSize;
  if ((next.crewRoster || []).length >= cap) return next;
  const candidate = (next.candidatePool || []).find((entry) => entry.id === candidateId);
  if (!candidate) return next;
  const fee = candidate.hireFee ?? candidate.hireCost ?? tune.operatorTiers[candidate.tier].hireFee;
  const cash = officeCash(next);
  if (cash < fee) return next;
  setOfficeCash(next, cash - fee);
  const hours = candidate.skillHoursByMachine
    ? candidate.skillHoursByMachine[candidate.primaryMachine || tune.startingMachineType] || 0
    : 0;
  next.crewRoster = [
    ...(next.crewRoster || []),
    {
      id: `roster-${candidate.id}`,
      name: candidate.name,
      wage: candidate.wage,
      totalMachineHrs: hours,
      level: 1,
      title: tune.crewProgression.levels[0].title,
      skillHoursByMachine: { ...(candidate.skillHoursByMachine || {}) },
      primaryMachine: candidate.primaryMachine || tune.startingMachineType,
      moraleBoostNextJob: false,
      pendingRaise: false,
      raiseAsk: 0,
      hoursAtLastRaiseAsk: hours,
      hiredTier: candidate.tier,
    },
  ];
  next.candidatePool = (next.candidatePool || []).filter((entry) => entry.id !== candidateId);
  return next;
}

/**
 * Release a rostered operator between jobs.
 * @param {object} state
 * @param {string} operatorId
 * @returns {object}
 */
export function releaseRosterOperator(state, operatorId) {
  const next = cloneState(state);
  if (!isOfficeIdle(next)) return next;
  next.crewRoster = (next.crewRoster || []).filter((entry) => entry.id !== operatorId);
  next.pendingOfficeRaises = (next.pendingOfficeRaises || []).filter(
    (item) => item.operatorId !== operatorId,
  );
  return next;
}

/**
 * Refresh the 3-candidate pool. Yard upgrade grants one free refresh credit.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function refreshCandidatePool(state, tune = TUNE, rng = Math.random) {
  const next = cloneState(state);
  if (!isOfficeIdle(next)) return next;
  next.candidatePoolGeneration = (next.candidatePoolGeneration || 0) + 1;
  next.candidatePool = generateCandidatePool(tune, rng, next.candidatePoolGeneration);
  if ((next.candidateRefreshCredits || 0) > 0) {
    next.candidateRefreshCredits -= 1;
  }
  return next;
}

/**
 * Approve a pending office raise. Wage rises and the next job gets morale speed.
 * @param {object} state
 * @param {string} operatorId
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function approveOfficeRaise(state, operatorId, tune = TUNE) {
  const next = cloneState(state);
  if (!isOfficeIdle(next)) return next;
  const pending = (next.pendingOfficeRaises || []).find((item) => item.operatorId === operatorId);
  const operator = (next.crewRoster || []).find((entry) => entry.id === operatorId);
  if (!pending || !operator) return next;
  const raised = Math.min(tune.crewProgression.wageCap, operator.wage + pending.raiseAsk);
  operator.wage = raised;
  operator.pendingRaise = false;
  operator.raiseAsk = 0;
  operator.moraleBoostNextJob = true;
  next.pendingOfficeRaises = (next.pendingOfficeRaises || []).filter(
    (item) => item.operatorId !== operatorId,
  );
  return next;
}

/**
 * Decline a pending office raise. 50 percent chance the operator quits.
 * @param {object} state
 * @param {string} operatorId
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function declineOfficeRaise(state, operatorId, tune = TUNE, rng = Math.random) {
  const next = cloneState(state);
  if (!isOfficeIdle(next)) return next;
  const operator = (next.crewRoster || []).find((entry) => entry.id === operatorId);
  if (!operator) return next;
  next.pendingOfficeRaises = (next.pendingOfficeRaises || []).filter(
    (item) => item.operatorId !== operatorId,
  );
  operator.pendingRaise = false;
  if (rng() < tune.crewProgression.declineQuitChance) {
    next.crewRoster = (next.crewRoster || []).filter((entry) => entry.id !== operatorId);
  }
  return next;
}

/**
 * Launch a job from The Office using financing, fleet, and crew selections.
 * @param {object} state
 * @param {object} options
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function launchJob(state, options = {}, tune = TUNE, rng = Math.random) {
  let next = cloneState(state);
  if (!isOfficeIdle(next)) return next;
  const job = getJobDefinition(options.jobId || tune.defaultJobId, tune);
  if (!isJobUnlocked(next, job, tune)) return next;

  next = capturePreJobSnapshot(next);
  next.activeJobId = job.id;
  next.jobId = job.id;
  next.proximity = job.proximity;
  next.officeLaunch = true;
  next.screen = SCREEN.JOB;
  next.financingMode = options.financing === FINANCING.CREDIT ? FINANCING.CREDIT : FINANCING.CASH;
  next.settledJob = false;
  next.creditRepaid = false;
  next.creditPrincipal = 0;
  next.creditFee = 0;

  const machineIds = normalizeMachineIds(options, job, tune);
  if (!machinesSatisfyJob(machineIds, job, tune)) {
    return cloneState(state);
  }
  next.assignedMachineIds = machineIds;
  next.equipment = machineIds.map((machineId, index) =>
    buildJobMachine(next, machineId, index, tune),
  );

  const rosterId = options.operatorId || options.rosterId || null;
  const rosterOp = (next.crewRoster || []).find((entry) => entry.id === rosterId);
  const candidateId = options.candidateId || null;

  if (next.financingMode === FINANCING.CREDIT) {
    const financing = selectFinancing(state, job.id, tune);
    if (!financing.credit.available) return cloneState(state);
    const need = Math.max(0, estimateLaunchCost(state, job, machineIds, rosterOp, candidateId, options, tune) - officeCash(state));
    const borrow = Math.min(financing.credit.cap, Math.max(need, options.borrowAmount || need));
    if (borrow > 0) {
      next.creditPrincipal = borrow;
      next.creditFee = Math.round(borrow * tune.financing.feeRate);
      setOfficeCash(next, officeCash(next) + borrow);
    }
  }

  const permit = options.permit !== false && options.permitStatus !== PERMIT_STATUS.UNPERMITTED;
  const safetyPrep = hasUpgrade(next, 'upg_safety_kit') || Boolean(options.safetyPrep);
  const noiseTier = next.equipment[0] ? next.equipment[0].noiseTier : tune.defaultNoiseTier;

  next.jobSetupComplete = false;
  next = setupJob(
    next,
    {
      permit,
      safetyPrep,
      noiseTier,
      proximity: job.proximity,
      candidateId: rosterOp ? null : candidateId,
      skipHireFee: Boolean(rosterOp),
      permitCost: effectivePermitCost(next, job, tune),
    },
    tune,
    rng,
  );

  if (rosterOp) {
    assignRosterToJob(next, rosterOp, tune);
  }

  chargeAssignedRentals(next, machineIds, tune);
  next.jobSetupComplete = next.jobSetupComplete && Boolean((next.operators || []).find((op) => !op.quitFlag));
  if (next.cash <= tune.neighborEncounter.bankruptcyThreshold) {
    next.jobStatus = JOB_STATUS.FAILED;
    next.paused = true;
    next.jobAutopsy = next.jobAutopsy || {
      reason: 'Cash at or below zero after job launch costs.',
      cash: next.cash,
      topCostHits: [],
      ledger: { ...next.ledger },
    };
  }
  next.companyCash = next.cash;
  return next;
}

/**
 * Return to The Office after a win, settling history if needed.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function returnToOffice(state, tune = TUNE, rng = Math.random) {
  let next = cloneState(state);
  if (next.jobStatus === JOB_STATUS.WON && !next.settledJob) {
    next = settleCompanyAfterJob(next, tune, rng);
  }
  if (next.jobStatus !== JOB_STATUS.WON && next.jobStatus !== JOB_STATUS.FAILED) {
    if (!next.jobSetupComplete) return next;
  }
  if (next.jobStatus === JOB_STATUS.FAILED) {
    return retryJobFromOffice(next, tune, rng);
  }
  next.companyCash = next.cash;
  return resetJobRuntimeForOffice(next, tune, rng);
}

/**
 * Retry after bankruptcy by restoring the pre-job snapshot when possible.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function retryJobFromOffice(state, tune = TUNE, rng = Math.random) {
  const restored = restorePreJobSnapshot(state, tune, rng);
  if (restored) return restored;
  return createInitialState(Date.now(), tune, rng);
}

/**
 * Clean wipe back to a starter company.
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function newCompany(tune = TUNE, rng = Math.random) {
  return createInitialState(Date.now(), tune, rng);
}

function isOfficeIdle(state) {
  return state.jobSetupComplete !== true && state.jobStatus !== JOB_STATUS.FAILED;
}

function officeCash(state) {
  return Number.isFinite(state.companyCash) ? state.companyCash : state.cash;
}

function setOfficeCash(state, value) {
  state.companyCash = value;
  state.cash = value;
}

function jobLockReason(state, job) {
  if ((state.jobHistory || []).length < (job.unlockCompletedJobs || 0)) {
    return `Complete ${job.unlockCompletedJobs} job(s) to unlock.`;
  }
  if (job.requiresUpgrade && !hasUpgrade(state, job.requiresUpgrade)) {
    return 'Requires Commercial Bonding and Insurance.';
  }
  return 'Locked.';
}

function rentCostForMachine(state, spec) {
  const firstJob = (state.jobHistory || []).length === 0;
  if (spec.id === 'standardDieselSkid' && firstJob) return spec.rentPerJob;
  return spec.rentPerJobAfterFirst ?? spec.rentPerJob;
}

function estimateMinUpfront(state, job, tune) {
  const permit = effectivePermitCost(state, job, tune);
  const hire = tune.cheapestHireFee;
  return permit + hire;
}

function estimateLaunchCost(state, job, machineIds, rosterOp, candidateId, options, tune) {
  let cost = 0;
  if (options.permit !== false && options.permitStatus !== PERMIT_STATUS.UNPERMITTED) {
    cost += effectivePermitCost(state, job, tune);
  }
  if (!hasUpgrade(state, 'upg_safety_kit') && options.safetyPrep) {
    cost += tune.inspection.safetyPrepCost;
  }
  for (const machineId of machineIds) {
    const spec = tune.machines[machineId];
    const owned = (state.ownedMachines || []).some(
      (machine) => (machine.machineId || machine.id) === machineId,
    );
    if (!owned) cost += rentCostForMachine(state, spec);
  }
  if (!rosterOp && candidateId) {
    const candidate = (state.candidatePool || []).find((entry) => entry.id === candidateId);
    if (candidate) cost += candidate.hireFee ?? candidate.hireCost ?? 0;
  }
  return cost;
}

function normalizeMachineIds(options, job, tune) {
  if (Array.isArray(options.machineIds) && options.machineIds.length > 0) {
    return options.machineIds;
  }
  if (options.machineId) return [options.machineId];
  if (options.noiseTier && tune.noiseTierToMachineId[options.noiseTier]) {
    return [tune.noiseTierToMachineId[options.noiseTier]];
  }
  const required = job.requiredMachineTypes || ['skidSteer'];
  return required.map((type) => machineIdForType(type, tune));
}

function machineIdForType(type, tune) {
  if (type === 'miniExcavator') return 'miniExcavator';
  if (type === 'compactDozer') return 'compactDozer';
  return 'standardDieselSkid';
}

function machinesSatisfyJob(machineIds, job, tune) {
  const types = machineIds.map((id) => (tune.machines[id] ? tune.machines[id].machineType : null));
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

function buildJobMachine(state, machineId, index, tune) {
  const spec = tune.machines[machineId];
  const owned = (state.ownedMachines || []).some(
    (machine) => (machine.machineId || machine.id) === machineId,
  );
  return {
    id: index === 0 ? tune.startingMachineId : `eq-${machineId}`,
    machineId,
    type: spec.machineType,
    name: spec.name,
    noiseTier: spec.noiseTier,
    owned,
    assignedOperatorId: null,
    fuelPerHr: owned ? spec.fuelPerHrOwned : spec.fuelPerHrRented,
    wearPerHr: owned ? spec.wearPerHrOwned : spec.wearPerHrRented,
    noiseMul: owned ? spec.noiseMulOwned : spec.noiseMulRented,
    speedBonus: owned ? spec.ownedSpeedBonus : 0,
  };
}

function assignRosterToJob(state, rosterOp, tune) {
  const level = crewLevelFromHours(rosterOp.totalMachineHrs || 0, tune);
  const operator = {
    id: rosterOp.id,
    name: rosterOp.name,
    tier: level.id === 'master' ? 'experienced' : level.id,
    wage: rosterOp.wage,
    skillHoursByMachine: { ...(rosterOp.skillHoursByMachine || {}) },
    primaryMachine: rosterOp.primaryMachine || tune.startingMachineType,
    raiseStatus: 'none',
    quitFlag: false,
    hoursLogged: 0,
    totalMachineHrs: rosterOp.totalMachineHrs || 0,
    moraleBoostNextJob: Boolean(rosterOp.moraleBoostNextJob),
    level: level.level,
  };
  state.operators = [operator];
  state.activeOperatorId = operator.id;
  if (state.equipment[0]) state.equipment[0].assignedOperatorId = operator.id;
  state.candidatePool = [];
}

function chargeAssignedRentals(state, machineIds, tune) {
  for (const machineId of machineIds) {
    const spec = tune.machines[machineId];
    const owned = (state.ownedMachines || []).some(
      (machine) => (machine.machineId || machine.id) === machineId,
    );
    if (owned) continue;
    const rent = rentCostForMachine(state, spec);
    if (rent > 0 && machineId !== 'electricSkid') {
      state.cash -= rent;
      state.ledger.machineUpfront = (state.ledger.machineUpfront || 0) + rent;
    }
  }
}
