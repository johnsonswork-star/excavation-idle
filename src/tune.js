/**
 * Single source of every Game Design number for Excavation Idle.
 * Values below are the final Level 1 balance from issue #8.
 * Other modules must read gameplay values from TUNE. Do not hard-code them.
 *
 * Compatibility aliases at the bottom keep the scaffold UI, save, and boot
 * modules working while UI Engineer updates those files in parallel.
 */

export const TUNE = {
  startCash: 2500,
  payoutMidDraw: 1300,
  payoutFinal: 2500,
  payoutTotal: 3800,
  onTimeBonus: 400,
  onTimeBonusMaxDays: 5,

  permitCost: 250,
  unpermittedFine: 1000,
  unpermittedDoubledPermit: 500,
  unpermittedStopWorkHours: 4,

  raiseAmount: 2,
  raiseAtHours: 24,
  raiseRefuseQuitChance: 0.7,

  neighborPayoff: 150,

  utilityStrikeWater: {
    cost: 850,
    downtimeHrs: 3,
    chance: 0.55,
  },
  utilityStrikeElectric: {
    cost: 1200,
    downtimeHrs: 4,
    chance: 0.45,
  },
  utilityStrikePhaseNumber: 2,

  minorMistakeHoursLostMin: 1,
  minorMistakeHoursLostMax: 2,

  operatorTiers: {
    beginner: {
      id: 'beginner',
      name: 'Beginner',
      level: 1,
      wagePerHr: 16,
      hireFee: 100,
      speedMul: 0.85,
      minorMistakeChance: 0.25,
      utilityStrikeChancePhase2: 0.25,
      startingSkillHours: 0,
    },
    intermediate: {
      id: 'intermediate',
      name: 'Intermediate',
      level: 2,
      wagePerHr: 20,
      hireFee: 200,
      speedMul: 1.0,
      minorMistakeChance: 0.1,
      utilityStrikeChancePhase2: 0.08,
      startingSkillHours: 20,
    },
    experienced: {
      id: 'experienced',
      name: 'Experienced',
      level: 3,
      wagePerHr: 25,
      hireFee: 400,
      speedMul: 1.15,
      minorMistakeChance: 0.03,
      utilityStrikeChancePhase2: 0.015,
      startingSkillHours: 50,
    },
  },
  operatorTierOrder: ['beginner', 'intermediate', 'experienced'],
  cheapestHireFee: 100,
  candidateNamePool: [
    'Luis Ortega',
    'Hank Briggs',
    'Tomas Ruiz',
    'Colt Brennan',
    'Rafael Soto',
    'Wes Harlan',
    'Mateo Alvarez',
    'Dustin Hale',
    'Marcus Ellison',
    'Owen Padilla',
    'Brett Callahan',
    'Jonah Briggs',
  ],

  skillHourThresholds: {
    beginner: 0,
    intermediate: 20,
    experienced: 50,
  },
  wrongMachineMinorMistakeChance: 0.35,
  wrongMachineUtilityStrikeChance: 0.3,
  wrongMachineSpeedMul: 0.7,

  machineNoiseTiers: {
    loudDiesel: {
      id: 'loudDiesel',
      name: 'Cheap Worn Diesel Rental',
      noiseMul: 2.5,
      fuelPerHr: 6,
      wearPerHr: 2,
      upfrontCost: 0,
    },
    standardDiesel: {
      id: 'standardDiesel',
      name: 'Maintained Diesel Skid Steer',
      noiseMul: 1.0,
      fuelPerHr: 7,
      wearPerHr: 4,
      upfrontCost: 0,
    },
    electric: {
      id: 'electric',
      name: 'Silent Electric Skid Steer',
      noiseMul: 0.05,
      fuelPerHr: 3,
      wearPerHr: 2,
      upfrontCost: 350,
    },
  },
  defaultNoiseTier: 'standardDiesel',

  noiseComplaint: {
    baseHourlyRate: 0.015,
    maxHourlyProb: 0.45,
    maxComplaintsPerDay: 1,
    ignoreInspectorBonus: 0.35,
    escalatedFine: 300,
    escalatedDowntimeHrs: 4,
    escalatedInspectorBonus: 0.6,
  },

  ordinanceWindows: {
    restrictedEarly: { startHour: 5, endHour: 7, timeMul: 8.0 },
    shoulderMorning: { startHour: 7, endHour: 8, timeMul: 1.5 },
    permittedDay: { startHour: 8, endHour: 18, timeMul: 0.2 },
    shoulderEvening: { startHour: 18, endHour: 19, timeMul: 2.0 },
    restrictedLate: { startHour: 19, endHour: 21, timeMul: 6.0 },
  },

  proximityModifiers: {
    tightResidential: 1.5,
    residential: 1.0,
    ruralAcreage: 0.35,
    isolated: 0.05,
  },
  defaultProximity: 'residential',

  inspection: {
    dailyChancePermitted: 0.1,
    dailyChanceUnpermitted: 0.18,
    maxDailyChance: 0.95,
    safetyPrepCost: 75,
    violationChanceNoPrep: 0.35,
    violationChanceWithPrep: 0.05,
    safetyViolations: {
      missingCones: {
        id: 'missingCones',
        label: 'Missing traffic cones at entrance',
        fine: 125,
        downtimeHrs: 1.0,
      },
      missingSignage: {
        id: 'missingSignage',
        label: 'Missing safety signage or barricades',
        fine: 150,
        downtimeHrs: 1.5,
      },
      siltFenceGap: {
        id: 'siltFenceGap',
        label: 'Silt fence or erosion control gap',
        fine: 175,
        downtimeHrs: 2.0,
      },
    },
    safetyViolationOrder: ['missingCones', 'missingSignage', 'siltFenceGap'],
  },

  neighborEncounter: {
    bribeCost: 150,
    vipChance: 0.2,
    vipTitles: ['HOA President', 'City Council Member', 'Code Board Chair'],
    ordinaryBribeSuccessChance: 0.75,
    ordinaryBribeRepeatSuccessChance: 0.45,
    ordinaryBackfireFine: 300,
    ordinaryBackfireDowntimeHrs: 4,
    ordinaryBackfireInspectorBonus: 0.5,
    vipBribeSuccessChance: 0.0,
    vipBackfireFine: 1800,
    vipBackfireDowntimeHrs: 9,
    vipBackfireImmediateInspector: true,
    bankruptcyThreshold: 0,
    bribeSuccessChance: 0.6,
    bribeRepeatSuccessChance: 0.35,
    bribeBackfireFine: 300,
    bribeBackfireDowntimeHrs: 4,
    bribeBackfireInspectorBonus: 0.5,
  },

  phases: [
    { id: 1, name: 'Mobilize Equipment', machineHours: 4 },
    { id: 2, name: 'Excavate / Dig Pad', machineHours: 16 },
    { id: 3, name: 'Haul in Base Material', machineHours: 14 },
    { id: 4, name: 'Compact / Pack Material', machineHours: 10 },
  ],
  phaseHours: [4, 16, 14, 10],
  totalMachineHours: 44,

  allowedShiftStart: 5,
  allowedShiftEnd: 21,
  maxScheduledHoursPerDay: 14,
  baselineScheduleStart: 8,
  baselineScheduleEnd: 17,
  quietHoursStart: 7,
  quietHoursEnd: 18,

  realMinutesPerDay: 90,
  testSpeedMultipliers: [1, 10, 60],
  defaultSpeedMultiplier: 1,
  offlineCatchupCapHours: 24,
  defaultAwayPolicy: 'playItSafe',

  jobId: 'job-01',
  jobName: 'Oak Creek House Pad',
  startingMachineType: 'skidSteer',
  startingMachineName: 'Skid Steer',
  startingMachineId: 'eq-skid-steer',
};

