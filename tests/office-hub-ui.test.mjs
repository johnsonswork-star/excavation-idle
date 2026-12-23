import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TUNE } from '../src/tune.js';
import { createInitialState } from '../src/state.js';
import {
  selectJobBoard,
  selectFleet,
  selectCrew,
  selectUpgrades,
  selectFinancing,
  launchJob,
  purchaseMachine,
  purchaseUpgrade,
  hireRosterOperator,
  approveOfficeRaise,
  declineOfficeRaise,
  returnToOffice,
  retryJobFromOffice,
} from '../src/office.js';
import { always, candidateByTier, freshState } from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

describe('Office Hub UI binds to the v2 engine', () => {
  it('wires tabs, selectors, and office actions in source', () => {
    const ui = read('src/ui.js');
    const main = read('src/main.js');
    const canvas = read('src/jobsite-canvas.js');
    const css = read('style.css');

    assert.match(ui, /selectJobBoard/);
    assert.match(ui, /selectFleet/);
    assert.match(ui, /selectCrew/);
    assert.match(ui, /selectUpgrades/);
    assert.match(ui, /selectFinancing/);
    assert.match(ui, /selectNeighborWatchHint/);
    assert.match(ui, /data-office-tab="jobs"/);
    assert.match(ui, /data-office-tab="fleet"/);
    assert.match(ui, /data-office-tab="crew"/);
    assert.match(ui, /data-office-tab="office"/);
    assert.match(ui, /VIP Neighbor Watch Hint/);
    assert.match(ui, /MOBILIZE/);
    assert.match(ui, /Return to Office/);
    assert.match(ui, /Retry Job/);
    assert.match(ui, /Start Fresh/);
    assert.match(ui, /Operator wages/);
    assert.equal(ui.includes('Prev'), false);
    assert.equal(ui.includes('Flip'), false);

    assert.match(main, /Office\.launchJob/);
    assert.match(main, /Office\.purchaseMachine/);
    assert.match(main, /Office\.purchaseUpgrade/);
    assert.match(main, /Office\.approveOfficeRaise/);
    assert.match(main, /Office\.declineOfficeRaise/);
    assert.match(main, /Office\.returnToOffice/);
    assert.match(main, /Office\.retryJobFromOffice/);
    assert.match(main, /Office\.newCompany/);

    assert.match(canvas, /sprite\.miniExcavator/);
    assert.match(canvas, /sprite\.compactDozer/);
    assert.match(canvas, /mini-excavator/);
    assert.match(canvas, /compact-dozer/);
    assert.match(canvas, /ctx\.scale\(machine\.facing/);

    assert.match(css, /object-position:\s*center 20%/);
    assert.match(css, /\.office-tabs/);
    assert.match(css, /min-height:\s*var\(--tap\)/);
  });

  it('exposes all six jobs, five machines, and six upgrades to the hub', () => {
    const state = freshState();
    const jobs = selectJobBoard(state, TUNE);
    assert.equal(jobs.length, 6);
    assert.deepEqual(
      jobs.map((job) => job.shortName),
      [
        'Blue Ridge House Pad',
        'Farmersville Barndo Shop Pad and Culvert',
        'McKinney Pool Dig',
        'Princeton Utility and Septic Trenching',
        'Melissa Commercial Strip Center Pad',
        'Anna 3-Acre Subdivision and Detention Pond',
      ],
    );
    const fleet = selectFleet(state, TUNE);
    assert.equal(fleet.length, 5);
    assert.ok(fleet.some((machine) => machine.id === 'miniExcavator'));
    assert.ok(fleet.some((machine) => machine.id === 'compactDozer'));
    assert.equal(selectUpgrades(state, TUNE).length, 6);
    assert.equal(selectCrew(state, TUNE).roster.length, 0);
    const financing = selectFinancing(state, 'job_01_house_pad', TUNE);
    assert.equal(financing.credit.feeRate, 0.1);
  });

  it('launches a planned job, buys fleet and upgrades, and handles raises', () => {
    let state = freshState();
    state = { ...state, cash: 40000, companyCash: 40000 };
    state = purchaseMachine(state, 'standardDieselSkid', TUNE);
    state = purchaseUpgrade(state, 'upg_permit_runner', TUNE);
    const beginner = candidateByTier(state, 'beginner');
    state = hireRosterOperator(state, beginner.id, TUNE);
    state.pendingOfficeRaises = [
      {
        operatorId: state.crewRoster[0].id,
        operatorName: state.crewRoster[0].name,
        raiseAsk: 2,
        level: 2,
        title: 'Intermediate',
      },
    ];
    state.crewRoster[0].pendingRaise = true;
    const approved = approveOfficeRaise(state, state.crewRoster[0].id, TUNE);
    assert.equal(approved.pendingOfficeRaises.length, 0);

    let declined = hireRosterOperator(freshState(), candidateByTier(freshState(), 'beginner').id, TUNE);
    declined.pendingOfficeRaises = [
      {
        operatorId: declined.crewRoster[0].id,
        operatorName: declined.crewRoster[0].name,
        raiseAsk: 2,
        level: 2,
      },
    ];
    declined = declineOfficeRaise(declined, declined.crewRoster[0].id, TUNE, always(0.9));
    assert.equal(declined.crewRoster.length, 1);

    state = launchJob(
      approved,
      {
        jobId: 'job_01_house_pad',
        financing: 'cash',
        machineIds: ['standardDieselSkid'],
        operatorId: approved.crewRoster[0].id,
        permit: true,
      },
      TUNE,
      always(0.999),
    );
    assert.equal(state.jobSetupComplete, true);
    assert.equal(state.equipment[0].owned, true);
    assert.equal(state.ledger.machineUpfront, 0);
  });

  it('returns to the office after a win and retries from the pre-job snapshot', () => {
    const start = createInitialState(1_700_000_000_000, TUNE, always(0));
    const hired = hireRosterOperator(start, candidateByTier(start, 'intermediate').id, TUNE);
    const launched = launchJob(
      hired,
      {
        jobId: 'job_01_house_pad',
        machineId: 'standardDieselSkid',
        operatorId: hired.crewRoster[0].id,
        permit: true,
      },
      TUNE,
      always(0.999),
    );
    assert.ok(launched.preJobSnapshot);
    const failed = { ...launched, jobStatus: 'failed', cash: 0, companyCash: 0 };
    const retried = retryJobFromOffice(failed, TUNE, always(0));
    assert.equal(retried.screen, 'office');
    assert.equal(retried.jobSetupComplete, false);

    const won = {
      ...launched,
      jobStatus: 'won',
      settledJob: true,
      jobHistory: [{ jobId: 'job_01_house_pad', netProfit: 900 }],
      cash: 3200,
      companyCash: 3200,
    };
    const office = returnToOffice(won, TUNE, always(0));
    assert.equal(office.screen, 'office');
    assert.equal(office.jobHistory.length, 1);
    assert.equal(office.cash, 3200);
  });
});
