import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TUNE } from '../src/tune.js';
import {
  createInitialState,
  migrateSaveToV2,
  normalizeState,
  crewLevelFromHours,
} from '../src/state.js';
import { loadState, saveState, STORAGE_KEY } from '../src/save.js';
import {
  advanceHours,
  retryJob,
  getOperatorRates,
  getMachineCosts,
  jobInspectChance,
} from '../src/sim.js';
import {
  selectJobBoard,
  selectFleet,
  selectCrew,
  selectUpgrades,
  selectFinancing,
  selectOfficeSummary,
  selectNeighborWatchHint,
  purchaseUpgrade,
  purchaseMachine,
  hireRosterOperator,
  releaseRosterOperator,
  approveOfficeRaise,
  declineOfficeRaise,
  launchJob,
  returnToOffice,
  retryJobFromOffice,
  newCompany,
} from '../src/office.js';
import { always, candidateByTier, freshState, runJobClean, startJob } from './helpers.mjs';

function withHistory(state, count) {
  const next = { ...state, jobHistory: [] };
  for (let i = 0; i < count; i += 1) {
    next.jobHistory.push({
      jobId: 'job_01_house_pad',
      jobName: 'Residential House Pad (Blue Ridge)',
      tier: 1,
      netProfit: 1000,
      cleanRun: true,
      finesPaid: 0,
      strikesCount: 0,
    });
  }
  return next;
}

function giveCash(state, cash) {
  return { ...state, cash, companyCash: cash };
}

function hireBeginnerToRoster(state) {
  const beginner = candidateByTier(state, 'beginner');
  return hireRosterOperator(state, beginner.id, TUNE);
}

describe('CompanyState v2 and v1 to v2 migration', () => {
  it('starts a new company at the Office with $2500 and empty fleets', () => {
    const state = createInitialState(1_700_000_000_000, TUNE, always(0));
    assert.equal(state.saveVersion, 2);
    assert.equal(state.schemaVersion, 2);
    assert.equal(state.companyCash, 2500);
    assert.equal(state.cash, 2500);
    assert.equal(state.unlockedTier, 1);
    assert.deepEqual(state.ownedMachines, []);
    assert.deepEqual(state.crewRoster, []);
    assert.deepEqual(state.officeUpgrades, []);
    assert.deepEqual(state.jobHistory, []);
    assert.equal(state.maxRosterSize, 2);
    assert.equal(state.screen, 'office');
  });

  it('migrates a v1 save by carrying cash and filling company arrays', () => {
    const v1 = {
      schemaVersion: 1,
      cash: 4120,
      day: 3,
      jobSetupComplete: true,
      jobStatus: 'running',
      operators: [
        {
          id: 'op-1',
          name: 'Luis Ortega',
          tier: 'intermediate',
          wage: 20,
          hoursLogged: 12,
          skillHoursByMachine: { skidSteer: 12 },
          quitFlag: false,
        },
      ],
      equipment: [{ id: 'eq-skid-steer', type: 'skidSteer', noiseTier: 'standardDiesel' }],
    };
    const migrated = migrateSaveToV2(v1, TUNE);
    assert.equal(migrated.saveVersion, 2);
    assert.equal(migrated.companyCash, 4120);
    assert.equal(migrated.cash, 4120);
    assert.deepEqual(migrated.ownedMachines, []);
    assert.deepEqual(migrated.officeUpgrades, []);
    assert.deepEqual(migrated.jobHistory, []);
    assert.equal(migrated.crewRoster.length, 1);
    assert.equal(migrated.crewRoster[0].name, 'Luis Ortega');
    assert.equal(migrated.day, 3);
    assert.equal(migrated.jobSetupComplete, true);
  });

  it('raises idle v1 cash to the $2500 floor when there is no active job', () => {
    const migrated = migrateSaveToV2({ schemaVersion: 1, cash: 800, jobSetupComplete: false }, TUNE);
    assert.equal(migrated.companyCash, 2500);
    assert.equal(migrated.cash, 2500);
  });

  it('loads a v1 localStorage payload without crashing', () => {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    };
    store.set(
      STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        cash: 3300,
        jobSetupComplete: false,
        candidatePool: [],
      }),
    );
    const loaded = loadState(TUNE);
    assert.equal(loaded.saveVersion, 2);
    assert.equal(loaded.companyCash, 3300);
    assert.equal(loaded.cash, 3300);
    assert.ok(Array.isArray(loaded.ownedMachines));
    assert.equal(saveState(loaded), true);
    const roundTrip = JSON.parse(store.get(STORAGE_KEY));
    assert.equal(roundTrip.saveVersion, 2);
    delete globalThis.localStorage;
  });

  it('normalizes a current Level 1 save that already has schemaVersion 2', () => {
    const current = freshState();
    delete current.saveVersion;
    delete current.companyCash;
    delete current.ownedMachines;
    delete current.crewRoster;
    delete current.officeUpgrades;
    delete current.jobHistory;
    current.cash = 2750;
    const normalized = normalizeState(current, Date.now(), TUNE);
    assert.equal(normalized.saveVersion, 2);
    assert.equal(normalized.companyCash, 2750);
    assert.deepEqual(normalized.jobHistory, []);
  });
});

