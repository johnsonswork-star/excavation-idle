import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import {
  catchUpOffline,
  resetJob,
  tickSim,
  setAwayPolicy,
} from '../src/sim.js';
import { always, runJobClean, startJob, totalCost } from './helpers.mjs';

describe('offline catch-up, bankruptcy, reset, and economy', () => {
  it('never simulates more than 24 real hours of offline time', () => {
    const state = startJob();
    const capped = catchUpOffline(state, 48 * 60 * 60 * 1000, TUNE, always(0.999));
    const exact = catchUpOffline(state, 24 * 60 * 60 * 1000, TUNE, always(0.999));
    assert.equal(capped.day, exact.day);
    assert.ok(Math.abs(capped.inGameHour - exact.inGameHour) < 1e-6);
    assert.ok(capped.day <= 1 + Math.ceil((24 * 60) / TUNE.realMinutesPerDay));
  });

  it('fails when cash is at or below zero and builds a Job Autopsy', () => {
    let state = startJob();
    state.cash = 5;
    state = tickSim(state, 60 * 60 * 1000, TUNE, always(0.999), { applySpeed: false });
    assert.ok(state.cash <= 0);
    assert.equal(state.jobStatus, 'failed');
    assert.ok(state.jobAutopsy);
    assert.ok(Array.isArray(state.jobAutopsy.topCostHits));
    assert.ok(state.jobAutopsy.topCostHits.length > 0);
    assert.equal(state.jobAutopsy.reason, 'Operator wages drained the last of your cash.');
    assert.ok(state.jobAutopsy.topCostHits.some((hit) => hit.label === 'Operator wages'));
  });

  it('fails when the operator quits and cash is below the $100 rehire floor', () => {
    let state = startJob();
    state.operators[0].raiseStatus = 'refused';
    state.cash = 80;
    state.inGameHour = 16.9;
    state.dayFlags.complaintsToday = 1;
    state.dayFlags.shiftStartedToday = true;
    state.dayFlags.inspectorRolledToday = true;
    state.dayFlags.mistakeRolledToday = true;
    state = tickSim(state, 20 * 60 * 1000, TUNE, always(0), { applySpeed: false });
    assert.equal(state.operators[0].quitFlag, true);
    assert.equal(state.jobStatus, 'failed');
    assert.ok(state.jobAutopsy);
  });

  it('resets Job 01 cleanly after a fail', () => {
    let state = startJob();
    state.jobStatus = 'failed';
    state.jobAutopsy = { reason: 'test', topCostHits: [] };
    const reset = resetJob(state, TUNE, always(0));
    assert.equal(reset.jobStatus, 'running');
    assert.equal(reset.day, 1);
    assert.equal(reset.cash, TUNE.startCash);
    assert.equal(reset.jobAutopsy, null);
    assert.equal(reset.candidatePool.length, 3);
    assert.equal(reset.jobSetupComplete, false);
  });

  it('matches the permitted 8-to-5 intermediate economy within rounding', () => {
    const state = runJobClean({
      permit: true,
      tier: 'intermediate',
      noiseTier: 'standardDiesel',
      startHour: 8,
      endHour: 17,
    });
    assert.equal(state.jobStatus, 'won');
    assert.ok(state.day <= 5);
    const cost = totalCost(state);
    assert.ok(Math.abs(cost - 1854) < 2, `expected cost near 1854, got ${cost}`);
    const profit = state.cash - TUNE.startCash;
    assert.ok(Math.abs(profit - 2346) < 2, `expected profit near 2346, got ${profit}`);
    assert.equal(state.ledger.draws, 1300);
    assert.equal(state.ledger.finalPayout, 2500);
    assert.equal(state.ledger.onTimeBonus, 400);
  });

  it('lets a clean high-risk beginner run finish faster with higher peak profit', () => {
    const risky = runJobClean({
      permit: false,
      tier: 'beginner',
      noiseTier: 'loudDiesel',
      startHour: 5,
      endHour: 19,
    });
    const safe = runJobClean({
      permit: true,
      tier: 'intermediate',
      noiseTier: 'standardDiesel',
      startHour: 8,
      endHour: 17,
    });
    assert.equal(risky.jobStatus, 'won');
    assert.ok(risky.day < safe.day);
    assert.ok(risky.cash - TUNE.startCash > safe.cash - TUNE.startCash);
  });

  it('auto-grants a raise on Play It Safe catch-up', () => {
    let state = startJob();
    state = setAwayPolicy(state, 'playItSafe', TUNE);
    state.operators[0].hoursLogged = 23.9;
    state = catchUpOffline(state, 15 * 60 * 1000, TUNE, always(0.999));
    assert.equal(state.operators[0].raiseStatus, 'granted');
    assert.equal(state.operators[0].wage, 22);
  });
});
