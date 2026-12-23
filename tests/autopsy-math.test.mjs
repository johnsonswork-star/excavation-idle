import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import { tickSim } from '../src/sim.js';
import { always, runJobClean, startJob } from './helpers.mjs';

function sumLines(lines) {
  return (lines || []).reduce((sum, hit) => sum + (Number(hit.amount) || 0), 0);
}

describe('bankruptcy autopsy math and headline', () => {
  it('matches jobAutopsy.totalCosts to the itemized cost lines and uses a full-sentence headline', () => {
    let state = startJob();
    state.cash = 5;
    state = tickSim(state, 60 * 60 * 1000, TUNE, always(0.999), { applySpeed: false });

    assert.equal(state.jobStatus, 'failed');
    assert.ok(state.jobAutopsy);
    assert.ok(Array.isArray(state.jobAutopsy.costLines));
    assert.ok(state.jobAutopsy.costLines.length > 0);

    const listed = sumLines(state.jobAutopsy.costLines);
    assert.equal(state.jobAutopsy.totalCosts, listed);
    assert.ok(state.jobAutopsy.totalCosts > 0);

    const headline = String(state.jobAutopsy.reason || '');
    assert.match(headline, /[.!?]$/);
    assert.ok(headline.split(/\s+/).length >= 4, `headline should be a full sentence, got: ${headline}`);
    assert.notEqual(headline, 'Wear and maintenance');
    assert.notEqual(headline, 'Operator wages');
  });

  it('does not reuse a previous job lastJobAutopsy total when the current job goes bankrupt', () => {
    const won = runJobClean({
      permit: true,
      tier: 'intermediate',
      noiseTier: 'standardDiesel',
      startHour: 8,
      endHour: 17,
    });
    assert.equal(won.jobStatus, 'won');
    assert.ok(won.lastJobAutopsy);
    const previousTotal = won.lastJobAutopsy.totalCosts;

    let state = startJob();
    state.lastJobAutopsy = { ...won.lastJobAutopsy };
    state.cash = 5;
    state = tickSim(state, 60 * 60 * 1000, TUNE, always(0.999), { applySpeed: false });

    assert.equal(state.jobStatus, 'failed');
    const listed = sumLines(state.jobAutopsy.costLines);
    assert.equal(state.jobAutopsy.totalCosts, listed);
    assert.notEqual(state.jobAutopsy.totalCosts, previousTotal);
    assert.match(state.jobAutopsy.reason, /drained the last of your cash\.$/);
  });
});