describe('six North Texas jobs and tier unlocks', () => {
  it('defines all six jobs with spec payouts, hours, and permits', () => {
    const jobs = TUNE.jobs;
    assert.equal(jobs.job_01_house_pad.maxGross, 4200);
    assert.equal(jobs.job_02_shop_pad.maxGross, 6400);
    assert.equal(jobs.job_03_pool_dig.maxGross, 7750);
    assert.equal(jobs.job_03_pool_dig.vipChance, 0.3);
    assert.equal(jobs.job_04_trenching.maxGross, 9400);
    assert.equal(jobs.job_04_trenching.utilityStrikeMul, 1.5);
    assert.equal(jobs.job_05_retail_pad.maxGross, 18500);
    assert.equal(jobs.job_06_subdivision.maxGross, 27500);
    assert.equal(jobs.job_01_house_pad.totalMachineHours, 44);
    assert.equal(jobs.job_02_shop_pad.totalMachineHours, 56);
    assert.equal(jobs.job_03_pool_dig.totalMachineHours, 48);
    assert.equal(jobs.job_04_trenching.totalMachineHours, 64);
    assert.equal(jobs.job_05_retail_pad.totalMachineHours, 96);
    assert.equal(jobs.job_06_subdivision.totalMachineHours, 120);
    for (const jobId of TUNE.jobOrder) {
      const hours = TUNE.jobs[jobId].phases.reduce((sum, phase) => sum + phase.machineHours, 0);
      assert.equal(hours, TUNE.jobs[jobId].totalMachineHours);
    }
  });

  it('unlocks jobs from completed count and Commercial Bonding', () => {
    let state = freshState();
    let board = selectJobBoard(state, TUNE);
    assert.equal(board.find((job) => job.id === 'job_01_house_pad').unlocked, true);
    assert.equal(board.find((job) => job.id === 'job_02_shop_pad').unlocked, false);

    state = withHistory(state, 1);
    board = selectJobBoard(state, TUNE);
    assert.equal(board.find((job) => job.id === 'job_02_shop_pad').unlocked, true);
    assert.equal(board.find((job) => job.id === 'job_03_pool_dig').unlocked, false);

    state = withHistory(state, 2);
    board = selectJobBoard(state, TUNE);
    assert.equal(board.find((job) => job.id === 'job_03_pool_dig').unlocked, true);
    assert.equal(board.find((job) => job.id === 'job_04_trenching').unlocked, true);
    assert.equal(board.find((job) => job.id === 'job_05_retail_pad').unlocked, false);

    state = withHistory(state, 4);
    state.officeUpgrades = ['upg_commercial_bond'];
    board = selectJobBoard(state, TUNE);
    assert.equal(board.find((job) => job.id === 'job_05_retail_pad').unlocked, true);
    assert.equal(board.find((job) => job.id === 'job_06_subdivision').unlocked, false);

    state = withHistory(state, 5);
    state.officeUpgrades = ['upg_commercial_bond'];
    board = selectJobBoard(state, TUNE);
    assert.equal(board.find((job) => job.id === 'job_06_subdivision').unlocked, true);
    assert.equal(board.every((job) => job.repeatable === job.unlocked), true);
  });

  it('launches every unlocked North Texas job with the required machines', () => {
    const cases = [
      { jobsDone: 0, jobId: 'job_01_house_pad', machineIds: ['standardDieselSkid'] },
      { jobsDone: 1, jobId: 'job_02_shop_pad', machineIds: ['standardDieselSkid'] },
      { jobsDone: 2, jobId: 'job_03_pool_dig', machineIds: ['miniExcavator'] },
      { jobsDone: 2, jobId: 'job_04_trenching', machineIds: ['miniExcavator'] },
      { jobsDone: 4, jobId: 'job_05_retail_pad', machineIds: ['miniExcavator', 'compactDozer'], bond: true },
      { jobsDone: 5, jobId: 'job_06_subdivision', machineIds: ['compactDozer', 'miniExcavator'], bond: true },
    ];
    for (const entry of cases) {
      let state = withHistory(giveCash(freshState(), 30000), entry.jobsDone);
      if (entry.bond) state.officeUpgrades = ['upg_commercial_bond'];
      state = hireBeginnerToRoster(state);
      state = launchJob(
        state,
        {
          jobId: entry.jobId,
          machineIds: entry.machineIds,
          operatorId: state.crewRoster[0].id,
          permit: true,
        },
        TUNE,
        always(0.999),
      );
      assert.equal(state.activeJobId, entry.jobId, entry.jobId);
      assert.equal(state.jobSetupComplete, true, entry.jobId);
      assert.equal(state.proximity, TUNE.jobs[entry.jobId].proximity, entry.jobId);
      assert.equal(state.ledger.permit, TUNE.jobs[entry.jobId].permitCost, entry.jobId);
    }
  });
});

