/**
 * App boot: load or start a job, catch up offline time, run the tick loop,
 * mount the UI, and persist on every state change plus page hide.
 */

import { TUNE } from './tune.js';
import { JOB_STATUS, createInitialState } from './state.js';
import {
  loadState,
  saveState,
  clearSave,
  computeOfflineElapsedMs,
} from './save.js';
import {
  tick,
  catchUpOffline,
  setSchedule,
  choosePermit,
  setAwayPolicy,
  assignOperator,
  resolveInboxItem,
  setSpeed,
  hireOperator,
  retryJob,
  logSiteCheck,
} from './sim.js';
import { mountUI, renderUI } from './ui.js';

const TICK_MS = 200;

/** @type {import('./state.js').GameState} */
let state = createInitialState();
let lastLoopAt = 0;
let loopHandle = 0;
let lastOfflineElapsedMs = 0;

const actions = {
  setSchedule(startHour, endHour) {
    commit(setSchedule(state, startHour, endHour, TUNE));
  },
  choosePermit(permitStatus) {
    commit(choosePermit(state, permitStatus, TUNE));
  },
  setAwayPolicy(awayPolicy) {
    commit(setAwayPolicy(state, awayPolicy, TUNE));
  },
  assignOperator(equipmentId, operatorId) {
    commit(assignOperator(state, equipmentId, operatorId, TUNE));
  },
  resolveInboxItem(inboxItemId, choiceId) {
    commit(resolveInboxItem(state, inboxItemId, choiceId, TUNE));
  },
  setSpeed(speedMultiplier) {
    commit(setSpeed(state, speedMultiplier, TUNE));
  },
  hireOperator(candidateId) {
    commit(hireOperator(state, candidateId, TUNE));
  },
  retryJob() {
    commit(retryJob(state, TUNE));
  },
  logSiteCheck() {
    commit(logSiteCheck(state, TUNE));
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

function boot() {
  const loaded = loadState(TUNE);
  if (loaded) {
    const elapsed = computeOfflineElapsedMs(loaded.lastTickAt, Date.now(), TUNE);
    lastOfflineElapsedMs = elapsed;
    state = catchUpOffline(loaded, elapsed, TUNE);
  } else {
    state = createInitialState(Date.now(), TUNE);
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
  if (state.jobStatus !== JOB_STATUS.RUNNING) {
    persist();
    renderUI(state);
    return;
  }
  state = tick(state, delta * state.speedMultiplier, TUNE);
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
      state = catchUpOffline(state, elapsed, TUNE);
      persist();
      renderUI(state);
    }
    lastLoopAt = performance.now();
  }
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
};

boot();
