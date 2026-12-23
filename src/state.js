/**
 * Game state schema and initial-state factory.
 * Gameplay numbers come from TUNE. Schema version supports later migrations.
 */

import { TUNE } from './tune.js';

/** Lightweight schema version for safe future migrations. */
export const SCHEMA_VERSION = 2;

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
  const phases = tune.phases || tune.PHASES;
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
  const phases = tune.phases || tune.PHASES;
  if (state.jobStatus === JOB_STATUS.WON) return phases.length;
  return Math.max(0, Math.min(state.phaseIndex, phases.length));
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

  const merged = {
    ...fresh,
    ...raw,
    schedule: {
      ...fresh.schedule,
      ...(raw.schedule && typeof raw.schedule === 'object' ? raw.schedule : {}),
    },
    equipment: Array.isArray(raw.equipment) ? raw.equipment : fresh.equipment,
    operators: Array.isArray(raw.operators) ? raw.operators : fresh.operators,
    candidatePool: Array.isArray(raw.candidatePool) ? raw.candidatePool : fresh.candidatePool,
    eventLog: Array.isArray(raw.eventLog) ? raw.eventLog : [],
    siteInbox: Array.isArray(raw.siteInbox) ? raw.siteInbox : [],
    dayFlags: {
      ...emptyDayFlags(),
      ...(raw.dayFlags && typeof raw.dayFlags === 'object' ? raw.dayFlags : {}),
    },
    ledger: {
      ...emptyLedger(),
      ...(raw.ledger && typeof raw.ledger === 'object' ? raw.ledger : {}),
    },
  };

  merged.schemaVersion = SCHEMA_VERSION;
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
  return merged;
}

export { emptyDayFlags, emptyLedger };