describe('cash and short-term job credit line financing', () => {
  it('keeps cash financing fee at zero and locks credit on a first job with enough cash', () => {
    const state = freshState();
    const financing = selectFinancing(state, 'job_01_house_pad', TUNE);
    assert.equal(financing.cash.feeRate, 0);
    assert.equal(financing.credit.available, false);
    assert.equal(financing.credit.cap, 1500);
  });

  it('unlocks credit after one completed job and records the 10 percent fee', () => {
    let state = withHistory(freshState(), 1);
    state = giveCash(state, 4000);
    const financing = selectFinancing(state, 'job_01_house_pad', TUNE);
    assert.equal(financing.credit.available, true);

    state = hireBeginnerToRoster(state);
    const operatorId = state.crewRoster[0].id;
    const cashBefore = state.cash;
    state = launchJob(
      state,
      {
        jobId: 'job_01_house_pad',
        financing: 'credit',
        machineIds: ['standardDieselSkid'],
        operatorId,
        permit: true,
        borrowAmount: 1000,
      },
      TUNE,
      always(0.999),
    );
    assert.equal(state.creditPrincipal, 1000);
    assert.equal(state.creditFee, 100);
    assert.equal(
      state.cash,
      cashBefore + 1000 - TUNE.jobs.job_01_house_pad.permitCost - TUNE.machines.standardDieselSkid.rentPerJobAfterFirst,
    );
  });

  it('repays the credit line from the final payout on a completed financed job', () => {
    let state = withHistory(giveCash(freshState(), 5000), 1);
    state = hireBeginnerToRoster(state);
    const operatorId = state.crewRoster[0].id;
    state = launchJob(
      state,
      {
        jobId: 'job_01_house_pad',
        financing: 'credit',
        machineId: 'standardDieselSkid',
        operatorId,
        permit: true,
        borrowAmount: 800,
      },
      TUNE,
      always(0.999),
    );
    assert.equal(state.jobSetupComplete, true);
    const rng = always(0.999);
    let guard = 0;
    while (state.jobStatus === 'running' && guard < 8000) {
      guard += 1;
      state = advanceHours(state, 0.5, TUNE, rng);
    }
    assert.equal(state.jobStatus, 'won');
    assert.equal(state.creditRepaid, true);
    assert.equal(state.ledger.creditPrincipal, 800);
    assert.equal(state.ledger.financeFee, 80);
    assert.ok(state.jobHistory.length >= 2);
  });

  it('uses tier caps of 1500, 3500, and 6000 with bonding for tier 3', () => {
    let state = withHistory(freshState(), 2);
    assert.equal(selectFinancing(state, 'job_03_pool_dig', TUNE).credit.cap, 3500);
    state = withHistory(freshState(), 4);
    assert.equal(selectFinancing(state, 'job_05_retail_pad', TUNE).credit.cap, 0);
    state.officeUpgrades = ['upg_commercial_bond'];
    assert.equal(selectFinancing(state, 'job_05_retail_pad', TUNE).credit.cap, 6000);
  });
});

