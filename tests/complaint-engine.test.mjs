import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import { pHour, pDay, timeOfDayMul, advanceHours } from '../src/sim.js';
import { always, startJob } from './helpers.mjs';

function close(actual, expected, digits = 3) {
  void digits;
  assert.ok(
    Math.abs(actual - expected) < 0.002,
    `expected ${actual} to be close to ${expected}`,
  );
}

describe('neighbor complaint probability engine', () => {
  it('uses ordinance windows from TUNE', () => {
    assert.equal(timeOfDayMul(5, TUNE), 8);
    assert.equal(timeOfDayMul(6, TUNE), 8);
    assert.equal(timeOfDayMul(7, TUNE), 1.5);
    assert.equal(timeOfDayMul(8, TUNE), 0.2);
    assert.equal(timeOfDayMul(17, TUNE), 0.2);
    assert.equal(timeOfDayMul(18, TUNE), 2);
    assert.equal(timeOfDayMul(19, TUNE), 6);
    assert.equal(timeOfDayMul(20, TUNE), 6);
  });

  it('matches verified daily odds for Level 1 residential jobs', () => {
    close(pDay({ startHour: 8, endHour: 17 }, 'standardDiesel', 'residential', TUNE), 0.027);
    close(pDay({ startHour: 6, endHour: 17 }, 'standardDiesel', 'residential', TUNE), 0.163);
    close(pDay({ startHour: 5, endHour: 20 }, 'standardDiesel', 'residential', TUNE), 0.351);
    close(pDay({ startHour: 8, endHour: 17 }, 'loudDiesel', 'residential', TUNE), 0.065);
    close(pDay({ startHour: 8, endHour: 17 }, 'loudDiesel', 'tightResidential', TUNE), 0.096);
    close(pDay({ startHour: 6, endHour: 17 }, 'loudDiesel', 'residential', TUNE), 0.383);
    close(pDay({ startHour: 5, endHour: 20 }, 'electric', 'residential', TUNE), 0.019);
    close(pDay({ startHour: 8, endHour: 17 }, 'electric', 'residential', TUNE), 0.0013, 4);
  });

  it('caps hourly probability at 45 percent', () => {
    const loudEarly = pHour(5, 'loudDiesel', 'tightResidential', TUNE);
    assert.ok(loudEarly <= TUNE.noiseComplaint.maxHourlyProb);
    assert.ok(Math.abs(loudEarly - 0.45) < 1e-9);
  });

  it('allows at most one complaint per day', () => {
    let state = startJob({ startHour: 5, endHour: 19, noiseTier: 'loudDiesel' });
    state = advanceHours(state, 14, TUNE, always(0));
    const complaints = state.eventLog.filter((entry) => entry.type === 'neighbor' && entry.message.includes('complained'));
    assert.equal(complaints.length, 1);
  });
});
