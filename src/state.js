/**
 * Game state schema and initial-state factory.
 * Gameplay numbers come from TUNE. Schema version supports later migrations.
 */

import { TUNE } from './tune.js';

/** Lightweight schema version for safe future migrations. */
export const SCHEMA_VERSION = 2;
export const SAVE_VERSION = 2;

export const SCREEN = {
  OFFICE: 'office',
  JOB: 'job',
};

export const FINANCING = {
  CASH: 'cash',
  CREDIT: 'credit',
};

export const PERMIT_STATUS = {
  UNDECIDED: 'undecided',
  PERMITTED: 'permitted',
  UNPERMITTED: 'unpermitted',
};

export const JOB_STATUS = {
  RUNNING: 'running',
  WON: 'won',
  FAILED: 'failed',
};

export const RAISE_STATUS = {
  NONE: 'none',
  REQUESTED: 'requested',
  GRANTED: 'granted',
  REFUSED: 'refused',
};

export const AWAY_POLICY = {
  PLAY_IT_SAFE: 'playItSafe',
  HOLD_FOR_ME: 'holdForMe',
};

export const DECISION_CHOICE = {
  SHUT_DOWN: 'shutDown',
  BRIBE: 'bribe',
  GRANT_RAISE: 'grantRaise',
  REFUSE_RAISE: 'refuseRaise',
  PAY_STOP_WORK: 'payStopWork',
};

/**
 * Deep-clone a JSON-safe state object.
 * @param {object} state
 * @returns {object}
 */
export function cloneState(state) {
  return structuredClone(state);
}

/**
 * Look up the currently selected operator, if any.
 * @param {object} state
 * @returns {object|null}
 */
export function getActiveOperator(state) {
  if (!state || !state.activeOperatorId) return null;
  return state.operators.find((op) => op.id === state.activeOperatorId) || null;
}

/**
 * Look up the operator assigned to a machine, if any.
 * @param {object} state
 * @param {string} equipmentId
 * @returns {object|null}
 */
export function getAssignedOperator(state, equipmentId) {
  const machine = state.equipment.find((item) => item.id === equipmentId);
  if (!machine || !machine.assignedOperatorId) return null;
  return (
    state.operators.find(
      (op) => op.id === machine.assignedOperatorId && !op.quitFlag,
    ) || null
  );
}

/**
 * Current phase definition from TUNE, or null when the job is complete.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {object|null}
 */
export function getCurrentPhase(state, tune = TUNE) {
  const phases = getJobPhases(state, tune);
  return phases[state.phaseIndex] || null;
}

/**
 * Pad art stage: 0 Raw Lot through 4 Compacted Pad.
 * Stage equals the number of completed phases.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {number}
 */
export function getPadStage(state, tune = TUNE) {
  const phases = getJobPhases(state, tune);
  if (state.jobStatus === JOB_STATUS.WON) return phases.length;
  return Math.max(0, Math.min(state.phaseIndex, phases.length));
}

/**
 * Resolve a job definition from TUNE by id or alias.
 * @param {string|null|undefined} jobId
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function getJobDefinition(jobId, tune = TUNE) {
  const jobs = tune.jobs || {};
  if (jobId && jobs[jobId]) return jobs[jobId];
  const order = tune.jobOrder || Object.keys(jobs);
  for (const id of order) {
    const job = jobs[id];
    if (job && Array.isArray(job.aliases) && job.aliases.includes(jobId)) return job;
  }
  return jobs[tune.defaultJobId] || {
    id: tune.jobId,
    name: tune.jobName,
    tier: 1,
    phases: tune.phases,
    totalMachineHours: tune.totalMachineHours,
    targetDays: tune.onTimeBonusMaxDays,
    proximity: tune.defaultProximity,
    permitCost: tune.permitCost,
    draws: [{ afterPhase: 2, amount: tune.payoutMidDraw }],
    payoutFinal: tune.payoutFinal,
    onTimeBonus: tune.onTimeBonus,
    vipChance: tune.neighborEncounter.vipChance,
    utilityStrikeMul: 1,
    inspectorDailyBonus: 0,
    requiredMachineTypes: [tune.startingMachineType],
    miniExSpeedBonus: 0,
    skidSpeedMul: 1,
  };
}

/**
 * Active job definition for the current state.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function getActiveJob(state, tune = TUNE) {
  return getJobDefinition(state && (state.activeJobId || state.jobId), tune);
}

/**
 * Phase list for the active job.
 * @param {object} state
 * @param {typeof TUNE} [tune]
 * @returns {object[]}
 */
