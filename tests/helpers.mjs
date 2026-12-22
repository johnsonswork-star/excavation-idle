import { TUNE } from '../src/tune.js';
import { createInitialState } from '../src/state.js';
import {
  setupJob,
  hireOperator,
  setSchedule,
  advanceHours,
  resolveDecision,
} from '../src/sim.js';

export function always(value) {
  return () => value;
}

export function sequence(values, fallback = 0.999) {
  let index = 0;
  return () => {
    if (index < values.length) {
      const value = values[index];
      index += 1;
      return value;
    }
    return fallback;
  };
}

export function freshState(now = 1_700_000_000_000) {
  return createInitialState(now, TUNE, always(0));
}

export function candidateByTier(state, tier) {
  return state.candidatePool.find((entry) => entry.tier === tier);
}

export function startJob(options = {}) {
  const {
    permit = true,
    safetyPrep = false,
    noiseTier = 'standardDiesel',
    tier = 'intermediate',
    startHour = 8,
    endHour = 17,
    rng = always(0.999),
  } = options;

  let state = freshState();
  state = setupJob(state, { permit, safetyPrep, noiseTier }, TUNE, rng);
  const candidate = candidateByTier(state, tier);
  state = hireOperator(state, candidate.id, TUNE, rng);
  state = setSchedule(state, startHour, endHour, TUNE);
  state.inGameHour = startHour;
  return state;
}

export function runJobClean(options = {}) {
  const rng = options.rng || always(0.999);
  let state = startJob({ ...options, rng });
  let guard = 0;
  while (state.jobStatus === 'running' && guard < 4000) {
    guard += 1;
    if (state.siteInbox.length > 0) {
      const item = state.siteInbox[0];
      const choice = item.type === 'raise' ? 'grantRaise' : item.choices[0].id;
      state = resolveDecision(state, item.id, choice, TUNE, rng);
      continue;
    }
    state = advanceHours(state, 0.25, TUNE, rng);
  }
  return state;
}

export function totalCost(state) {
  const ledger = state.ledger;
  return (
    ledger.permit +
    ledger.safetyPrep +
    ledger.machineUpfront +
    ledger.hireFees +
    ledger.wages +
    ledger.fuel +
    ledger.wear +
    ledger.bribes +
    ledger.noiseFines +
    ledger.vipFines +
    ledger.unpermittedFines +
    ledger.safetyFines +
    ledger.utilityWater +
    ledger.utilityElectric
  );
}