TUNE.STARTING_CASH = TUNE.startCash;
TUNE.PAYOUT_DRAW_AFTER_PHASE_2 = TUNE.payoutMidDraw;
TUNE.PAYOUT_DRAW_AFTER_PHASE_4 = TUNE.payoutFinal;
TUNE.PAYOUT_TOTAL = TUNE.payoutTotal;
TUNE.ON_TIME_BONUS = TUNE.onTimeBonus;
TUNE.ON_TIME_BONUS_MAX_DAYS = TUNE.onTimeBonusMaxDays;
TUNE.PERMIT_COST = TUNE.permitCost;
TUNE.UNPERMITTED_STOP_WORK_FINE = TUNE.unpermittedFine;
TUNE.UNPERMITTED_FORCED_PERMIT_COST = TUNE.unpermittedDoubledPermit;
TUNE.UNPERMITTED_MACHINE_HOURS_LOST = TUNE.unpermittedStopWorkHours;
TUNE.OPERATOR_RAISE_AMOUNT = TUNE.raiseAmount;
TUNE.OPERATOR_RAISE_AT_HOURS = TUNE.raiseAtHours;
TUNE.OPERATOR_REFUSE_RAISE_QUIT_CHANCE = TUNE.raiseRefuseQuitChance;
TUNE.NEIGHBOR_PAYOFF_COST = TUNE.neighborPayoff;
TUNE.PHASES = TUNE.phases;
TUNE.TOTAL_MACHINE_HOURS = TUNE.totalMachineHours;
TUNE.QUIET_HOURS_START = TUNE.quietHoursStart;
TUNE.QUIET_HOURS_END = TUNE.quietHoursEnd;
TUNE.ALLOWED_SHIFT_START = TUNE.allowedShiftStart;
TUNE.ALLOWED_SHIFT_END = TUNE.allowedShiftEnd;
TUNE.MAX_SCHEDULED_HOURS_PER_DAY = TUNE.maxScheduledHoursPerDay;
TUNE.BASELINE_SCHEDULE_START = TUNE.baselineScheduleStart;
TUNE.BASELINE_SCHEDULE_END = TUNE.baselineScheduleEnd;
TUNE.REAL_MINUTES_PER_DAY = TUNE.realMinutesPerDay;
TUNE.TEST_SPEED_MULTIPLIERS = TUNE.testSpeedMultipliers;
TUNE.DEFAULT_SPEED_MULTIPLIER = TUNE.defaultSpeedMultiplier;
TUNE.OFFLINE_CATCHUP_CAP_HOURS = TUNE.offlineCatchupCapHours;
TUNE.DEFAULT_AWAY_POLICY = TUNE.defaultAwayPolicy;
TUNE.STARTING_MACHINE_TYPE = TUNE.startingMachineType;
TUNE.STARTING_MACHINE_NAME = TUNE.startingMachineName;
TUNE.STARTING_OPERATOR_NAME = 'Unassigned';
TUNE.OPERATOR_WAGE = TUNE.operatorTiers.intermediate.wagePerHr;
TUNE.REPLACEMENT_HIRE_UPFRONT = TUNE.cheapestHireFee;
TUNE.SKID_STEER_FUEL_WEAR_PER_HOUR =
  TUNE.machineNoiseTiers.standardDiesel.fuelPerHr +
  TUNE.machineNoiseTiers.standardDiesel.wearPerHr;
TUNE.WRONG_MACHINE_MINOR_MISTAKE_CHANCE = TUNE.wrongMachineMinorMistakeChance;
TUNE.WRONG_MACHINE_UTILITY_STRIKE_CHANCE = TUNE.wrongMachineUtilityStrikeChance;
TUNE.MINOR_MISTAKE_HOURS_LOST_MIN = TUNE.minorMistakeHoursLostMin;
TUNE.MINOR_MISTAKE_HOURS_LOST_MAX = TUNE.minorMistakeHoursLostMax;
TUNE.UTILITY_STRIKE_PHASE_NUMBER = TUNE.utilityStrikePhaseNumber;
