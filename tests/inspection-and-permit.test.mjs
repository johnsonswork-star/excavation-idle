import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import { inspectChance, setupJob, advanceHours, resolveDecision } from '../src/sim.js';
import { always, freshState, sequence, startJob } from './helpers.mjs';

describe('permitting and site safety inspections', () => {
  it('charges the permit fee or allows an unpermitted start', () => {
    let permitted = freshState();
    permitted = setupJob(permitted, { permit: true, noiseTier: 'standardDiesel' }, TUNE);
    assert.equal(permitted.cash, TUNE.startCash - TUNE.permitCost);
    assert.equal(permitted.hasPermit, true);

    let unpermitted = freshState();
    unpermitted = setupJob(unpermitted, { permit: false, noiseTier: 'standardDiesel' }, TUNE);
    assert.equal(unpermitted.cash, TUNE.startCash);
    assert.equal(unpermitted.hasPermit, false);
  });

  it('charges optional site safety setup', () => {
    let state = freshState();
    state = setupJob(state, { permit: true, safetyPrep: true, noiseTier: 'standardDiesel' }, TUNE);
    assert.equal(state.cash, TUNE.startCash - TUNE.permitCost - TUNE.inspection.safetyPrepCost);
    assert.equal(state.safetyPrep, true);
  });

  it('uses lower inspector odds when permitted', () => {
    assert.equal(inspectChance(true, 0, TUNE), 0.1);
    assert.equal(inspectChance(false, 0, TUNE), 0.18);
    assert.ok(Math.abs(inspectChance(false, 0.5, TUNE) - 0.68) < 1e-9);
    assert.equal(inspectChance(false, 0.9, TUNE), 0.95);
  });

  it('applies unpermitted stop-work fine, doubled permit, and 4 hours downtime', () => {
    let state = startJob({ permit: false });
    const cashBefore = state.cash;
    // Daily rolls: inspector hits, then mistake miss, then no phase-2 utility yet.
    state = advanceHours(state, 1, TUNE, sequence([0.0, 0.999, 0.999]));
    assert.equal(state.siteInbox[0].type, 'stopWork');
    state = resolveDecision(state, state.siteInbox[0].id, 'payStopWork', TUNE, always(0.999));
    assert.equal(state.hasPermit, true);
    assert.equal(state.cash, cashBefore - TUNE.unpermittedFine - TUNE.unpermittedDoubledPermit);
    assert.ok(state.dayFlags.downtimeHoursRemaining > 0);
  });

  it('can cite a permitted site for missing entrance cones', () => {
    let state = startJob({ permit: true, safetyPrep: false });
    const cashBefore = state.cash;
    // inspector hit, safety violation hit, missingCones roll, mistake miss
    state = advanceHours(state, 1, TUNE, sequence([0.0, 0.0, 0.0, 0.999]));
    assert.ok(state.ledger.safetyFines >= TUNE.inspection.safetyViolations.missingCones.fine);
    assert.ok(state.cash < cashBefore);
    assert.ok(state.eventLog.some((entry) => entry.message.includes('Missing traffic cones')));
  });

  it('uses the lower violation chance after safety prep', () => {
    assert.equal(TUNE.inspection.violationChanceWithPrep, 0.05);
    assert.equal(TUNE.inspection.violationChanceNoPrep, 0.35);
  });
});
