/**
 * Level 1 simulation for Job 01: Oak Creek House Pad.
 * Implements issues #3, #8, and #9. All gameplay numbers come from TUNE.
 *
 * @typedef {import('./state.js').GameState} GameState
 * @typedef {typeof import('./tune.js').TUNE} Tune
 */

import { TUNE } from './tune.js';
import {
  AWAY_POLICY,
  DECISION_CHOICE,
  JOB_STATUS,
  PERMIT_STATUS,
  RAISE_STATUS,
  cloneState,
  createInitialState,
  emptyDayFlags,
  generateCandidatePool,
  getActiveOperator,
  getAssignedOperator,
  getCurrentPhase,
  getJobPhases,
  getActiveJob,
  getPadStage,
  skillTierFromHours,
  crewLevelFromHours,
} from './state.js';
import {
  capturePreJobSnapshot,
  hasUpgrade,
  restorePreJobSnapshot,
  settleCompanyAfterJob,
  resetJobRuntimeForOffice,
} from './company.js';

const EPS = 1e-9;
const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * Deterministic mulberry32 generator for tests and saved games.
 * @param {number} seed
 * @returns {() => number}
 */
export function createSeededRng(seed) {
  let state = (Number(seed) || 1) >>> 0;
  return function rng() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * City ordinance time-of-day multiplier for an integer clock hour.
 * @param {number} hour
 * @param {Tune} [tune]
 * @returns {number}
 */
export function timeOfDayMul(hour, tune = TUNE) {
  const h = Math.floor(hour);
  const windows = tune.ordinanceWindows;
  if (h < windows.restrictedEarly.endHour) return windows.restrictedEarly.timeMul;
  if (h < windows.shoulderMorning.endHour) return windows.shoulderMorning.timeMul;
  if (h < windows.permittedDay.endHour) return windows.permittedDay.timeMul;
  if (h < windows.shoulderEvening.endHour) return windows.shoulderEvening.timeMul;
  return windows.restrictedLate.timeMul;
}

/**
 * Hourly neighbor complaint probability.
 * @param {number} hour
 * @param {string} noiseTier
 * @param {string} proximity
 * @param {Tune} [tune]
 * @returns {number}
 */
export function pHour(hour, noiseTier, proximity, tune = TUNE, noiseMulOverride = null) {
  const noise = tune.machineNoiseTiers[noiseTier] || tune.machineNoiseTiers[tune.defaultNoiseTier];
  const noiseMul = Number.isFinite(noiseMulOverride) ? noiseMulOverride : noise.noiseMul;
  const proximityMul = tune.proximityModifiers[proximity] ?? tune.proximityModifiers[tune.defaultProximity];
  return clamp(
    tune.noiseComplaint.baseHourlyRate * noiseMul * timeOfDayMul(hour, tune) * proximityMul,
    0,
    tune.noiseComplaint.maxHourlyProb,
  );
}

/**
 * Daily complaint probability across scheduled integer hours.
 * @param {{startHour: number, endHour: number}} schedule
 * @param {string} noiseTier
 * @param {string} proximity
 * @param {Tune} [tune]
 * @returns {number}
 */
export function pDay(schedule, noiseTier, proximity, tune = TUNE) {
  let survive = 1;
  for (let hour = schedule.startHour; hour < schedule.endHour; hour += 1) {
    survive *= 1 - pHour(hour, noiseTier, proximity, tune);
  }
  return 1 - survive;
}

/**
 * Daily inspector arrival chance after neighbor bonuses.
 * @param {boolean} hasPermit
 * @param {number} neighborInspectorBonusToday
 * @param {Tune} [tune]
 * @returns {number}
 */
export function inspectChance(hasPermit, neighborInspectorBonusToday = 0, tune = TUNE) {
  const base = hasPermit
    ? tune.inspection.dailyChancePermitted
    : tune.inspection.dailyChanceUnpermitted;
  return clamp(base + neighborInspectorBonusToday, 0, tune.inspection.maxDailyChance);
}

/**
 * Inspector chance for the active job, including commercial and Permit Runner modifiers.
 * @param {object} state
 * @param {Tune} [tune]
 * @returns {number}
 */
export function jobInspectChance(state, tune = TUNE) {
  const job = getActiveJob(state, tune);
  let chance = inspectChance(
    state.hasPermit,
    (state.dayFlags && state.dayFlags.neighborInspectorBonusToday) || 0,
    tune,
  );
  chance += job.inspectorDailyBonus || 0;
  if (state.hasPermit && hasUpgrade(state, 'upg_permit_runner')) {
    chance *= tune.officeUpgrades.upg_permit_runner.permittedInspectorMul;
  }
  return clamp(chance, 0, tune.inspection.maxDailyChance);
}

function unpermittedAmounts(state, tune) {
  const job = getActiveJob(state, tune);
  if (job.tier === 1) {
    return {
      fine: tune.unpermittedFine,
      doubledPermit: tune.unpermittedDoubledPermit,
    };
  }
  const row = tune.unpermittedFinesByTier[job.tier] || tune.unpermittedFinesByTier[1];
  const permit = job.permitCost || tune.permitCost;
  return {
    fine: row.fine,
    doubledPermit: permit * row.doubledPermitMul,
  };
}

/**
 * @param {object} state
 * @param {Tune} [tune]
 * @returns {object|null}
 */
export function getPrimaryMachine(state, tune = TUNE) {
  return state.equipment[0] || null;
}

/**
 * @param {object} machine
 * @param {Tune} [tune]
 * @returns {object}
 */
export function getMachineCosts(machine, tune = TUNE, state = null) {
  const spec = machine && machine.machineId && tune.machines ? tune.machines[machine.machineId] : null;
  const owned = Boolean(machine && machine.owned);
  let fuelPerHr;
  let wearPerHr;
  let noiseMul;
  let upfrontCost;
  if (spec) {
    fuelPerHr = owned ? spec.fuelPerHrOwned : spec.fuelPerHrRented;
    wearPerHr = owned ? spec.wearPerHrOwned : spec.wearPerHrRented;
    noiseMul = owned ? spec.noiseMulOwned : spec.noiseMulRented;
    upfrontCost = owned ? 0 : spec.rentPerJob;
  } else {
    const tier = tune.machineNoiseTiers[machine?.noiseTier] || tune.machineNoiseTiers[tune.defaultNoiseTier];
    fuelPerHr = Number.isFinite(machine?.fuelPerHr) ? machine.fuelPerHr : tier.fuelPerHr;
    wearPerHr = Number.isFinite(machine?.wearPerHr) ? machine.wearPerHr : tier.wearPerHr;
    noiseMul = Number.isFinite(machine?.noiseMul) ? machine.noiseMul : tier.noiseMul;
    upfrontCost = owned ? 0 : tier.upfrontCost;
  }
  if (owned && state && hasUpgrade(state, 'upg_service_truck')) {
    wearPerHr *= tune.officeUpgrades.upg_service_truck.ownedWearMul;
  }
  return {
    fuelPerHr,
    wearPerHr,
    machinePerHr: fuelPerHr + wearPerHr,
    upfrontCost,
    noiseMul,
  };
}

/**
 * Combined hourly machine costs for every assigned machine on the job.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function getActiveMachineCosts(state, tune = TUNE) {
  const machines = Array.isArray(state.equipment) && state.equipment.length > 0
    ? state.equipment
    : [getPrimaryMachine(state, tune)];
  return machines.filter(Boolean).reduce(
    (sum, machine) => {
      const costs = getMachineCosts(machine, tune, state);
      return {
        fuelPerHr: sum.fuelPerHr + costs.fuelPerHr,
        wearPerHr: sum.wearPerHr + costs.wearPerHr,
        machinePerHr: sum.machinePerHr + costs.machinePerHr,
        noiseMul: Math.max(sum.noiseMul, costs.noiseMul),
      };
    },
    { fuelPerHr: 0, wearPerHr: 0, machinePerHr: 0, noiseMul: 0 },
  );
}

/**
 * Effective operator rates for the assigned machine.
 * @param {object} state
 * @param {Tune} [tune]
 * @returns {object|null}
 */
export function getOperatorRates(state, tune = TUNE) {
  const machine = getPrimaryMachine(state, tune);
  const operator = machine ? getAssignedOperator(state, machine.id) : getActiveOperator(state);
  if (!operator) return null;
  const hired = tune.operatorTiers[operator.tier] || tune.operatorTiers.intermediate;
  const hours = operator.skillHoursByMachine?.[machine?.type || tune.startingMachineType] || 0;
  const hoursTierId = skillTierFromHours(hours, tune);
  const job = getActiveJob(state, tune);
  const required = (job && job.requiredMachineTypes) || [tune.startingMachineType];
  const machineType = machine?.type || tune.startingMachineType;
  const wrongMachine = Boolean(
    (machine && operator.primaryMachine && operator.primaryMachine !== machine.type) ||
      (state.officeLaunch && required.length > 0 && !required.includes(machineType) && machineType === 'skidSteer' && job.tier >= 2),
  );
  // Level 1 rates stay on the hired tier so the #8 economy tables remain exact.
  // Office Hub launches use persistent crew XP levels instead.
  let speedMul;
  let minorMistakeChance;
  let utilityStrikeChancePhase2;
  let tierId = hired.id;
  if (state.officeLaunch) {
    const level = crewLevelFromHours(operator.totalMachineHrs || operator.hoursLogged || 0, tune);
    speedMul = level.speedMul;
    minorMistakeChance = level.minorMistakeChance;
    utilityStrikeChancePhase2 = level.utilityStrikeChancePhase2;
    tierId = level.id;
  } else {
    speedMul = hired.speedMul;
    minorMistakeChance = hired.minorMistakeChance;
    utilityStrikeChancePhase2 = hired.utilityStrikeChancePhase2;
  }
  if (wrongMachine) {
    speedMul = tune.wrongMachineSpeedMul;
    minorMistakeChance = tune.wrongMachineMinorMistakeChance;
    utilityStrikeChancePhase2 = tune.wrongMachineUtilityStrikeChance;
  } else {
    const costs = machine ? getMachineCosts(machine, tune, state) : null;
    if (machine && machine.owned && Number.isFinite(machine.speedBonus)) {
      speedMul *= 1 + machine.speedBonus;
    } else if (costs && machine && machine.owned && tune.machines[machine.machineId]) {
      speedMul *= 1 + tune.machines[machine.machineId].ownedSpeedBonus;
    }
    if (job && machineType === 'miniExcavator' && job.miniExSpeedBonus) {
      speedMul *= 1 + job.miniExSpeedBonus;
    }
    if (job && machineType === 'skidSteer' && Number.isFinite(job.skidSpeedMul)) {
      speedMul *= job.skidSpeedMul;
    }
    if (operator.moraleBoostNextJob) {
      speedMul *= 1 + tune.crewProgression.moraleSpeedBonus;
    }
  }
  if (job && Number.isFinite(job.utilityStrikeMul)) {
    utilityStrikeChancePhase2 *= job.utilityStrikeMul;
  }
  if (hasUpgrade(state, 'upg_811_protocol')) {
    utilityStrikeChancePhase2 *= tune.officeUpgrades.upg_811_protocol.utilityStrikeMul;
  }
  return {
    operator,
    tierId,
    wage: operator.wage,
    speedMul,
    minorMistakeChance,
    utilityStrikeChancePhase2,
    skillHours: hours,
    skillTier: hoursTierId,
    wrongMachine,
  };
}

/**
 * @param {object} state
 * @returns {object|null}
 */
export function getJobAutopsy(state) {
  return state.jobAutopsy || null;
}

/**
 * @param {object} state
 * @returns {object[]}
 */
export function getCandidatePool(state) {
  return state.candidatePool || [];
}

/**
 * Convert real milliseconds to in-game hours. One in-game day is 24 clock hours.
 * @param {number} realMs
 * @param {Tune} [tune]
 * @returns {number}
 */
export function realMsToInGameHours(realMs, tune = TUNE) {
  const dayMs = tune.realMinutesPerDay * 60 * 1000;
  return (Math.max(0, realMs) / dayMs) * 24;
}

/**
 * Job setup: permit, optional safety prep, and machine noise tier.
 * @param {object} state
 * @param {object} options
 * @param {Tune} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function setupJob(state, options = {}, tune = TUNE, rng = null) {
  let next = cloneState(state);
  if (next.jobStatus !== JOB_STATUS.RUNNING) return next;
  if (next.jobSetupComplete) return next;

  if (!next.preJobSnapshot) {
    next = capturePreJobSnapshot(next);
  }

  const permitChoice = normalizePermitChoice(options);
  if (permitChoice === PERMIT_STATUS.UNDECIDED) return next;

  const job = getActiveJob(next, tune);
  const noiseTier = tune.machineNoiseTiers[options.noiseTier]
    ? options.noiseTier
    : tune.defaultNoiseTier;
  const safetyKit = hasUpgrade(next, 'upg_safety_kit');
  const safetyPrep = safetyKit || Boolean(options.safetyPrep);
  const machine = next.equipment[0];
  machine.noiseTier = noiseTier;
  if (!next.activeJobId) next.activeJobId = job.id;
  next.proximity = options.proximity || job.proximity || next.proximity;

  const permitCost = Number.isFinite(options.permitCost)
    ? options.permitCost
    : hasUpgrade(next, 'upg_permit_runner')
      ? Math.round((job.permitCost || tune.permitCost) * tune.officeUpgrades.upg_permit_runner.permitCostMul)
      : job.permitCost || tune.permitCost;

  if (permitChoice === PERMIT_STATUS.PERMITTED) {
    charge(next, permitCost, 'permit', 'Pulled the job permit.');
    next.permitStatus = PERMIT_STATUS.PERMITTED;
    next.hasPermit = true;
  } else {
    next.permitStatus = PERMIT_STATUS.UNPERMITTED;
    next.hasPermit = false;
    logEvent(next, 'permit', 'Started the job without a permit.');
  }

  if (safetyPrep) {
    const safetyCost = safetyKit ? tune.officeUpgrades.upg_safety_kit.safetyPrepCost : tune.inspection.safetyPrepCost;
    if (safetyCost > 0) {
      charge(next, safetyCost, 'safetyPrep', 'Paid for site safety setup.');
    } else {
      logEvent(next, 'safety', 'DOT Safety Kit covers site safety prep.');
    }
    next.safetyPrep = true;
  } else {
    next.safetyPrep = false;
  }

  const machineCosts = getMachineCosts(machine, tune, next);
  if (machineCosts.upfrontCost > 0 && !machine.owned) {
    charge(
      next,
      machineCosts.upfrontCost,
      'machineUpfront',
      `Rented the ${tune.machineNoiseTiers[noiseTier].name}.`,
    );
  }

  next.jobSetupComplete = true;
  next.screen = 'job';
  if (options.proximity && tune.proximityModifiers[options.proximity] != null) {
    next.proximity = options.proximity;
  }
  if (options.candidateId) {
    return hireOperator(next, options.candidateId, tune, rng, { skipHireFee: Boolean(options.skipHireFee) });
  }
  checkBankruptcy(next, tune, 'Job setup costs');
  return next;
}

/**
 * Hire a candidate from the current pool and assign them to the skid steer.
 * @param {object} state
 * @param {string} candidateId
 * @param {Tune} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function hireOperator(state, candidateId, tune = TUNE, rng = null, options = {}) {
  const next = cloneState(state);
  if (next.jobStatus !== JOB_STATUS.RUNNING) return next;
  const candidate = next.candidatePool.find((entry) => entry.id === candidateId);
  if (!candidate) return next;

  const living = next.operators.find((op) => !op.quitFlag);
  if (living) return next;

  const fee = options.skipHireFee
    ? 0
    : candidate.hireFee ?? candidate.hireCost ?? tune.operatorTiers[candidate.tier].hireFee;
  if (next.cash < fee) {
    checkWalkoutBankruptcy(next, tune);
    return next;
  }

  if (fee > 0) {
    charge(next, fee, 'hireFees', `Hired ${candidate.name} (${candidate.tierName || candidate.tier}).`);
  }
  const operator = {
    id: candidate.id,
    name: candidate.name,
    tier: candidate.tier,
    wage: candidate.wage,
    skillHoursByMachine: { ...candidate.skillHoursByMachine },
    primaryMachine: candidate.primaryMachine || tune.startingMachineType,
    raiseStatus: RAISE_STATUS.NONE,
    quitFlag: false,
    hoursLogged: 0,
    totalMachineHrs: 0,
  };
  next.operators = [...next.operators.filter((op) => op.quitFlag), operator];
  next.activeOperatorId = operator.id;
  next.candidatePool = [];
  const machine = next.equipment[0];
  if (machine) machine.assignedOperatorId = operator.id;
  next.paused = false;
  checkBankruptcy(next, tune, 'Operator hire fee');
  void rng;
  return next;
}

/**
 * Set the daily start and end hours.
 * @param {object} state
 * @param {number} startHour
 * @param {number} endHour
 * @param {Tune} [tune]
 * @returns {object}
 */
export function setSchedule(state, startHour, endHour, tune = TUNE) {
  const next = cloneState(state);
  const start = clampHour(startHour, tune.allowedShiftStart, tune.allowedShiftEnd);
  const end = clampHour(endHour, tune.allowedShiftStart, tune.allowedShiftEnd);
  if (end <= start) return next;
  if (end - start > tune.maxScheduledHoursPerDay) return next;
  next.schedule = { startHour: start, endHour: end };
  return next;
}

/**
 * Set the Away Policy used while the player is gone.
 * @param {object} state
 * @param {string} awayPolicy
 * @param {Tune} [tune]
 * @returns {object}
 */
export function setAwayPolicy(state, awayPolicy, tune = TUNE) {
  const next = cloneState(state);
  void tune;
  if (awayPolicy !== AWAY_POLICY.PLAY_IT_SAFE && awayPolicy !== AWAY_POLICY.HOLD_FOR_ME) {
    return next;
  }
  next.awayPolicy = awayPolicy;
  return next;
}

/**
 * Assign an operator to a machine. Pass null operatorId to unassign.
 * @param {object} state
 * @param {string} equipmentId
 * @param {string|null} operatorId
 * @param {Tune} [tune]
 * @returns {object}
 */
export function assignOperator(state, equipmentId, operatorId, tune = TUNE) {
  const next = cloneState(state);
  void tune;
  const machine = next.equipment.find((item) => item.id === equipmentId);
  if (!machine) return next;
  if (operatorId !== null && !next.operators.some((op) => op.id === operatorId && !op.quitFlag)) {
    return next;
  }
  machine.assignedOperatorId = operatorId;
  if (operatorId) next.activeOperatorId = operatorId;
  return next;
}

/**
 * Resolve a Site Inbox decision.
 * @param {object} state
 * @param {string} decisionId
 * @param {string} choiceId
 * @param {Tune} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function resolveDecision(state, decisionId, choiceId, tune = TUNE, rng = null) {
  const next = cloneState(state);
  const item = next.siteInbox.find((entry) => entry.id === decisionId);
  if (!item) return next;
  const ctx = makeCtx(next, tune, rng, false);
  applyDecision(next, item, choiceId, ctx);
  next.siteInbox = next.siteInbox.filter((entry) => entry.id !== decisionId);
  if (next.siteInbox.length === 0 && !next.dayFlags.raisePausedAtShiftEnd) {
    next.paused = false;
  }
  return next;
}

/**
 * Advance the job by deltaRealMs of real time, scaled by speedMultiplier.
 * @param {object} state
 * @param {number} deltaRealMs
 * @param {Tune} [tune]
 * @param {() => number} [rng]
 * @param {{away?: boolean, applySpeed?: boolean}} [options]
 * @returns {object}
 */
export function tickSim(state, deltaRealMs, tune = TUNE, rng = null, options = {}) {
  const next = cloneState(state);
  const elapsed = Number.isFinite(deltaRealMs) ? Math.max(0, deltaRealMs) : 0;
  const scaled = options.applySpeed === false ? elapsed : elapsed * (next.speedMultiplier || 1);
  const ctx = makeCtx(next, tune, rng, Boolean(options.away));
  advanceByInGameHours(next, realMsToInGameHours(scaled, tune), ctx);
  next.lastTickAt = Date.now();
  return next;
}

/**
 * Scaffold-compatible tick. main.js already multiplies by speed.
 * @param {object} state
 * @param {number} deltaRealMs
 * @param {Tune} [tune]
 * @returns {object}
 */
export function tick(state, deltaRealMs, tune = TUNE) {
  return tickSim(state, deltaRealMs, tune, null, { applySpeed: false });
}

/**
 * Simulate elapsed real time after a reload or resume.
 * Caps at the TUNE offline limit and follows the Away Policy.
 * @param {object} state
 * @param {number} elapsedRealMs
 * @param {Tune} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function catchUpOffline(state, elapsedRealMs, tune = TUNE, rng = null) {
  const next = cloneState(state);
  const capMs = tune.offlineCatchupCapHours * MS_PER_HOUR;
  const elapsed = Number.isFinite(elapsedRealMs) ? Math.max(0, Math.min(elapsedRealMs, capMs)) : 0;
  const ctx = makeCtx(next, tune, rng, true);
  advanceByInGameHours(next, realMsToInGameHours(elapsed, tune), ctx);
  next.lastTickAt = Date.now();
  return next;
}

/**
 * Advance a running job by in-game hours. Useful for tests.
 * @param {object} state
 * @param {number} hours
 * @param {Tune} [tune]
 * @param {() => number} [rng]
 * @param {{away?: boolean}} [options]
 * @returns {object}
 */
export function advanceHours(state, hours, tune = TUNE, rng = null, options = {}) {
  const next = cloneState(state);
  const ctx = makeCtx(next, tune, rng, Boolean(options.away));
  advanceByInGameHours(next, Math.max(0, hours), ctx);
  return next;
}

/**
 * Reset Job 01 after a fail or a manual retry.
 * @param {object} state
 * @param {Tune} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function resetJob(state, tune = TUNE, rng = null) {
  void state;
  return createInitialState(Date.now(), tune, rng || Math.random);
}

/**
 * @param {object} state
 * @param {Tune} [tune]
 * @returns {object}
 */
export function retryJob(state, tune = TUNE, rng = null) {
  if (state && state.jobStatus === JOB_STATUS.WON) {
    const settled = settleCompanyAfterJob(state, tune, rng || Math.random);
    return resetJobRuntimeForOffice(settled, tune, rng || Math.random);
  }
  if (state && (state.jobStatus === JOB_STATUS.FAILED || state.cash <= tune.neighborEncounter.bankruptcyThreshold)) {
    const restored = restorePreJobSnapshot(state, tune, rng || Math.random);
    if (restored) return restored;
  }
  return resetJob(state, tune, rng);
}

/**
 * Record the permit choice. Compatibility wrapper around setupJob.
 * @param {object} state
 * @param {string} permitStatus
 * @param {Tune} [tune]
 * @returns {object}
 */
export function choosePermit(state, permitStatus, tune = TUNE) {
  if (state.jobSetupComplete) {
    const next = cloneState(state);
    if (permitStatus === PERMIT_STATUS.PERMITTED || permitStatus === PERMIT_STATUS.UNPERMITTED) {
      next.permitStatus = permitStatus;
      next.hasPermit = permitStatus === PERMIT_STATUS.PERMITTED;
    }
    return next;
  }
  return setupJob(
    state,
    {
      permit: permitStatus === PERMIT_STATUS.PERMITTED,
      noiseTier: state.equipment[0]?.noiseTier || tune.defaultNoiseTier,
      safetyPrep: false,
    },
    tune,
  );
}

/**
 * Compatibility wrapper for Site Inbox resolution.
 * @param {object} state
 * @param {string} inboxItemId
 * @param {string} choiceId
 * @param {Tune} [tune]
 * @returns {object}
 */
export function resolveInboxItem(state, inboxItemId, choiceId, tune = TUNE) {
  return resolveDecision(state, inboxItemId, choiceId, tune);
}

/**
 * Set the test speed multiplier. Unknown values are ignored.
 * @param {object} state
 * @param {number} speedMultiplier
 * @param {Tune} [tune]
 * @returns {object}
 */
export function setSpeed(state, speedMultiplier, tune = TUNE) {
  const next = cloneState(state);
  const speeds = tune.testSpeedMultipliers || tune.TEST_SPEED_MULTIPLIERS;
  if (!speeds.includes(speedMultiplier)) return next;
  next.speedMultiplier = speedMultiplier;
  return next;
}

/**
 * Scaffold-only control so persistence can be verified before full UI lands.
 * @param {object} state
 * @param {Tune} [tune]
 * @returns {object}
 */
export function logSiteCheck(state, tune = TUNE) {
  const next = cloneState(state);
  void tune;
  logEvent(next, 'siteCheck', 'Site check logged.');
  return next;
}

function makeCtx(state, tune, rng, away) {
  return {
    tune,
    away,
    rng: typeof rng === 'function' ? rng : statefulRng(state),
  };
}

function statefulRng(state) {
  return function rng() {
    let s = (state.rngState || state.rngSeed || 1) >>> 0;
    s = (s + 0x6d2b79f5) >>> 0;
    state.rngState = s;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizePermitChoice(options) {
  if (options.permit === true || options.permit === PERMIT_STATUS.PERMITTED || options.pullPermit === true) {
    return PERMIT_STATUS.PERMITTED;
  }
  if (
    options.permit === false ||
    options.permit === PERMIT_STATUS.UNPERMITTED ||
    options.pullPermit === false
  ) {
    return PERMIT_STATUS.UNPERMITTED;
  }
  if (options.permitStatus === PERMIT_STATUS.PERMITTED) return PERMIT_STATUS.PERMITTED;
  if (options.permitStatus === PERMIT_STATUS.UNPERMITTED) return PERMIT_STATUS.UNPERMITTED;
  return PERMIT_STATUS.UNDECIDED;
}

function clampHour(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function advanceByInGameHours(state, hours, ctx) {
  let remaining = hours;
  let guard = 0;
  while (remaining > EPS && state.jobStatus === JOB_STATUS.RUNNING && guard < 200000) {
    guard += 1;
    if (state.paused && !ctx.away) break;
    if (state.paused && ctx.away && state.awayPolicy === AWAY_POLICY.HOLD_FOR_ME) break;

    if (state.inGameHour >= 24 - EPS) {
      rollToNextDay(state);
    }

    const hourIndex = Math.floor(state.inGameHour + EPS);
    const nextBoundary = Math.min(24, hourIndex + 1);
    const step = Math.min(remaining, nextBoundary - state.inGameHour);
    if (step <= EPS) {
      state.inGameHour = nextBoundary;
      continue;
    }

    const atHourStart = state.inGameHour <= hourIndex + EPS;
    processClockSlice(state, hourIndex, step, atHourStart, ctx);
    remaining -= step;
  }
}

function processClockSlice(state, hourIndex, step, atHourStart, ctx) {
  const scheduled = isScheduledHour(state, hourIndex);
  if (scheduled && atHourStart) {
    onScheduledHourStart(state, hourIndex, ctx);
  }

  if (state.jobStatus !== JOB_STATUS.RUNNING) {
    state.inGameHour += step;
    return;
  }

  if (scheduled && canBankHours(state)) {
    applyWorkSlice(state, hourIndex, step, ctx);
  } else if (scheduled && state.dayFlags.downtimeHoursRemaining > EPS) {
    consumeDowntime(state, step, ctx);
  }

  state.inGameHour += step;

  if (scheduled && state.inGameHour + EPS >= state.schedule.endHour && hourIndex === state.schedule.endHour - 1) {
    onShiftEnd(state, ctx);
  }

  if (state.inGameHour >= 24 - EPS) {
    rollToNextDay(state);
  }
}

function isScheduledHour(state, hourIndex) {
  return hourIndex >= state.schedule.startHour && hourIndex < state.schedule.endHour;
}

function hasBlockingDecision(state) {
  return state.siteInbox.some((item) => item.type !== 'raise');
}

function canBankHours(state) {
  if (!state.jobSetupComplete) return false;
  if (state.paused) return false;
  if (state.dayFlags.shutDownToday) return false;
  if (state.dayFlags.downtimeHoursRemaining > EPS) return false;
  if (hasBlockingDecision(state)) return false;
  const machine = state.equipment[0];
  if (!machine || !machine.assignedOperatorId) return false;
  const operator = getAssignedOperator(state, machine.id);
  return Boolean(operator);
}

function onScheduledHourStart(state, hourIndex, ctx) {
  if (!state.dayFlags.shiftStartedToday) {
    state.dayFlags.shiftStartedToday = true;
    rollDailyEvents(state, ctx);
  }
  if (!canBankHours(state) && state.dayFlags.downtimeHoursRemaining <= EPS) return;
  if (state.dayFlags.shutDownToday || state.paused || hasBlockingDecision(state)) return;
  if (state.dayFlags.complaintsToday >= ctx.tune.noiseComplaint.maxComplaintsPerDay) return;
  if (!canBankHours(state)) return;

  const machine = state.equipment[0];
  const noiseMul = getMachineCosts(machine, ctx.tune, state).noiseMul;
  const chance = pHour(hourIndex, machine.noiseTier, state.proximity, ctx.tune, noiseMul);
  if (ctx.rng() < chance) {
    triggerNeighborComplaint(state, ctx);
  }
}

function rollDailyEvents(state, ctx) {
  if (!state.jobSetupComplete) return;
  const machine = state.equipment[0];
  const operator = machine ? getAssignedOperator(state, machine.id) : null;
  if (!operator) return;

  if (!state.dayFlags.inspectorRolledToday) {
    state.dayFlags.inspectorRolledToday = true;
    const chance = jobInspectChance(state, ctx.tune);
    if (ctx.rng() < chance) {
      applyInspectorVisit(state, ctx);
    }
  }

  if (state.jobStatus !== JOB_STATUS.RUNNING || state.paused) return;

  const rates = getOperatorRates(state, ctx.tune);
  if (!rates) return;

  if (!state.dayFlags.mistakeRolledToday) {
    state.dayFlags.mistakeRolledToday = true;
    if (ctx.rng() < rates.minorMistakeChance) {
      applyMinorMistake(state, ctx);
    }
  }

  maybeRollUtilityStrike(state, ctx, rates);
}

function maybeRollUtilityStrike(state, ctx, rates) {
  const phase = getCurrentPhase(state, ctx.tune);
  if (
    !state.dayFlags.utilityRolledToday &&
    phase &&
    phase.id === ctx.tune.utilityStrikePhaseNumber
  ) {
    state.dayFlags.utilityRolledToday = true;
    if (ctx.rng() < rates.utilityStrikeChancePhase2) {
      applyUtilityStrike(state, ctx);
    }
  }
}

function applyWorkSlice(state, hourIndex, step, ctx) {
  const rates = getOperatorRates(state, ctx.tune);
  if (!rates) return;
  const machine = state.equipment[0];
  const costs = getActiveMachineCosts(state, ctx.tune);
  const wageCost = rates.wage * step;
  const fuelCost = costs.fuelPerHr * step;
  const wearCost = costs.wearPerHr * step;

  charge(state, wageCost, 'wages', null);
  charge(state, fuelCost, 'fuel', null);
  charge(state, wearCost, 'wear', null);
  if (state.jobStatus !== JOB_STATUS.RUNNING) return;

  const machineHours = step * rates.speedMul;
  bankMachineHours(state, machineHours, ctx);
  addSkillHours(state, rates.operator, machine.type, step, ctx);
  state.scheduledHoursLogged += step;
  void hourIndex;
}

function consumeDowntime(state, step, ctx) {
  const used = Math.min(step, state.dayFlags.downtimeHoursRemaining);
  if (state.dayFlags.downtimePaysWages && used > EPS) {
    const rates = getOperatorRates(state, ctx.tune);
    const machine = state.equipment[0];
    if (rates && machine) {
      const costs = getActiveMachineCosts(state, ctx.tune);
      charge(state, rates.wage * used, 'wages', null);
      charge(state, costs.fuelPerHr * used, 'fuel', null);
      charge(state, costs.wearPerHr * used, 'wear', null);
      if (state.jobStatus === JOB_STATUS.RUNNING) {
        addSkillHours(state, rates.operator, machine.type, used, ctx);
        state.scheduledHoursLogged += used;
      }
    }
  }
  state.dayFlags.downtimeHoursRemaining = Math.max(0, state.dayFlags.downtimeHoursRemaining - used);
  if (state.dayFlags.downtimeHoursRemaining <= EPS) {
    state.dayFlags.downtimePaysWages = false;
  }
}

function bankMachineHours(state, hours, ctx) {
  let remaining = hours;
  const phases = getJobPhases(state, ctx.tune);
  while (remaining > EPS && state.phaseIndex < phases.length) {
    const phase = phases[state.phaseIndex];
    const need = phase.machineHours - state.phaseHoursBanked;
    const applied = Math.min(need, remaining);
    state.phaseHoursBanked += applied;
    state.totalMachineHoursBanked += applied;
    remaining -= applied;
    if (state.phaseHoursBanked + EPS >= phase.machineHours) {
      completePhase(state, phase, ctx);
      const rates = getOperatorRates(state, ctx.tune);
      if (rates) maybeRollUtilityStrike(state, ctx, rates);
    }
  }
}

function completePhase(state, phase, ctx) {
  logEvent(state, 'phase', `${phase.name} complete.`);
  const job = getActiveJob(state, ctx.tune);
  const draws = Array.isArray(job.draws) ? job.draws : [{ afterPhase: 2, amount: ctx.tune.payoutMidDraw }];
  if (!Array.isArray(state.paidDrawPhases)) state.paidDrawPhases = [];
  for (const draw of draws) {
    if (phase.id === draw.afterPhase && !state.paidDrawPhases.includes(phase.id)) {
      credit(state, draw.amount, 'draws', `Mid-job draw received: $${draw.amount}.`);
      state.paidDrawPhases.push(phase.id);
      if (phase.id === 2) state.midDrawPaid = true;
    }
  }
  state.phaseIndex += 1;
  state.phaseHoursBanked = 0;
  if (state.phaseIndex >= getJobPhases(state, ctx.tune).length) {
    finishJob(state, ctx);
  }
}

function finishJob(state, ctx) {
  const job = getActiveJob(state, ctx.tune);
  const finalPayout = Number.isFinite(job.payoutFinal) ? job.payoutFinal : ctx.tune.payoutFinal;
  const onTimeBonus = Number.isFinite(job.onTimeBonus) ? job.onTimeBonus : ctx.tune.onTimeBonus;
  const targetDays = Number.isFinite(job.targetDays) ? job.targetDays : ctx.tune.onTimeBonusMaxDays;
  if (!state.finalPayoutPaid) {
    credit(state, finalPayout, 'finalPayout', `Final payout received: $${finalPayout}.`);
    state.finalPayoutPaid = true;
  }
  if (state.day <= targetDays) {
    credit(
      state,
      onTimeBonus,
      'onTimeBonus',
      `On-time bonus received: $${onTimeBonus}.`,
    );
  }
  repayCreditIfNeeded(state, ctx.tune);
  if (state.cash > ctx.tune.neighborEncounter.bankruptcyThreshold) {
    state.jobStatus = JOB_STATUS.WON;
    state.winSummary = {
      day: state.day,
      cash: state.cash,
      profit: state.cash - ctx.tune.startCash,
      ledger: { ...state.ledger },
    };
    logEvent(state, 'win', `${job.shortName || job.name || 'Job'} complete. Pad signed off.`);
    const settled = settleCompanyAfterJob(state, ctx.tune, ctx.rng);
    Object.assign(state, settled);
  } else {
    failJob(state, ctx, 'Cash at or below zero after final payout.');
  }
}

function repayCreditIfNeeded(state, tune) {
  if (state.creditRepaid) return;
  const principal = Number.isFinite(state.creditPrincipal) ? state.creditPrincipal : 0;
  if (principal <= 0) return;
  const fee = Number.isFinite(state.creditFee)
    ? state.creditFee
    : Math.round(principal * tune.financing.feeRate);
  state.cash -= principal + fee;
  state.ledger.creditPrincipal = (state.ledger.creditPrincipal || 0) + principal;
  state.ledger.financeFee = (state.ledger.financeFee || 0) + fee;
  state.creditRepaid = true;
}

function addSkillHours(state, operator, machineType, hours, ctx) {
  if (!operator.skillHoursByMachine) operator.skillHoursByMachine = {};
  const before = operator.skillHoursByMachine[machineType] || 0;
  const after = before + hours;
  operator.skillHoursByMachine[machineType] = after;
  operator.hoursLogged = (operator.hoursLogged || 0) + hours;

  const beforeTier = skillTierFromHours(before, ctx.tune);
  const afterTier = skillTierFromHours(after, ctx.tune);
  if (beforeTier !== afterTier) {
    logEvent(state, 'skill', `${operator.name} reached ${ctx.tune.operatorTiers[afterTier].name} on this machine.`);
  }

  if (
    !state.officeLaunch &&
    operator.raiseStatus === RAISE_STATUS.NONE &&
    operator.hoursLogged + EPS >= ctx.tune.raiseAtHours
  ) {
    requestRaise(state, operator, ctx);
  }
}

function requestRaise(state, operator, ctx) {
  operator.raiseStatus = RAISE_STATUS.REQUESTED;
  state.pendingRaiseOperatorId = operator.id;
  logEvent(state, 'raise', `${operator.name} asked for a $${ctx.tune.raiseAmount}/hr raise.`);
  if (ctx.away) {
    if (state.awayPolicy === AWAY_POLICY.PLAY_IT_SAFE) {
      grantRaise(state, operator, ctx);
    } else {
      queueDecision(state, {
        type: 'raise',
        title: 'Operator Raise Request',
        body: `${operator.name} asked for a $${ctx.tune.raiseAmount}/hr raise.`,
        choices: [
          { id: DECISION_CHOICE.GRANT_RAISE, label: 'Grant raise' },
          { id: DECISION_CHOICE.REFUSE_RAISE, label: 'Refuse raise' },
        ],
      });
    }
  } else {
    queueDecision(state, {
      type: 'raise',
      title: 'Operator Raise Request',
      body: `${operator.name} asked for a $${ctx.tune.raiseAmount}/hr raise.`,
      choices: [
        { id: DECISION_CHOICE.GRANT_RAISE, label: 'Grant raise' },
        { id: DECISION_CHOICE.REFUSE_RAISE, label: 'Refuse raise' },
      ],
    });
  }
}

function grantRaise(state, operator, ctx) {
  operator.wage += ctx.tune.raiseAmount;
  operator.raiseStatus = RAISE_STATUS.GRANTED;
  state.pendingRaiseOperatorId = null;
  logEvent(state, 'raise', `Granted ${operator.name} a raise to $${operator.wage}/hr.`);
}

function refuseRaise(state, operator, ctx) {
  operator.raiseStatus = RAISE_STATUS.REFUSED;
  state.pendingRaiseOperatorId = operator.id;
  logEvent(state, 'raise', `Refused ${operator.name}'s raise request.`);
}

function onShiftEnd(state, ctx) {
  const operator = getActiveOperator(state);
  if (operator && operator.raiseStatus === RAISE_STATUS.REFUSED && !operator.quitFlag) {
    if (ctx.rng() < ctx.tune.raiseRefuseQuitChance) {
      operatorWalkout(state, operator, ctx);
    } else {
      operator.raiseStatus = RAISE_STATUS.GRANTED;
      logEvent(state, 'raise', `${operator.name} stayed on after the refused raise.`);
    }
  }

  const pendingRaise = state.siteInbox.find((item) => item.type === 'raise');
  if (pendingRaise && state.awayPolicy === AWAY_POLICY.HOLD_FOR_ME) {
    state.paused = true;
    state.dayFlags.raisePausedAtShiftEnd = true;
  }
}

function operatorWalkout(state, operator, ctx) {
  operator.quitFlag = true;
  const machine = state.equipment[0];
  if (machine) machine.assignedOperatorId = null;
  state.activeOperatorId = null;
  state.candidatePoolGeneration += 1;
  state.candidatePool = generateCandidatePool(ctx.tune, ctx.rng, state.candidatePoolGeneration);
  logEvent(state, 'walkout', `${operator.name} quit. The skid steer is idle until a replacement is hired.`);
  checkWalkoutBankruptcy(state, ctx.tune);
}

function triggerNeighborComplaint(state, ctx) {
  state.dayFlags.complaintsToday += 1;
  const job = getActiveJob(state, ctx.tune);
  const vipChance = Number.isFinite(job.vipChance)
    ? job.vipChance
    : ctx.tune.neighborEncounter.vipChance;
  state.pendingNeighbor = {
    identityHidden: true,
    hour: Math.floor(state.inGameHour),
    vipChance,
  };
  if (hasUpgrade(state, 'upg_permit_runner')) {
    state.pendingNeighbor.vipHint = ctx.rng() < vipChance;
    if (ctx.rng() < ctx.tune.officeUpgrades.upg_permit_runner.vipHintChance) {
      state.pendingNeighbor.watchHint = state.pendingNeighbor.vipHint
        ? 'Neighbor Watch: this complainant looks like a VIP or HOA officer.'
        : 'Neighbor Watch: this complainant looks like an ordinary neighbor.';
      logEvent(state, 'neighbor', state.pendingNeighbor.watchHint);
    }
  }
  logEvent(state, 'neighbor', 'A neighbor complained about jobsite noise.');

  if (ctx.away && state.awayPolicy === AWAY_POLICY.PLAY_IT_SAFE) {
    shutDownForDay(state, ctx);
    return;
  }

  queueDecision(state, {
    type: 'neighbor',
    title: 'Pissed-Off Neighbor',
    body: 'A neighbor is angry about the noise. Their identity is hidden until you act.',
    choices: [
      { id: DECISION_CHOICE.SHUT_DOWN, label: 'Shut Down for the Rest of the Day' },
      { id: DECISION_CHOICE.BRIBE, label: `Try to Bribe the Neighbor ($${ctx.tune.neighborEncounter.bribeCost})` },
    ],
  });
  state.paused = true;
}

function shutDownForDay(state, ctx) {
  state.dayFlags.shutDownToday = true;
  state.pendingNeighbor = null;
  logEvent(state, 'neighbor', 'Shut down for the rest of the day. No fine and no inspector spike.');
  void ctx;
}

function resolveBribe(state, ctx) {
  const encounter = ctx.tune.neighborEncounter;
  const job = getActiveJob(state, ctx.tune);
  const vipChance = Number.isFinite(job.vipChance) ? job.vipChance : encounter.vipChance;
  const isVip =
    state.pendingNeighbor && typeof state.pendingNeighbor.vipHint === 'boolean'
      ? state.pendingNeighbor.vipHint
      : ctx.rng() < vipChance;
  if (isVip) {
    const title = encounter.vipTitles[Math.floor(ctx.rng() * encounter.vipTitles.length)];
    charge(state, encounter.vipBackfireFine, 'vipFines', `${title} rejected the bribe. Fine $${encounter.vipBackfireFine}.`);
    state.neighborEscalation += 1;
    state.dayFlags.downtimeHoursRemaining += encounter.vipBackfireDowntimeHrs;
    state.pendingNeighbor = { identityHidden: false, vip: true, title };
    logEvent(
      state,
      'neighbor',
      `${title} backfire: $${encounter.vipBackfireFine} fine and ${encounter.vipBackfireDowntimeHrs} hrs shutdown.`,
    );
    if (state.jobStatus !== JOB_STATUS.RUNNING) return;
    if (encounter.vipBackfireImmediateInspector) {
      applyInspectorVisit(state, ctx);
    }
    return;
  }

  const successChance =
    state.neighborEscalation >= 1
      ? encounter.ordinaryBribeRepeatSuccessChance
      : encounter.ordinaryBribeSuccessChance;
  if (ctx.rng() < successChance) {
    charge(state, encounter.bribeCost, 'bribes', `Paid the neighbor $${encounter.bribeCost}. Work continues.`);
    state.pendingNeighbor = { identityHidden: false, vip: false, bribeSuccess: true };
    return;
  }

  charge(
    state,
    encounter.ordinaryBackfireFine,
    'noiseFines',
    `Neighbor refused the bribe and called code enforcement. Fine $${encounter.ordinaryBackfireFine}.`,
  );
  state.neighborEscalation += 1;
  state.dayFlags.downtimeHoursRemaining += encounter.ordinaryBackfireDowntimeHrs;
  state.dayFlags.neighborInspectorBonusToday += encounter.ordinaryBackfireInspectorBonus;
  state.pendingNeighbor = { identityHidden: false, vip: false, bribeSuccess: false };
  logEvent(
    state,
    'neighbor',
    `Ordinary backfire: $${encounter.ordinaryBackfireFine} citation and ${encounter.ordinaryBackfireDowntimeHrs} hrs stop-work.`,
  );
  if (state.jobStatus !== JOB_STATUS.RUNNING) return;
  maybeExtraInspectorRoll(state, ctx);
}

function maybeExtraInspectorRoll(state, ctx) {
  if (state.dayFlags.inspectorVisitedToday) return;
  const chance = jobInspectChance(state, ctx.tune);
  if (ctx.rng() < chance) {
    applyInspectorVisit(state, ctx);
  }
}

function applyInspectorVisit(state, ctx) {
  state.dayFlags.inspectorVisitedToday = true;
  if (!state.hasPermit) {
    logEvent(state, 'inspector', 'Inspector arrived at an unpermitted site.');
    if (ctx.away && state.awayPolicy === AWAY_POLICY.PLAY_IT_SAFE) {
      payUnpermittedStopWork(state, ctx);
      return;
    }
    state.pendingStopWork = true;
    queueDecision(state, {
      type: 'stopWork',
      title: 'Unpermitted Stop-Work Order',
      body: `Pay the $${unpermittedAmounts(state, ctx.tune).fine} fine and $${unpermittedAmounts(state, ctx.tune).doubledPermit} doubled permit to resume.`,
      choices: [{ id: DECISION_CHOICE.PAY_STOP_WORK, label: 'Pay fine and permit' }],
    });
    state.paused = true;
    return;
  }

  const violationChance = state.safetyPrep
    ? ctx.tune.inspection.violationChanceWithPrep
    : ctx.tune.inspection.violationChanceNoPrep;
  if (ctx.rng() >= violationChance) {
    logEvent(state, 'inspector', 'Inspector visit: clean pass.');
    return;
  }

  const keys = ctx.tune.inspection.safetyViolationOrder;
  const key = keys[Math.floor(ctx.rng() * keys.length)];
  const violation = ctx.tune.inspection.safetyViolations[key];
  charge(state, violation.fine, 'safetyFines', `Site safety violation: ${violation.label}. Fine $${violation.fine}.`);
  state.dayFlags.downtimeHoursRemaining += violation.downtimeHrs;
  logEvent(
    state,
    'inspector',
    `${violation.label}. ${violation.downtimeHrs} hr downtime.`,
  );
}

function payUnpermittedStopWork(state, ctx) {
  const amounts = unpermittedAmounts(state, ctx.tune);
  const total = amounts.fine + amounts.doubledPermit;
  charge(state, amounts.fine, 'unpermittedFines', `Unpermitted fine $${amounts.fine}.`);
  if (state.jobStatus !== JOB_STATUS.RUNNING) return;
  charge(
    state,
    amounts.doubledPermit,
    'permit',
    `Doubled permit fee $${amounts.doubledPermit}.`,
  );
  state.hasPermit = true;
  state.permitStatus = PERMIT_STATUS.PERMITTED;
  state.pendingStopWork = false;
  state.dayFlags.downtimeHoursRemaining += ctx.tune.unpermittedStopWorkHours;
  logEvent(state, 'inspector', `Stop-work paid ($${total}). Permit is now active. ${ctx.tune.unpermittedStopWorkHours} hrs lost.`);
}

function applyMinorMistake(state, ctx) {
  const min = ctx.tune.minorMistakeHoursLostMin;
  const max = ctx.tune.minorMistakeHoursLostMax;
  let lost = min + Math.floor(ctx.rng() * (max - min + 1));
  if (hasUpgrade(state, 'upg_service_truck')) {
    lost *= ctx.tune.officeUpgrades.upg_service_truck.mistakeDowntimeMul;
  }
  state.dayFlags.downtimeHoursRemaining += lost;
  state.dayFlags.downtimePaysWages = true;
  logEvent(state, 'mistake', `Minor operator mistake. Lost ${lost} hrs. Wages and fuel still paid.`);
}

function applyUtilityStrike(state, ctx) {
  const water = ctx.rng() < ctx.tune.utilityStrikeWater.chance;
  if (water) {
    charge(
      state,
      ctx.tune.utilityStrikeWater.cost,
      'utilityWater',
      `Water line strike. Repair $${ctx.tune.utilityStrikeWater.cost}.`,
    );
    state.dayFlags.downtimeHoursRemaining += ctx.tune.utilityStrikeWater.downtimeHrs;
    logEvent(
      state,
      'utility',
      `Hit a water line. ${ctx.tune.utilityStrikeWater.downtimeHrs} hrs downtime.`,
    );
  } else {
    charge(
      state,
      ctx.tune.utilityStrikeElectric.cost,
      'utilityElectric',
      `Electrical line strike. Repair $${ctx.tune.utilityStrikeElectric.cost}.`,
    );
    state.dayFlags.downtimeHoursRemaining += ctx.tune.utilityStrikeElectric.downtimeHrs;
    logEvent(
      state,
      'utility',
      `Hit an electrical line. ${ctx.tune.utilityStrikeElectric.downtimeHrs} hrs downtime.`,
    );
  }
}

function applyDecision(state, item, choiceId, ctx) {
  if (item.type === 'neighbor') {
    if (choiceId === DECISION_CHOICE.BRIBE || choiceId === 'bribe') {
      resolveBribe(state, ctx);
    } else {
      shutDownForDay(state, ctx);
    }
    return;
  }
  if (item.type === 'raise') {
    const operator = state.operators.find((op) => op.id === state.pendingRaiseOperatorId) || getActiveOperator(state);
    if (!operator) return;
    if (choiceId === DECISION_CHOICE.GRANT_RAISE || choiceId === 'grant' || choiceId === 'grantRaise') {
      grantRaise(state, operator, ctx);
    } else {
      refuseRaise(state, operator, ctx);
    }
    state.dayFlags.raisePausedAtShiftEnd = false;
    return;
  }
  if (item.type === 'stopWork') {
    payUnpermittedStopWork(state, ctx);
  }
}

function queueDecision(state, spec) {
  const id = `inbox-${state.nextEventSeq}`;
  state.nextEventSeq += 1;
  state.siteInbox = [
    ...state.siteInbox,
    {
      id,
      type: spec.type,
      title: spec.title,
      body: spec.body,
      choices: spec.choices,
      createdAt: Date.now(),
    },
  ];
}

function charge(state, amount, ledgerKey, message) {
  if (!Number.isFinite(amount) || amount === 0) return;
  state.cash -= amount;
  if (ledgerKey && state.ledger[ledgerKey] != null) {
    state.ledger[ledgerKey] += amount;
  }
  if (message) logEvent(state, 'cost', message);
  checkBankruptcy(state, TUNE, message || ledgerCostLabel(ledgerKey) || 'Cost');
}

function ledgerCostLabel(ledgerKey) {
  const labels = {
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
  return labels[ledgerKey] || ledgerKey || '';
}

function credit(state, amount, ledgerKey, message) {
  if (!Number.isFinite(amount) || amount === 0) return;
  state.cash += amount;
  if (ledgerKey && state.ledger[ledgerKey] != null) {
    state.ledger[ledgerKey] += amount;
  }
  if (message) logEvent(state, 'payout', message);
}

function checkBankruptcy(state, tune, reason) {
  if (state.jobStatus !== JOB_STATUS.RUNNING) return;
  if (state.cash <= tune.neighborEncounter.bankruptcyThreshold) {
    failJob(state, { tune }, reason || 'Cash at or below zero.');
  }
}

function checkWalkoutBankruptcy(state, tune) {
  if (state.jobStatus !== JOB_STATUS.RUNNING) return;
  const living = state.operators.find((op) => !op.quitFlag);
  if (living) return;
  if (state.operators.length === 0) return;
  if (state.cash < tune.cheapestHireFee) {
    failJob(state, { tune }, 'Operator quit and cash is below the cheapest replacement hire fee.');
  }
}

const AUTOPSY_COST_LABELS = {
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

function jobCostLines(state) {
  const ledger = (state && state.ledger) || {};
  return Object.keys(AUTOPSY_COST_LABELS)
    .filter((key) => Number(ledger[key]) > 0)
    .map((key) => ({ key, label: AUTOPSY_COST_LABELS[key], amount: ledger[key] }))
    .sort((a, b) => b.amount - a.amount);
}

function sumCostLines(lines) {
  return (lines || []).reduce((sum, hit) => sum + (Number(hit.amount) || 0), 0);
}

function bankruptcyHeadline(reason, hits) {
  const text = String(reason || '').trim();
  if (text && /[.!?]$/.test(text) && text.split(/\s+/).length >= 4) return text;
  const label = text || (hits && hits[0] && hits[0].label) || 'Job costs';
  return `${label} drained the last of your cash.`;
}

export function buildBankruptcyAutopsy(state, reason) {
  const costLines = jobCostLines(state);
  const hits = costLines.slice(0, 5);
  const headline = bankruptcyHeadline(reason, costLines);
  return {
    reason: headline,
    cash: state.cash,
    day: state.day,
    topCostHits: hits,
    costLines,
    totalCosts: sumCostLines(costLines),
    ledger: { ...state.ledger },
  };
}

function failJob(state, ctx, reason) {
  state.jobStatus = JOB_STATUS.FAILED;
  state.paused = true;
  state.jobAutopsy = buildBankruptcyAutopsy(state, reason);
  logEvent(state, 'fail', `Out of Business. ${state.jobAutopsy.reason}`);
}

function topCostHits(state) {
  return jobCostLines(state).slice(0, 5);
}

function rollToNextDay(state) {
  state.day += 1;
  state.inGameHour = 0;
  const held = state.dayFlags.downtimeHoursRemaining;
  state.dayFlags = emptyDayFlags();
  state.dayFlags.downtimeHoursRemaining = 0;
  void held;
}

function logEvent(state, type, message) {
  const id = `evt-${state.nextEventSeq}`;
  state.nextEventSeq += 1;
  state.eventLog = [
    ...state.eventLog,
    {
      id,
      at: Date.now(),
      day: state.day,
      type,
      message,
    },
  ];
}

export {
  JOB_STATUS,
  PERMIT_STATUS,
  AWAY_POLICY,
  DECISION_CHOICE,
  getPadStage,
  getCurrentPhase,
  generateCandidatePool,
};
