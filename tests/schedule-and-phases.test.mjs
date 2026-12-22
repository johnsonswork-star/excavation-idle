import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import { getPadStage } from '../src/state.js';
import {
  setSchedule,
  assignOperator,
  advanceHours,
  realMsToInGameHours,
  tickSim,
} from '../src/sim.js';
import { always, startJob, runJobClean } from './helpers.mjs';

describe('schedule math, operator rule, and phases', () => {
  it('rejects schedules outside 5 AM to 9 PM or longer than 14 hours', () => {
    const state = startJob();
    const tooLong = setSchedule(state, 5, 21, TUNE);
    assert.equal(tooLong.schedule.startHour, 8);
    const ok = setSchedule(state, 5, 19, TUNE);
    assert.equal(ok.schedule.startHour, 5);
    assert.equal(ok.schedule.endHour, 19);
  });

  it('banks 0 machine-hours when the machine has no operator', () => {
    let state = startJob();
    state = assignOperator(state, state.equipment[0].id, null, TUNE);
    state = advanceHours(state, 9, TUNE, always(0.999));
    assert.equal(state.totalMachineHoursBanked, 0);
    assert.equal(state.phaseHoursBanked, 0);
  });

  it('advances phases in fixed order and exposes pad stage 0 through 4', () => {
    let state = startJob();
    assert.equal(getPadStage(state, TUNE), 0);
    state = advanceHours(state, 4, TUNE, always(0.999));
    assert.equal(state.phaseIndex, 1);
    assert.equal(getPadStage(state, TUNE), 1);
    state = advanceHours(state, 48, TUNE, always(0.999));
    assert.equal(state.phaseIndex, 2);
    assert.equal(getPadStage(state, TUNE), 2);
    assert.equal(state.midDrawPaid, true);
  });

  it('maps 90 real minutes to one in-game day', () => {
    const hours = realMsToInGameHours(90 * 60 * 1000, TUNE);
    assert.equal(hours, 24);
  });

  it('respects the 1x / 10x / 60x speed multiplier', () => {
    const state = startJob();
    const one = tickSim({ ...state, speedMultiplier: 1 }, 60 * 1000, TUNE, always(0.999));
    const ten = tickSim({ ...state, speedMultiplier: 10 }, 60 * 1000, TUNE, always(0.999));
    assert.ok(ten.inGameHour > one.inGameHour || ten.day > one.day);
  });

  it('completes a clean intermediate 8-to-5 job on day 5', () => {
    const state = runJobClean({ tier: 'intermediate', startHour: 8, endHour: 17 });
    assert.equal(state.jobStatus, 'won');
    assert.equal(state.day, 5);
    assert.equal(getPadStage(state, TUNE), 4);
    assert.ok(Math.abs(state.totalMachineHoursBanked - 44) < 1e-6);
  });
});
