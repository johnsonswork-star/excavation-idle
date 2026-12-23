import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import { generateCandidatePool } from '../src/state.js';
import { createSeededRng } from '../src/sim.js';

const BLOCKED_NAMES = [
  'Keisha Ward',
  'Priya Shah',
  'Marisol Vega',
  'April Nguyen',
  'Dana Whitfield',
  'Jamie Cole',
];

describe('operator names match the male portrait set', () => {
  it('keeps only authentic male names in the candidate pool', () => {
    assert.ok(TUNE.candidateNamePool.length >= 9);
    assert.equal(new Set(TUNE.candidateNamePool).size, TUNE.candidateNamePool.length);
    TUNE.candidateNamePool.forEach((name) => {
      assert.equal(typeof name, 'string');
      assert.ok(name.trim().includes(' '), `${name} should be a full name`);
      assert.equal(BLOCKED_NAMES.includes(name), false, `${name} does not match the male portraits`);
    });
  });

  it('never repeats names across hire and replacement pools', () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const pool = generateCandidatePool(TUNE, createSeededRng(seed), seed);
      const names = pool.map((entry) => entry.name);
      assert.equal(pool.length, 3);
      assert.equal(new Set(names).size, 3, `duplicate names for seed ${seed}: ${names.join(', ')}`);
      names.forEach((name) => {
        assert.ok(TUNE.candidateNamePool.includes(name));
        assert.equal(BLOCKED_NAMES.includes(name), false);
      });
    }
  });
});