describe('rented versus owned equipment', () => {
  it('lists rental, purchase, and owned perks from TUNE', () => {
    const fleet = selectFleet(freshState(), TUNE);
    const mini = fleet.find((machine) => machine.id === 'miniExcavator');
    const dozer = fleet.find((machine) => machine.id === 'compactDozer');
    const standard = fleet.find((machine) => machine.id === 'standardDieselSkid');
    assert.equal(mini.rentPerJob, 950);
    assert.equal(mini.purchasePrice, 14000);
    assert.equal(dozer.rentPerJob, 1800);
    assert.equal(dozer.purchasePrice, 26000);
    assert.equal(standard.purchasePrice, 8500);
    assert.equal(TUNE.machines.loudDieselSkid.rentalOnly, true);
    assert.equal(TUNE.machines.electricSkid.purchasePrice, 12500);
  });

  it('charges rental on a later job and skips rental after purchase', () => {
    let rented = withHistory(giveCash(freshState(), 20000), 1);
    rented = hireBeginnerToRoster(rented);
    const cashBeforeRent = rented.cash;
    rented = launchJob(
      rented,
      {
        jobId: 'job_02_shop_pad',
        machineId: 'standardDieselSkid',
        operatorId: rented.crewRoster[0].id,
        permit: true,
      },
      TUNE,
      always(0.999),
    );
    assert.ok(rented.cash <= cashBeforeRent - 250);

    let owned = withHistory(giveCash(freshState(), 20000), 1);
    owned = purchaseMachine(owned, 'standardDieselSkid', TUNE);
    assert.equal(owned.ownedMachines.length, 1);
    assert.equal(owned.cash, 20000 - 8500);
    owned = hireBeginnerToRoster(owned);
    const cashBeforeOwnedLaunch = owned.cash;
    owned = launchJob(
      owned,
      {
        jobId: 'job_02_shop_pad',
        machineId: 'standardDieselSkid',
        operatorId: owned.crewRoster[0].id,
        permit: true,
      },
      TUNE,
      always(0.999),
    );
    const permit = TUNE.jobs.job_02_shop_pad.permitCost;
    assert.equal(owned.cash, cashBeforeOwnedLaunch - permit);
    const costs = getMachineCosts(owned.equipment[0], TUNE, owned);
    assert.equal(costs.fuelPerHr, TUNE.machines.standardDieselSkid.fuelPerHrOwned);
    assert.equal(costs.wearPerHr, TUNE.machines.standardDieselSkid.wearPerHrOwned);
    assert.equal(costs.noiseMul, TUNE.machines.standardDieselSkid.noiseMulOwned);
    const rates = getOperatorRates(owned, TUNE);
    assert.ok(rates.speedMul > TUNE.crewProgression.levels[0].speedMul);
  });
});

