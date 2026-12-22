import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';

describe('TUNE final Game Design values', () => {
  it('matches issue #8 economy, wages, and payouts', () => {
    assert.equal(TUNE.startCash, 2500);
    assert.equal(TUNE.payoutMidDraw, 1300);
    assert.equal(TUNE.payoutFinal, 2500);
    assert.equal(TUNE.onTimeBonus, 400);
    assert.equal(TUNE.onTimeBonusMaxDays, 5);
    assert.equal(TUNE.permitCost, 250);
    assert.equal(TUNE.unpermittedFine, 1000);
    assert.equal(TUNE.unpermittedDoubledPermit, 500);
    assert.equal(TUNE.raiseAmount, 2);
    assert.equal(TUNE.neighborPayoff, 150);
    assert.equal(TUNE.utilityStrikeWater.cost, 850);
    assert.equal(TUNE.utilityStrikeWater.downtimeHrs, 3);
    assert.equal(TUNE.utilityStrikeElectric.cost, 1200);
    assert.equal(TUNE.utilityStrikeElectric.downtimeHrs, 4);
    assert.equal(TUNE.utilityStrikeWater.chance, 0.55);
    assert.equal(TUNE.utilityStrikeElectric.chance, 0.45);
  });

  it('matches machine noise tiers and hourly costs', () => {
    assert.equal(TUNE.machineNoiseTiers.loudDiesel.fuelPerHr + TUNE.machineNoiseTiers.loudDiesel.wearPerHr, 8);
    assert.equal(TUNE.machineNoiseTiers.standardDiesel.fuelPerHr + TUNE.machineNoiseTiers.standardDiesel.wearPerHr, 11);
    assert.equal(TUNE.machineNoiseTiers.electric.fuelPerHr + TUNE.machineNoiseTiers.electric.wearPerHr, 5);
    assert.equal(TUNE.machineNoiseTiers.electric.upfrontCost, 350);
    assert.equal(TUNE.machineNoiseTiers.loudDiesel.noiseMul, 2.5);
    assert.equal(TUNE.machineNoiseTiers.standardDiesel.noiseMul, 1);
    assert.equal(TUNE.machineNoiseTiers.electric.noiseMul, 0.05);
  });

  it('matches operator hiring tiers', () => {
    assert.equal(TUNE.operatorTiers.beginner.wagePerHr, 16);
    assert.equal(TUNE.operatorTiers.beginner.hireFee, 100);
    assert.equal(TUNE.operatorTiers.beginner.speedMul, 0.85);
    assert.equal(TUNE.operatorTiers.intermediate.wagePerHr, 20);
    assert.equal(TUNE.operatorTiers.intermediate.hireFee, 200);
    assert.equal(TUNE.operatorTiers.experienced.wagePerHr, 25);
    assert.equal(TUNE.operatorTiers.experienced.hireFee, 400);
    assert.equal(TUNE.operatorTiers.experienced.speedMul, 1.15);
    assert.equal(TUNE.cheapestHireFee, 100);
  });

  it('matches complaint, inspection, and neighbor encounter constants', () => {
    assert.equal(TUNE.noiseComplaint.baseHourlyRate, 0.015);
    assert.equal(TUNE.noiseComplaint.maxHourlyProb, 0.45);
    assert.equal(TUNE.noiseComplaint.maxComplaintsPerDay, 1);
    assert.equal(TUNE.inspection.dailyChancePermitted, 0.1);
    assert.equal(TUNE.inspection.dailyChanceUnpermitted, 0.18);
    assert.equal(TUNE.inspection.safetyPrepCost, 75);
    assert.equal(TUNE.neighborEncounter.bribeCost, 150);
    assert.equal(TUNE.neighborEncounter.vipChance, 0.2);
    assert.equal(TUNE.neighborEncounter.ordinaryBribeSuccessChance, 0.75);
    assert.equal(TUNE.neighborEncounter.vipBackfireFine, 1800);
    assert.equal(TUNE.neighborEncounter.vipBackfireDowntimeHrs, 9);
    assert.equal(TUNE.neighborEncounter.bankruptcyThreshold, 0);
    assert.equal(TUNE.offlineCatchupCapHours, 24);
    assert.equal(TUNE.realMinutesPerDay, 90);
    assert.deepEqual(TUNE.phaseHours, [4, 16, 14, 10]);
    assert.equal(TUNE.totalMachineHours, 44);
  });

  it('keeps scaffold aliases used by save and UI', () => {
    assert.equal(TUNE.STARTING_CASH, 2500);
    assert.equal(TUNE.OFFLINE_CATCHUP_CAP_HOURS, 24);
    assert.equal(TUNE.PHASES.length, 4);
    assert.deepEqual(TUNE.TEST_SPEED_MULTIPLIERS, [1, 10, 60]);
  });
});
