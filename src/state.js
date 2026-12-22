/**
 * Game state schema and initial-state factory.
 * Gameplay numbers come from TUNE. Schema version supports later migrations.
 */

import { TUNE } from './tune.js';

/** Lightweight schema version for safe future migrations. */
export const SCHEMA_VERSION = 1;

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

/**
 * @typedef {Object} Schedule
 * @property {number} startHour Inclusive start hour on a 24-hour clock.
 * @property {number} endHour Exclusive end hour on a 24-hour clock.
 *
 * @typedef {Object} Equipment
 * @property {string} id
 * @property {string} type Machine type key, for example skidSteer.
 * @property {string} name
 * @property {string|null} assignedOperatorId
 *
 * @typedef {Object} Operator
 * @property {string} id
 * @property {string} name
 * @property {number} wage Hourly wage.
 * @property {Record<string, number>} skillHoursByMachine Hours logged per machine type.
 * @property {string} raiseStatus One of RAISE_STATUS.
 * @property {boolean} quitFlag
 *
 * @typedef {Object} HireCandidate
 * @property {string} id
 * @property {string} name
 * @property {number} wage
 * @property {Record<string, number>} skillHoursByMachine
 * @property {string} [tier] Optional hiring tier label for issue #9.
 * @property {number} [hireCost] Optional upfront hire cost for issue #9.
 *
 * @typedef {Object} EventLogEntry
 * @property {string} id
 * @property {number} at Real-time timestamp in milliseconds.
 * @property {number} day
 * @property {string} type
 * @property {string} message
 *
 * @typedef {Object} InboxItem
 * @property {string} id
 * @property {string} type Decision type, for example neighbor, raise, or stopWork.
 * @property {string} title
 * @property {string} body
 * @property {Array<{id: string, label: string}>} choices
 * @property {number} createdAt
 *
 * @typedef {Object} GameState
 * @property {number} schemaVersion
 * @property {number} cash
 * @property {number} day In-game day, starting at 1.
 * @property {number} inGameHour Clock hour, may be fractional during a tick.
 * @property {Schedule} schedule
 * @property {string} permitStatus One of PERMIT_STATUS.
 * @property {number} phaseIndex Zero-based index into TUNE.PHASES.
 * @property {number} phaseHoursBanked Machine-hours banked in the current phase.
 * @property {Equipment[]} equipment
 * @property {Operator[]} operators
 * @property {string|null} activeOperatorId
 * @property {HireCandidate[]} candidatePool Hiring pool reserved for issue #9.
 * @property {string} awayPolicy One of AWAY_POLICY.
 * @property {EventLogEntry[]} eventLog Shift Summary feed.
 * @property {InboxItem[]} siteInbox Pending player decisions.
 * @property {number} lastTickAt Real-time timestamp of the last sim tick.
 * @property {string} jobStatus One of JOB_STATUS.
 * @property {number} speedMultiplier Test speed from TUNE.TEST_SPEED_MULTIPLIERS.
 */

/**
 * Deep-clone a JSON-safe state object.
 * @param {GameState} state
 * @returns {GameState}
 */
export function cloneState(state) {
  return structuredClone(state);
}

/**
 * Look up the currently selected operator, if any.
 * @param {GameState} state
 * @returns {Operator|null}
 */
export function getActiveOperator(state) {
  if (!state || !state.activeOperatorId) return null;
  return state.operators.find((op) => op.id === state.activeOperatorId) || null;
}

/**
 * Look up the operator assigned to a machine, if any.
 * @param {GameState} state
 * @param {string} equipmentId
 * @returns {Operator|null}
 */
export function getAssignedOperator(state, equipmentId) {
  const machine = state.equipment.find((item) => item.id === equipmentId);
  if (!machine || !machine.assignedOperatorId) return null;
  return state.operators.find((op) => op.id === machine.assignedOperatorId) || null;
}

/**
 * Current phase definition from TUNE, or null when the job is complete.
 * @param {GameState} state
 * @param {typeof TUNE} [tune]
 * @returns {import('./tune.js').TunePhase|null}
 */
export function getCurrentPhase(state, tune = TUNE) {
  return tune.PHASES[state.phaseIndex] || null;
}

/**
 * Pad art stage: 0 Raw Lot through 4 Compacted Pad.
 * Stage equals the number of completed phases.
 * @param {GameState} state
 * @param {typeof TUNE} [tune]
 * @returns {number}
 */
export function getPadStage(state, tune = TUNE) {
  if (state.jobStatus === JOB_STATUS.WON) return tune.PHASES.length;
  return Math.max(0, Math.min(state.phaseIndex, tune.PHASES.length));
}

/**
 * Build a fresh Level 1 job state from TUNE.
 * @param {number} [now]
 * @param {typeof TUNE} [tune]
 * @returns {GameState}
 */
export function createInitialState(now = Date.now(), tune = TUNE) {
  const operatorId = 'op-starter';
  const machineId = 'eq-skid-steer';
  const machineType = tune.STARTING_MACHINE_TYPE;

  return {
    schemaVersion: SCHEMA_VERSION,
    cash: tune.STARTING_CASH,
    day: 1,
    inGameHour: tune.BASELINE_SCHEDULE_START,
    schedule: {
      startHour: tune.BASELINE_SCHEDULE_START,
      endHour: tune.BASELINE_SCHEDULE_END,
    },
    permitStatus: PERMIT_STATUS.UNDECIDED,
    phaseIndex: 0,
    phaseHoursBanked: 0,
    equipment: [
      {
        id: machineId,
        type: machineType,
        name: tune.STARTING_MACHINE_NAME,
        assignedOperatorId: operatorId,
      },
    ],
    operators: [
      {
        id: operatorId,
        name: tune.STARTING_OPERATOR_NAME,
        wage: tune.OPERATOR_WAGE,
        skillHoursByMachine: { [machineType]: 0 },
        raiseStatus: RAISE_STATUS.NONE,
        quitFlag: false,
      },
    ],
    activeOperatorId: operatorId,
    candidatePool: [],
    awayPolicy: tune.DEFAULT_AWAY_POLICY,
    eventLog: [],
    siteInbox: [],
    lastTickAt: now,
    jobStatus: JOB_STATUS.RUNNING,
    speedMultiplier: tune.DEFAULT_SPEED_MULTIPLIER,
  };
}

/**
 * Fill missing fields on a loaded save so older or partial payloads stay usable.
 * @param {Partial<GameState>|null|undefined} raw
 * @param {number} [now]
 * @param {typeof TUNE} [tune]
 * @returns {GameState}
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
    candidatePool: Array.isArray(raw.candidatePool) ? raw.candidatePool : [],
    eventLog: Array.isArray(raw.eventLog) ? raw.eventLog : [],
    siteInbox: Array.isArray(raw.siteInbox) ? raw.siteInbox : [],
  };

  merged.schemaVersion = SCHEMA_VERSION;
  if (!Number.isFinite(merged.lastTickAt)) merged.lastTickAt = now;
  if (!tune.TEST_SPEED_MULTIPLIERS.includes(merged.speedMultiplier)) {
    merged.speedMultiplier = tune.DEFAULT_SPEED_MULTIPLIER;
  }
  return merged;
}
