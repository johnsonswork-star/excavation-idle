import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import { advanceHours, resolveDecision, setAwayPolicy, catchUpOffline } from '../src/sim.js';
import { always, sequence, startJob } from './helpers.mjs';

function forceComplaint(state) {
  // Skip daily inspector/mistake rolls with high values, then force complaint.
  return advanceHours(state, 1, TUNE, sequence([0.999, 0.999, 0.0]));
}

describe('2-choice neighbor encounter and hidden identity', () => {
  it('shuts down for the rest of the day with no fine', () => {
    let state = startJob({ startHour: 8, endHour: 17 });
    const cashBefore = state.cash;
    state = forceComplaint(state);
    assert.equal(state.siteInbox[0].type, 'neighbor');
    assert.equal(state.pendingNeighbor.identityHidden, true);
    state = resolveDecision(state, state.siteInbox[0].id, 'shutDown', TUNE, always(0.999));
    assert.equal(state.dayFlags.shutDownToday, true);
    assert.equal(state.cash, cashBefore);
    const banked = state.totalMachineHoursBanked;
    state = advanceHours(state, 6, TUNE, always(0.999));
    assert.equal(state.totalMachineHoursBanked, banked);
  });

  it('lets an ordinary homeowner accept a bribe', () => {
    let state = startJob();
    state = forceComplaint(state);
    const cashBefore = state.cash;
    // identity ordinary, bribe success
    state = resolveDecision(state, state.siteInbox[0].id, 'bribe', TUNE, sequence([0.9, 0.1]));
    assert.equal(state.cash, cashBefore - TUNE.neighborEncounter.bribeCost);
    assert.equal(state.pendingNeighbor.bribeSuccess, true);
    assert.equal(state.dayFlags.shutDownToday, false);
  });

  it('applies ordinary backfire fine, downtime, and inspector bonus', () => {
    let state = startJob();
    state = forceComplaint(state);
    const cashBefore = state.cash;
    // ordinary identity, bribe fail, extra inspector miss
    state = resolveDecision(state, state.siteInbox[0].id, 'bribe', TUNE, sequence([0.9, 0.9, 0.999]));
    assert.equal(state.cash, cashBefore - TUNE.neighborEncounter.ordinaryBackfireFine);
    assert.equal(state.neighborEscalation, 1);
    assert.equal(state.dayFlags.neighborInspectorBonusToday, 0.5);
    assert.ok(state.dayFlags.downtimeHoursRemaining >= 4);
  });

  it('always backfires on a VIP and can trigger bankruptcy at cash <= 0', () => {
    let state = startJob({ permit: false, tier: 'beginner', noiseTier: 'loudDiesel' });
    state.cash = 1700;
    state = forceComplaint(state);
    // VIP identity, title roll, immediate inspector hit, then unpermitted inbox
    state = resolveDecision(
      state,
      state.siteInbox[0].id,
      'bribe',
      TUNE,
      sequence([0.05, 0.0, 0.0]),
    );
    assert.ok(state.ledger.vipFines === 1800);
    assert.ok(state.cash <= 0 || state.jobStatus === 'failed' || state.siteInbox.some((item) => item.type === 'stopWork'));
    if (state.jobStatus !== 'failed' && state.siteInbox[0]?.type === 'stopWork') {
      state = resolveDecision(state, state.siteInbox[0].id, 'payStopWork', TUNE, always(0.999));
    }
    assert.equal(state.jobStatus, 'failed');
    assert.ok(state.jobAutopsy);
    assert.ok(state.jobAutopsy.topCostHits.some((hit) => hit.key === 'vipFines'));
  });

  it('auto-shuts down on Play It Safe during offline catch-up', () => {
    let state = startJob({ startHour: 5, endHour: 19, noiseTier: 'loudDiesel' });
    state = setAwayPolicy(state, 'playItSafe', TUNE);
    state = catchUpOffline(state, 20 * 60 * 1000, TUNE, sequence([0.999, 0.999, 0.0]));
    assert.equal(state.siteInbox.length, 0);
    assert.equal(state.dayFlags.shutDownToday, true);
  });

  it('holds a neighbor decision for Hold for Me', () => {
    let state = startJob({ startHour: 5, endHour: 19, noiseTier: 'loudDiesel' });
    state = setAwayPolicy(state, 'holdForMe', TUNE);
    state = catchUpOffline(state, 20 * 60 * 1000, TUNE, sequence([0.999, 0.999, 0.0]));
    assert.equal(state.siteInbox[0].type, 'neighbor');
    assert.equal(state.paused, true);
  });
});