export function getJobPhases(state, tune = TUNE) {
  const job = getActiveJob(state, tune);
  if (job && Array.isArray(job.phases) && job.phases.length > 0) return job.phases;
  return tune.phases || tune.PHASES || [];
}

/**
 * Crew XP level from cumulative machine hours.
 * @param {number} hours
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function crewLevelFromHours(hours, tune = TUNE) {
  const levels = (tune.crewProgression && tune.crewProgression.levels) || [];
  const value = Number.isFinite(hours) ? hours : 0;
  let current = levels[0] || {
    level: 1,
    id: 'beginner',
    title: 'Beginner',
    hoursToReach: 0,
    speedMul: 0.85,
    minorMistakeChance: 0.25,
    utilityStrikeChancePhase2: 0.25,
    raiseAsk: 0,
  };
  for (const level of levels) {
    if (value + 1e-9 >= level.hoursToReach) current = level;
  }
  return current;
}

/**
 * Skill tier key from hours logged on a machine type.
 * @param {number} hours
 * @param {typeof TUNE} [tune]
 * @returns {string}
 */
export function skillTierFromHours(hours, tune = TUNE) {
  const value = Number.isFinite(hours) ? hours : 0;
  if (value >= tune.skillHourThresholds.experienced) return 'experienced';
  if (value >= tune.skillHourThresholds.intermediate) return 'intermediate';
  return 'beginner';
}

/**
 * Build a 3-tier candidate pool: Beginner, Intermediate, Experienced.
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @param {number} [seedOffset]
 * @returns {object[]}
 */
export function generateCandidatePool(tune = TUNE, rng = Math.random, seedOffset = 0) {
  const names = tune.candidateNamePool;
  const usedNames = new Set();
  return tune.operatorTierOrder.map((tierId, index) => {
    const tier = tune.operatorTiers[tierId];
    let nameIndex = Math.floor(rng() * names.length + seedOffset + index) % names.length;
    let guard = 0;
    while (usedNames.has(names[nameIndex]) && guard < names.length) {
      nameIndex = (nameIndex + 1) % names.length;
      guard += 1;
    }
    usedNames.add(names[nameIndex]);
    const machineType = tune.startingMachineType;
    return {
      id: `cand-${tierId}-${seedOffset}-${index}`,
      name: names[nameIndex],
      tier: tierId,
      tierName: tier.name,
      wage: tier.wagePerHr,
      hireCost: tier.hireFee,
      hireFee: tier.hireFee,
      speedMul: tier.speedMul,
      minorMistakeChance: tier.minorMistakeChance,
      utilityStrikeChancePhase2: tier.utilityStrikeChancePhase2,
      skillHoursByMachine: { [machineType]: tier.startingSkillHours },
      primaryMachine: machineType,
      riskRating: tierId === 'beginner' ? 'high' : tierId === 'intermediate' ? 'medium' : 'low',
    };
  });
}

function emptyDayFlags() {
  return {
    complaintsToday: 0,
    inspectorRolledToday: false,
    inspectorVisitedToday: false,
    neighborInspectorBonusToday: 0,
    utilityRolledToday: false,
    mistakeRolledToday: false,
    shiftStartedToday: false,
    shutDownToday: false,
    downtimeHoursRemaining: 0,
    downtimePaysWages: false,
    raisePausedAtShiftEnd: false,
  };
}

function emptyLedger() {
  return {
    permit: 0,
    safetyPrep: 0,
    machineUpfront: 0,
    hireFees: 0,
    wages: 0,
    fuel: 0,
    wear: 0,
    bribes: 0,
    noiseFines: 0,
    vipFines: 0,
    unpermittedFines: 0,
    safetyFines: 0,
    utilityWater: 0,
    utilityElectric: 0,
    draws: 0,
    finalPayout: 0,
    onTimeBonus: 0,
    financeFee: 0,
    creditPrincipal: 0,
    machinePurchases: 0,
    upgradePurchases: 0,
  };
}

