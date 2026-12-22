/**
 * Simulation stubs for Gameplay Engineer issues #3 and #9.
 * Each function returns a new state object and must read numbers from TUNE.
 *
 * @typedef {import('./state.js').GameState} GameState
 * @typedef {typeof import('./tune.js').TUNE} Tune
 */

import { TUNE } from './tune.js';
import {
  AWAY_POLICY,
  JOB_STATUS,
  PERMIT_STATUS,
  RAISE_STATUS,
  cloneState,
  createInitialState,
} from './state.js';

/**
 * Advance the job by deltaRealMs of real time, scaled by speedMultiplier.
 * Stub: records lastTickAt only. Issue #3 fills in schedule, phases, and events.
 *
 * @param {GameState} state
 * @param {number} deltaRealMs
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function tick(state, deltaRealMs, tune = TUNE) {
  const next = cloneState(state);
  // Issue #3 applies schedule, phases, wages, and events using deltaRealMs and tune.
  void deltaRealMs;
  void tune;
  next.lastTickAt = Date.now();
  return next;
}

/**
 * Simulate elapsed real time after a reload or resume.
 * Stub: stamps lastTickAt. Issue #3 applies hour chunks, events, and Away Policy.
 * Callers must pass elapsedRealMs already capped by computeOfflineElapsedMs.
 *
 * @param {GameState} state
 * @param {number} elapsedRealMs
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function catchUpOffline(state, elapsedRealMs, tune = TUNE) {
  const next = cloneState(state);
  const elapsed = Number.isFinite(elapsedRealMs) ? Math.max(0, elapsedRealMs) : 0;
  void elapsed;
  void tune;
  next.lastTickAt = Date.now();
  return next;
}

/**
 * Set the daily start and end hours. Stub clamps to the allowed shift window.
 *
 * @param {GameState} state
 * @param {number} startHour
 * @param {number} endHour
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function setSchedule(state, startHour, endHour, tune = TUNE) {
  const next = cloneState(state);
  const start = clampHour(startHour, tune.ALLOWED_SHIFT_START, tune.ALLOWED_SHIFT_END);
  const end = clampHour(endHour, tune.ALLOWED_SHIFT_START, tune.ALLOWED_SHIFT_END);
  if (end <= start) return next;
  if (end - start > tune.MAX_SCHEDULED_HOURS_PER_DAY) return next;
  next.schedule = { startHour: start, endHour: end };
  return next;
}

/**
 * Record the permit choice. Stub stores status only. Issue #3 applies the fee.
 *
 * @param {GameState} state
 * @param {string} permitStatus permitted or unpermitted
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function choosePermit(state, permitStatus, tune = TUNE) {
  const next = cloneState(state);
  void tune;
  if (
    permitStatus !== PERMIT_STATUS.PERMITTED &&
    permitStatus !== PERMIT_STATUS.UNPERMITTED
  ) {
    return next;
  }
  next.permitStatus = permitStatus;
  return next;
}

/**
 * Set the Away Policy used while the player is gone.
 *
 * @param {GameState} state
 * @param {string} awayPolicy
 * @param {Tune} [tune]
 * @returns {GameState}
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
 *
 * @param {GameState} state
 * @param {string} equipmentId
 * @param {string|null} operatorId
 * @param {Tune} [tune]
 * @returns {GameState}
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
 * Resolve a Site Inbox decision. Stub removes the item. Issue #3 applies effects.
 *
 * @param {GameState} state
 * @param {string} inboxItemId
 * @param {string} choiceId
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function resolveInboxItem(state, inboxItemId, choiceId, tune = TUNE) {
  const next = cloneState(state);
  void tune;
  const item = next.siteInbox.find((entry) => entry.id === inboxItemId);
  if (!item) return next;
  next.siteInbox = next.siteInbox.filter((entry) => entry.id !== inboxItemId);
  next.eventLog = [
    ...next.eventLog,
    {
      id: `inbox-${Date.now()}`,
      at: Date.now(),
      day: next.day,
      type: item.type,
      message: `Resolved ${item.title} with ${choiceId}.`,
    },
  ];
  return next;
}

/**
 * Set the test speed multiplier. Unknown values are ignored.
 *
 * @param {GameState} state
 * @param {number} speedMultiplier
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function setSpeed(state, speedMultiplier, tune = TUNE) {
  const next = cloneState(state);
  if (!tune.TEST_SPEED_MULTIPLIERS.includes(speedMultiplier)) return next;
  next.speedMultiplier = speedMultiplier;
  return next;
}

/**
 * Hire from the candidate pool. Stub for issue #9.
 *
 * @param {GameState} state
 * @param {string} candidateId
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function hireOperator(state, candidateId, tune = TUNE) {
  const next = cloneState(state);
  void tune;
  const candidate = next.candidatePool.find((entry) => entry.id === candidateId);
  if (!candidate) return next;
  next.operators = [
    ...next.operators,
    {
      id: candidate.id,
      name: candidate.name,
      wage: candidate.wage,
      skillHoursByMachine: { ...candidate.skillHoursByMachine },
      raiseStatus: RAISE_STATUS.NONE,
      quitFlag: false,
    },
  ];
  next.candidatePool = next.candidatePool.filter((entry) => entry.id !== candidateId);
  next.activeOperatorId = candidate.id;
  return next;
}

/**
 * Reset Job 01 after a fail. Issue #3 will attach Job Autopsy details.
 *
 * @param {GameState} state
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function retryJob(state, tune = TUNE) {
  void state;
  return createInitialState(Date.now(), tune);
}

/**
 * Scaffold-only control so persistence can be verified before full UI lands.
 * Appends a Shift Summary line. Not a gameplay rule.
 *
 * @param {GameState} state
 * @param {Tune} [tune]
 * @returns {GameState}
 */
export function logSiteCheck(state, tune = TUNE) {
  const next = cloneState(state);
  void tune;
  next.eventLog = [
    ...next.eventLog,
    {
      id: `site-check-${Date.now()}`,
      at: Date.now(),
      day: next.day,
      type: 'siteCheck',
      message: 'Site check logged.',
    },
  ];
  return next;
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clampHour(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export { JOB_STATUS };
