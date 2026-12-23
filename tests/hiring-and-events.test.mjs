import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import {
  hireOperator,
  advanceHours,
  resolveDecision,
  getOperatorRates,
} from '../src/sim.js';
import { always, candidateByTier, freshState, sequence, startJob } from './helpers.mjs';
import { setupJob, createSeededRng } from '../src/sim.js';
import { generateCandidatePool } from '../src/state.js';

describe('3-tier hiring pool, strikes, raise, and walkout', () => {
  it('presents Beginner, Intermediate, and Experienced candidates', () => {
    const state = freshState();
    assert.equal(state.candidatePool.length, 3);
    assert.deepEqual(
      state.candidatePool.map((entry) => entry.tier),
      ['beginner', 'intermediate', 'experienced'],
    );
    assert.equal(candidateByTier(state, 'beginner').wage, 16);
    assert.equal(candidateByTier(state, 'intermediate').wage, 20);
    assert.equal(candidateByTier(state, 'experienced').wage, 25);
  });

  it('never repeats candidate names across beginner, intermediate, and experienced cards', () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const pool = generateCandidatePool(TUNE, createSeededRng(seed), seed);
      const names = pool.map((entry) => entry.name);
      assert.equal(new Set(names).size, names.length, `duplicate names for seed ${seed}: ${names.join(', ')}`);
    }
    const collided = generateCandidatePool(TUNE, () => 0, 0);
    assert.equal(new Set(collided.map((entry) => entry.name)).size, 3);
  });

  it('applies hire fee and tier speed', () => {
    let state = freshState();
    state = setupJob(state, { permit: true }, TUNE);
    const beginner = candidateByTier(state, 'beginner');
    const cashBefore = state.cash;
    state = hireOperator(state, beginner.id, TUNE);
    assert.equal(state.cash, cashBefore - 100);
    assert.equal(getOperatorRates(state, TUNE).speedMul, 0.85);

    let fast = startJob({ tier: 'experienced' });
    fast = advanceHours(fast, 1, TUNE, always(0.999));
    assert.ok(Math.abs(fast.totalMachineHoursBanked - 1.15) < 1e-6);
  });

  it('rolls water and electrical utility strikes in phase 2', () => {
    let water = startJob({ tier: 'beginner' });
    water.phaseIndex = 1;
    water.phaseHoursBanked = 0;
    water = advanceHours(water, 1, TUNE, sequence([0.999, 0.999, 0.0, 0.1]));
    assert.equal(water.ledger.utilityWater, 850);
    assert.ok(water.eventLog.some((entry) => entry.message.includes('water line')));

    let electric = startJob({ tier: 'beginner' });
    electric.phaseIndex = 1;
    electric = advanceHours(electric, 1, TUNE, sequence([0.999, 0.999, 0.0, 0.9]));
    assert.equal(electric.ledger.utilityElectric, 1200);
    assert.ok(electric.eventLog.some((entry) => entry.message.includes('electrical line')));
  });

  it('requests a +$2/hr raise at 24 logged hours and can walk out after a refusal', () => {
    let state = startJob({ tier: 'intermediate' });
    state.operators[0].hoursLogged = 23.5;
    state.operators[0].skillHoursByMachine.skidSteer = 23.5;
    state = advanceHours(state, 1, TUNE, always(0.999));
    assert.equal(state.siteInbox[0].type, 'raise');
    state = resolveDecision(state, state.siteInbox[0].id, 'refuseRaise', TUNE, always(0.999));
    assert.equal(state.operators[0].raiseStatus, 'refused');
    state.dayFlags.complaintsToday = 1;
    const hoursToShiftEnd = state.schedule.endHour - state.inGameHour;
    state = advanceHours(state, hoursToShiftEnd + 0.1, TUNE, always(0));
    assert.equal(state.operators[0].quitFlag, true);
    assert.equal(state.candidatePool.length, 3);
    assert.equal(state.equipment[0].assignedOperatorId, null);
  });

  it('grants the raise and keeps the operator', () => {
    let state = startJob({ tier: 'intermediate' });
    state.operators[0].hoursLogged = 23.5;
    state = advanceHours(state, 1, TUNE, always(0.999));
    state = resolveDecision(state, state.siteInbox[0].id, 'grantRaise', TUNE, always(0.999));
    assert.equal(state.operators[0].wage, 22);
    assert.equal(state.operators[0].raiseStatus, 'granted');
  });

  it('applies the wrong-machine penalty', () => {
    let state = startJob({ tier: 'experienced' });
    state.operators[0].primaryMachine = 'miniExcavator';
    const rates = getOperatorRates(state, TUNE);
    assert.equal(rates.wrongMachine, true);
    assert.equal(rates.minorMistakeChance, TUNE.wrongMachineMinorMistakeChance);
    assert.equal(rates.utilityStrikeChancePhase2, TUNE.wrongMachineUtilityStrikeChance);
  });

  it('logs per-machine skill hours as the operator works', () => {
    let state = startJob({ tier: 'beginner' });
    const before = state.operators[0].skillHoursByMachine.skidSteer;
    state = advanceHours(state, 2, TUNE, always(0.999));
    assert.ok(state.operators[0].skillHoursByMachine.skidSteer > before);
  });

  it('idles after walkout when cash can still rehire a Beginner', () => {
    let state = startJob();
    state.operators[0].quitFlag = true;
    state.equipment[0].assignedOperatorId = null;
    state.cash = 150;
    state = advanceHours(state, 2, TUNE, always(0.999));
    assert.equal(state.jobStatus, 'running');
    assert.equal(state.totalMachineHoursBanked, 0);
  });
});