/**
 * Empty persistent company fields for a new save.
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function emptyCompanyFields(tune = TUNE) {
  return {
    saveVersion: SAVE_VERSION,
    companyCash: tune.startCash,
    unlockedTier: 1,
    ownedMachines: [],
    crewRoster: [],
    maxRosterSize: tune.defaultMaxRosterSize || 2,
    officeUpgrades: [],
    jobHistory: [],
    preJobSnapshot: null,
    preJobCash: null,
    screen: SCREEN.OFFICE,
    officeLaunch: false,
    activeJobId: tune.defaultJobId || 'job_01_house_pad',
    financingMode: FINANCING.CASH,
    creditPrincipal: 0,
    creditFee: 0,
    creditRepaid: false,
    assignedMachineIds: [],
    assignedRosterIds: [],
    pendingOfficeRaises: [],
    candidateRefreshCredits: 0,
    settledJob: false,
    lastJobAutopsy: null,
  };
}

/**
 * Build a fresh Level 1 job state from TUNE.
 * @param {number} [now]
 * @param {typeof TUNE} [tune]
 * @param {() => number} [rng]
 * @returns {object}
 */
export function createInitialState(now = Date.now(), tune = TUNE, rng = Math.random) {
  const machineId = tune.startingMachineId;
  const machineType = tune.startingMachineType;
  const noiseTier = tune.defaultNoiseTier;

  return {
    schemaVersion: SCHEMA_VERSION,
    ...emptyCompanyFields(tune),
    cash: tune.startCash,
    day: 1,
    inGameHour: tune.baselineScheduleStart,
    schedule: {
      startHour: tune.baselineScheduleStart,
      endHour: tune.baselineScheduleEnd,
    },
    permitStatus: PERMIT_STATUS.UNDECIDED,
    hasPermit: false,
    safetyPrep: false,
    jobSetupComplete: false,
    proximity: tune.defaultProximity,
    phaseIndex: 0,
    phaseHoursBanked: 0,
    totalMachineHoursBanked: 0,
    scheduledHoursLogged: 0,
    equipment: [
      {
        id: machineId,
        type: machineType,
        name: tune.startingMachineName,
        noiseTier,
        assignedOperatorId: null,
      },
    ],
    operators: [],
    activeOperatorId: null,
    candidatePool: generateCandidatePool(tune, rng, 0),
    candidatePoolGeneration: 0,
    awayPolicy: tune.defaultAwayPolicy,
    eventLog: [],
    siteInbox: [],
    lastTickAt: now,
    jobStatus: JOB_STATUS.RUNNING,
    speedMultiplier: tune.defaultSpeedMultiplier,
    neighborEscalation: 0,
    pendingNeighbor: null,
    pendingRaiseOperatorId: null,
    pendingStopWork: false,
    dayFlags: emptyDayFlags(),
    ledger: emptyLedger(),
    jobAutopsy: null,
    winSummary: null,
    midDrawPaid: false,
    finalPayoutPaid: false,
    rngSeed: Math.floor((now % 2147483647) + 1),
    rngState: Math.floor((now % 2147483647) + 1),
    nextEventSeq: 1,
    paused: false,
  };
}