describe('crew roster persistence, XP, and office raises', () => {
  it('keeps hired operators on the roster with zero idle burn and zero rehire', () => {
    let state = hireBeginnerToRoster(freshState());
    assert.equal(state.crewRoster.length, 1);
    assert.equal(TUNE.crewProgression.idleBurn, 0);
    const cashAfterHire = state.cash;
    state = launchJob(
      state,
      {
        jobId: 'job_01_house_pad',
        machineId: 'standardDieselSkid',
        operatorId: state.crewRoster[0].id,
        permit: true,
      },
      TUNE,
      always(0.999),
    );
    assert.equal(state.ledger.hireFees, 0);
    assert.ok(state.cash < cashAfterHire);
    const rosterId = state.crewRoster[0].id;
    const rng = always(0.999);
    let guard = 0;
    while (state.jobStatus === 'running' && guard < 8000) {
      guard += 1;
      state = advanceHours(state, 0.5, TUNE, rng);
    }
    assert.equal(state.jobStatus, 'won');
    state = returnToOffice(state, TUNE, always(0));
    assert.equal(state.crewRoster.length, 1);
    assert.equal(state.crewRoster[0].id, rosterId);
    assert.ok(state.crewRoster[0].totalMachineHrs > 0);
    const cashAtOffice = state.cash;
    state = launchJob(
      state,
      {
        jobId: 'job_01_house_pad',
        machineId: 'standardDieselSkid',
        operatorId: rosterId,
        permit: true,
      },
      TUNE,
      always(0.999),
    );
    assert.equal(state.ledger.hireFees, 0);
    assert.equal(selectCrew(state, TUNE).roster[0].assignFee, 0);
    void cashAtOffice;
  });

  it('levels crew at 60, 160, and 320 hours up to Master Finisher 1.25x', () => {
    assert.equal(crewLevelFromHours(0, TUNE).level, 1);
    assert.equal(crewLevelFromHours(59, TUNE).speedMul, 0.85);
    assert.equal(crewLevelFromHours(60, TUNE).level, 2);
    assert.equal(crewLevelFromHours(60, TUNE).speedMul, 1);
    assert.equal(crewLevelFromHours(160, TUNE).level, 3);
    assert.equal(crewLevelFromHours(160, TUNE).speedMul, 1.15);
    assert.equal(crewLevelFromHours(320, TUNE).level, 4);
    assert.equal(crewLevelFromHours(320, TUNE).title, 'Master Finisher');
    assert.equal(crewLevelFromHours(320, TUNE).speedMul, 1.25);
  });

  it('approves a raise with a 10 percent morale bonus and caps wage at $30', () => {
    let state = hireBeginnerToRoster(freshState());
    state.crewRoster[0].wage = 28;
    state.crewRoster[0].pendingRaise = true;
    state.pendingOfficeRaises = [
      { operatorId: state.crewRoster[0].id, operatorName: state.crewRoster[0].name, raiseAsk: 3, level: 4 },
    ];
    state = approveOfficeRaise(state, state.crewRoster[0].id, TUNE);
    assert.equal(state.crewRoster[0].wage, 30);
    assert.equal(state.crewRoster[0].moraleBoostNextJob, true);
    assert.equal(state.pendingOfficeRaises.length, 0);

    state = launchJob(
      state,
      {
        jobId: 'job_01_house_pad',
        machineId: 'standardDieselSkid',
        operatorId: state.crewRoster[0].id,
        permit: true,
      },
      TUNE,
      always(0.999),
    );
    const rates = getOperatorRates(state, TUNE);
    assert.ok(Math.abs(rates.speedMul - 0.85 * 1.1) < 1e-9);
  });

  it('can lose an operator after a declined raise and keeps the $30 cap', () => {
    let quit = hireBeginnerToRoster(freshState());
    quit.pendingOfficeRaises = [
      { operatorId: quit.crewRoster[0].id, operatorName: quit.crewRoster[0].name, raiseAsk: 2, level: 2 },
    ];
    quit = declineOfficeRaise(quit, quit.crewRoster[0].id, TUNE, always(0));
    assert.equal(quit.crewRoster.length, 0);

    let stay = hireBeginnerToRoster(freshState());
    stay.pendingOfficeRaises = [
      { operatorId: stay.crewRoster[0].id, operatorName: stay.crewRoster[0].name, raiseAsk: 2, level: 2 },
    ];
    stay = declineOfficeRaise(stay, stay.crewRoster[0].id, TUNE, always(0.9));
    assert.equal(stay.crewRoster.length, 1);
    assert.equal(stay.crewRoster[0].moraleBoostNextJob, false);
    assert.equal(TUNE.crewProgression.wageCap, 30);
    assert.equal(TUNE.crewProgression.declineQuitChance, 0.5);
  });

  it('releases a rostered operator to open a slot', () => {
    let state = hireBeginnerToRoster(freshState());
    const id = state.crewRoster[0].id;
    state = releaseRosterOperator(state, id);
    assert.equal(state.crewRoster.length, 0);
  });
});