/**
 * Fill missing fields on a loaded save so older or partial payloads stay usable.
 * @param {object|null|undefined} raw
 * @param {number} [now]
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function normalizeState(raw, now = Date.now(), tune = TUNE) {
  const fresh = createInitialState(now, tune);
  if (!raw || typeof raw !== 'object') return fresh;

  const migrated = migrateSaveToV2(raw, tune);
  const merged = {
    ...fresh,
    ...migrated,
    schedule: {
      ...fresh.schedule,
      ...(migrated.schedule && typeof migrated.schedule === 'object' ? migrated.schedule : {}),
    },
    equipment: Array.isArray(migrated.equipment) ? migrated.equipment : fresh.equipment,
    operators: Array.isArray(migrated.operators) ? migrated.operators : fresh.operators,
    candidatePool: Array.isArray(migrated.candidatePool) ? migrated.candidatePool : fresh.candidatePool,
    eventLog: Array.isArray(migrated.eventLog) ? migrated.eventLog : [],
    siteInbox: Array.isArray(migrated.siteInbox) ? migrated.siteInbox : [],
    ownedMachines: Array.isArray(migrated.ownedMachines) ? migrated.ownedMachines : [],
    crewRoster: Array.isArray(migrated.crewRoster) ? migrated.crewRoster : [],
    officeUpgrades: Array.isArray(migrated.officeUpgrades) ? migrated.officeUpgrades : [],
    jobHistory: Array.isArray(migrated.jobHistory) ? migrated.jobHistory : [],
    pendingOfficeRaises: Array.isArray(migrated.pendingOfficeRaises) ? migrated.pendingOfficeRaises : [],
    assignedMachineIds: Array.isArray(migrated.assignedMachineIds) ? migrated.assignedMachineIds : [],
    assignedRosterIds: Array.isArray(migrated.assignedRosterIds) ? migrated.assignedRosterIds : [],
    dayFlags: {
      ...emptyDayFlags(),
      ...(migrated.dayFlags && typeof migrated.dayFlags === 'object' ? migrated.dayFlags : {}),
    },
    ledger: {
      ...emptyLedger(),
      ...(migrated.ledger && typeof migrated.ledger === 'object' ? migrated.ledger : {}),
    },
  };

  merged.schemaVersion = SCHEMA_VERSION;
  merged.saveVersion = SAVE_VERSION;
  if (!Number.isFinite(merged.lastTickAt)) merged.lastTickAt = now;
  const speeds = tune.testSpeedMultipliers || tune.TEST_SPEED_MULTIPLIERS;
  if (!speeds.includes(merged.speedMultiplier)) {
    merged.speedMultiplier = tune.defaultSpeedMultiplier;
  }
  if (!merged.equipment[0]) merged.equipment = fresh.equipment;
  if (!merged.equipment[0].noiseTier) {
    merged.equipment[0].noiseTier = tune.defaultNoiseTier;
  }
  if (merged.permitStatus === PERMIT_STATUS.PERMITTED) merged.hasPermit = true;
  if (!Number.isFinite(merged.companyCash)) {
    merged.companyCash = Number.isFinite(merged.cash) ? merged.cash : tune.startCash;
  }
  if (!Number.isFinite(merged.cash)) merged.cash = merged.companyCash;
  if (!merged.activeJobId) merged.activeJobId = tune.defaultJobId;
  if (!merged.screen) {
    merged.screen = merged.jobSetupComplete ? SCREEN.JOB : SCREEN.OFFICE;
  }
  if (!Number.isFinite(merged.maxRosterSize)) {
    merged.maxRosterSize = tune.defaultMaxRosterSize || 2;
  }
  if (!Number.isFinite(merged.unlockedTier)) merged.unlockedTier = 1;
  return merged;
}

/**
 * Upgrade a v1 or incomplete Level 1 save into CompanyState v2.
 * Carries cash, job progress, and hired operators without wiping arrays.
 * @param {object} raw
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function migrateSaveToV2(raw, tune = TUNE) {
  if (!raw || typeof raw !== 'object') return emptyCompanyFields(tune);
  const next = { ...raw };
  const version = Number(next.saveVersion || next.schemaVersion || 1);
  const hasCompany =
    Number.isFinite(next.companyCash) &&
    Array.isArray(next.ownedMachines) &&
    Array.isArray(next.crewRoster) &&
    Array.isArray(next.officeUpgrades) &&
    Array.isArray(next.jobHistory);

  if (version >= SAVE_VERSION && hasCompany) {
    next.saveVersion = SAVE_VERSION;
    next.schemaVersion = SCHEMA_VERSION;
    return next;
  }

  const activeJob = next.jobSetupComplete === true && next.jobStatus === JOB_STATUS.RUNNING;
  let cash = Number.isFinite(next.cash) ? next.cash : tune.startCash;
  if (!activeJob && cash < tune.startCash && !Number.isFinite(next.companyCash)) {
    cash = Math.max(cash, tune.startCash);
  }
  if (!activeJob && !Number.isFinite(next.cash) && !Number.isFinite(next.companyCash)) {
    cash = tune.startCash;
  }

  next.cash = Number.isFinite(next.cash) ? next.cash : cash;
  next.companyCash = Number.isFinite(next.companyCash) ? next.companyCash : next.cash;
  if (!activeJob && next.companyCash < tune.startCash && version < SAVE_VERSION) {
    next.companyCash = Math.max(next.companyCash, tune.startCash);
    if (!Number.isFinite(raw.cash) || raw.cash < tune.startCash) {
      next.cash = next.companyCash;
    }
  }

  next.ownedMachines = Array.isArray(next.ownedMachines) ? next.ownedMachines : [];
  next.officeUpgrades = Array.isArray(next.officeUpgrades) ? next.officeUpgrades : [];
  next.jobHistory = Array.isArray(next.jobHistory) ? next.jobHistory : [];
  next.pendingOfficeRaises = Array.isArray(next.pendingOfficeRaises) ? next.pendingOfficeRaises : [];
  next.assignedMachineIds = Array.isArray(next.assignedMachineIds) ? next.assignedMachineIds : [];
  next.assignedRosterIds = Array.isArray(next.assignedRosterIds) ? next.assignedRosterIds : [];
  next.maxRosterSize = Number.isFinite(next.maxRosterSize)
    ? next.maxRosterSize
    : tune.defaultMaxRosterSize || 2;
  next.unlockedTier = Number.isFinite(next.unlockedTier) ? next.unlockedTier : 1;
  next.preJobSnapshot = next.preJobSnapshot || null;
  next.preJobCash = Number.isFinite(next.preJobCash) ? next.preJobCash : null;
  next.financingMode = next.financingMode || FINANCING.CASH;
  next.creditPrincipal = Number.isFinite(next.creditPrincipal) ? next.creditPrincipal : 0;
  next.creditFee = Number.isFinite(next.creditFee) ? next.creditFee : 0;
  next.creditRepaid = Boolean(next.creditRepaid);
  next.officeLaunch = Boolean(next.officeLaunch);
  next.settledJob = Boolean(next.settledJob);
  next.candidateRefreshCredits = Number.isFinite(next.candidateRefreshCredits)
    ? next.candidateRefreshCredits
    : 0;
  next.activeJobId = next.activeJobId || tune.defaultJobId;
  next.screen = next.jobSetupComplete ? SCREEN.JOB : SCREEN.OFFICE;

  if (!Array.isArray(next.crewRoster) || next.crewRoster.length === 0) {
    const living = Array.isArray(next.operators)
      ? next.operators.filter((op) => op && !op.quitFlag)
      : [];
    next.crewRoster = living.map((op) => rosterFromOperator(op, tune));
  } else {
    next.crewRoster = next.crewRoster;
  }

  next.saveVersion = SAVE_VERSION;
  next.schemaVersion = SCHEMA_VERSION;
  return next;
}

/**
 * Convert a job operator into a persistent roster record.
 * @param {object} operator
 * @param {typeof TUNE} [tune]
 * @returns {object}
 */
export function rosterFromOperator(operator, tune = TUNE) {
  const hours = Number.isFinite(operator.totalMachineHrs)
    ? operator.totalMachineHrs
    : Number.isFinite(operator.hoursLogged)
      ? operator.hoursLogged
      : 0;
  const level = crewLevelFromHours(hours, tune);
  return {
    id: operator.id,
    name: operator.name,
    wage: Number.isFinite(operator.wage) ? operator.wage : tune.crewProgression.startingWage,
    totalMachineHrs: hours,
    level: operator.level || level.level,
    title: operator.title || level.title,
    skillHoursByMachine: { ...(operator.skillHoursByMachine || {}) },
    primaryMachine: operator.primaryMachine || tune.startingMachineType,
    moraleBoostNextJob: Boolean(operator.moraleBoostNextJob),
    pendingRaise: Boolean(operator.pendingRaise),
    raiseAsk: Number.isFinite(operator.raiseAsk) ? operator.raiseAsk : 0,
    hoursAtLastRaiseAsk: Number.isFinite(operator.hoursAtLastRaiseAsk)
      ? operator.hoursAtLastRaiseAsk
      : hours,
    hiredTier: operator.tier || level.id,
  };
}

export { emptyDayFlags, emptyLedger };