describe('permanent office upgrades', () => {
  it('sells all six upgrades at spec costs', () => {
    const upgrades = selectUpgrades(giveCash(freshState(), 20000), TUNE);
    assert.equal(upgrades.length, 6);
    assert.deepEqual(
      upgrades.map((upgrade) => upgrade.cost),
      [600, 850, 1500, 2400, 3200, 5000],
    );
  });

  it('wires 811, safety kit, yard, service truck, permit runner, and bonding', () => {
    let state = giveCash(freshState(), 20000);
    for (const upgradeId of TUNE.officeUpgradeOrder) {
      state = purchaseUpgrade(state, upgradeId, TUNE);
    }
    assert.equal(state.officeUpgrades.length, 6);
    assert.equal(state.maxRosterSize, 4);
    assert.ok(state.candidateRefreshCredits >= 1);

    state = hireBeginnerToRoster(state);
    state = launchJob(
      state,
      {
        jobId: 'job_01_house_pad',
        machineId: 'standardDieselSkid',
        operatorId: state.crewRoster[0].id,
        permit: true,
        safetyPrep: false,
      },
      TUNE,
      always(0.999),
    );
    assert.equal(state.safetyPrep, true);
    assert.equal(state.ledger.safetyPrep, 0);
    assert.equal(state.ledger.permit, Math.round(250 * 0.8));
    const rates = getOperatorRates(state, TUNE);
    assert.ok(rates.utilityStrikeChancePhase2 < TUNE.crewProgression.levels[0].utilityStrikeChancePhase2);
    assert.ok(jobInspectChance(state, TUNE) < TUNE.inspection.dailyChancePermitted + 1e-9);

    state.pendingNeighbor = { identityHidden: true, vip: true, vipHint: true };
    const hint = selectNeighborWatchHint(state, always(0.1), TUNE);
    assert.equal(hint.shown, true);
    assert.equal(hint.vip, true);
    const missed = selectNeighborWatchHint(state, always(0.9), TUNE);
    assert.equal(missed.shown, false);
  });

  it('cuts owned wear with the service truck', () => {
    let state = giveCash(freshState(), 20000);
    state = purchaseMachine(state, 'standardDieselSkid', TUNE);
    state = purchaseUpgrade(state, 'upg_service_truck', TUNE);
    state = hireBeginnerToRoster(state);
    state = launchJob(
      state,
      {
        jobId: 'job_01_house_pad',
        machineId: 'standardDieselSkid',
        operatorId: state.crewRoster[0].id,
        permit: false,
      },
      TUNE,
      always(0.999),
    );
    const costs = getMachineCosts(state.equipment[0], TUNE, state);
    assert.equal(
      costs.wearPerHr,
      TUNE.machines.standardDieselSkid.wearPerHrOwned * TUNE.officeUpgrades.upg_service_truck.ownedWearMul,
    );
  });
});

describe('return to office, autopsy, and bankruptcy retry', () => {
  it('records job history, unlocks the next contract, and returns to the Office', () => {
    const won = runJobClean({ tier: 'intermediate' });
    assert.equal(won.jobStatus, 'won');
    assert.equal(won.jobHistory.length, 1);
    assert.equal(won.jobHistory[0].jobId, 'job_01_house_pad');
    assert.ok(won.jobHistory[0].grossPayout >= 3800);
    const summary = selectOfficeSummary(won);
    assert.equal(summary.totalJobsCompleted, 1);
    const office = returnToOffice(won, TUNE, always(0));
    assert.equal(office.jobSetupComplete, false);
    assert.equal(office.screen, 'office');
    assert.equal(office.jobHistory.length, 1);
    assert.equal(office.cash, won.cash);
    const board = selectJobBoard(office, TUNE);
    assert.equal(board.find((job) => job.id === 'job_02_shop_pad').unlocked, true);
  });

  it('restores the pre-job snapshot on Retry Job after bankruptcy', () => {
    let state = startJob();
    assert.ok(state.preJobSnapshot);
    const snapshotCash = state.preJobCash;
    state.cash = 5;
    state = advanceHours(state, 2, TUNE, always(0.999));
    assert.equal(state.jobStatus, 'failed');
    const retried = retryJob(state, TUNE, always(0));
    assert.equal(retried.jobStatus, 'running');
    assert.equal(retried.jobSetupComplete, false);
    assert.equal(retried.cash, snapshotCash);
    assert.equal(retried.companyCash, snapshotCash);
  });

  it('resets to a starter company when retry has no usable snapshot', () => {
    const failed = startJob();
    failed.jobStatus = 'failed';
    failed.preJobSnapshot = null;
    failed.cash = 0;
    const retried = retryJobFromOffice(failed, TUNE, always(0));
    assert.equal(retried.cash, TUNE.startCash);
    assert.equal(retried.companyCash, TUNE.startCash);
    const wiped = newCompany(TUNE, always(0));
    assert.equal(wiped.jobHistory.length, 0);
    assert.equal(wiped.cash, 2500);
  });
});
