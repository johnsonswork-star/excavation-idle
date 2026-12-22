/**
 * Single source of every Game Design number for Excavation Idle.
 * Other modules must read gameplay values from TUNE. Do not hard-code them.
 *
 * @typedef {Object} TunePhase
 * @property {number} id
 * @property {string} name
 * @property {number} machineHours
 *
 * @typedef {Object} TuneSkillTier
 * @property {number} level
 * @property {string} name
 * @property {number} minHours
 * @property {number|null} maxHours Inclusive upper bound, or null for no cap.
 * @property {number} outputMultiplier
 * @property {number} minorMistakeChance
 * @property {number} utilityStrikeChancePhase2
 *
 * @typedef {Object} TuneConfig
 * @property {number} STARTING_CASH
 * @property {number} REPLACEMENT_HIRE_UPFRONT
 * @property {number} REPLACEMENT_HIRE_WAGE
 * @property {number} REPLACEMENT_HIRE_SKILL_LEVEL
 * @property {number} PERMIT_COST
 * @property {number} UNPERMITTED_CATCH_BASE_DAILY_CHANCE
 * @property {number} UNPERMITTED_CATCH_IGNORED_NEIGHBOR_BONUS
 * @property {number} UNPERMITTED_STOP_WORK_FINE
 * @property {number} UNPERMITTED_FORCED_PERMIT_COST
 * @property {number} UNPERMITTED_MACHINE_HOURS_LOST
 * @property {number} OPERATOR_WAGE
 * @property {number} OPERATOR_RAISE_AMOUNT
 * @property {number} OPERATOR_WAGE_AFTER_RAISE
 * @property {number} OPERATOR_RAISE_AT_HOURS
 * @property {number} OPERATOR_REFUSE_RAISE_QUIT_CHANCE
 * @property {number} SKID_STEER_FUEL_WEAR_PER_HOUR
 * @property {number} BASELINE_OPERATING_COST_PER_HOUR
 * @property {number} OPERATING_COST_AFTER_RAISE_PER_HOUR
 * @property {number} PAYOUT_TOTAL
 * @property {number} PAYOUT_DRAW_AFTER_PHASE_2
 * @property {number} PAYOUT_DRAW_AFTER_PHASE_4
 * @property {number} ON_TIME_BONUS
 * @property {number} ON_TIME_BONUS_MAX_DAYS
 * @property {TunePhase[]} PHASES
 * @property {number} TOTAL_MACHINE_HOURS
 * @property {number} QUIET_HOURS_START
 * @property {number} QUIET_HOURS_END
 * @property {number} ALLOWED_SHIFT_START
 * @property {number} ALLOWED_SHIFT_END
 * @property {number} MAX_SCHEDULED_HOURS_PER_DAY
 * @property {number} NEIGHBOR_COMPLAINT_RISK_PER_OFF_QUIET_HOUR
 * @property {number} BASELINE_SCHEDULE_START
 * @property {number} BASELINE_SCHEDULE_END
 * @property {number} NEIGHBOR_QUIET_HOURS_LOST
 * @property {number} NEIGHBOR_PAYOFF_COST
 * @property {number} UTILITY_STRIKE_FINE
 * @property {number} UTILITY_STRIKE_DOWNTIME_HOURS
 * @property {number} UTILITY_STRIKE_PHASE_NUMBER
 * @property {number} MINOR_MISTAKE_HOURS_LOST_MIN
 * @property {number} MINOR_MISTAKE_HOURS_LOST_MAX
 * @property {TuneSkillTier[]} SKILL_TIERS
 * @property {number} WRONG_MACHINE_MINOR_MISTAKE_CHANCE
 * @property {number} WRONG_MACHINE_UTILITY_STRIKE_CHANCE
 * @property {number} REAL_MINUTES_PER_DAY
 * @property {number[]} TEST_SPEED_MULTIPLIERS
 * @property {number} DEFAULT_SPEED_MULTIPLIER
 * @property {number} OFFLINE_CATCHUP_CAP_HOURS
 * @property {string} DEFAULT_AWAY_POLICY
 * @property {string} STARTING_OPERATOR_NAME
 * @property {string} STARTING_MACHINE_TYPE
 * @property {string} STARTING_MACHINE_NAME
 */

/** @type {TuneConfig} */
export const TUNE = {
  STARTING_CASH: 3000,

  REPLACEMENT_HIRE_UPFRONT: 350,
  REPLACEMENT_HIRE_WAGE: 27,
  REPLACEMENT_HIRE_SKILL_LEVEL: 1,

  PERMIT_COST: 600,
  UNPERMITTED_CATCH_BASE_DAILY_CHANCE: 0.15,
  UNPERMITTED_CATCH_IGNORED_NEIGHBOR_BONUS: 0.35,
  UNPERMITTED_STOP_WORK_FINE: 1500,
  UNPERMITTED_FORCED_PERMIT_COST: 600,
  UNPERMITTED_MACHINE_HOURS_LOST: 4,

  OPERATOR_WAGE: 25,
  OPERATOR_RAISE_AMOUNT: 4,
  OPERATOR_WAGE_AFTER_RAISE: 29,
  OPERATOR_RAISE_AT_HOURS: 24,
  OPERATOR_REFUSE_RAISE_QUIT_CHANCE: 0.7,

  SKID_STEER_FUEL_WEAR_PER_HOUR: 15,
  BASELINE_OPERATING_COST_PER_HOUR: 40,
  OPERATING_COST_AFTER_RAISE_PER_HOUR: 44,

  PAYOUT_TOTAL: 4500,
  PAYOUT_DRAW_AFTER_PHASE_2: 1500,
  PAYOUT_DRAW_AFTER_PHASE_4: 3000,
  ON_TIME_BONUS: 500,
  ON_TIME_BONUS_MAX_DAYS: 5,

  PHASES: [
    { id: 1, name: 'Mobilize Equipment', machineHours: 4 },
    { id: 2, name: 'Excavate / Dig Pad', machineHours: 16 },
    { id: 3, name: 'Haul in Base Material', machineHours: 14 },
    { id: 4, name: 'Compact / Pack Material', machineHours: 10 },
  ],
  TOTAL_MACHINE_HOURS: 44,

  QUIET_HOURS_START: 7,
  QUIET_HOURS_END: 18,
  ALLOWED_SHIFT_START: 5,
  ALLOWED_SHIFT_END: 21,
  MAX_SCHEDULED_HOURS_PER_DAY: 14,
  NEIGHBOR_COMPLAINT_RISK_PER_OFF_QUIET_HOUR: 0.12,
  BASELINE_SCHEDULE_START: 8,
  BASELINE_SCHEDULE_END: 17,

  NEIGHBOR_QUIET_HOURS_LOST: 2,
  NEIGHBOR_PAYOFF_COST: 250,

  UTILITY_STRIKE_FINE: 900,
  UTILITY_STRIKE_DOWNTIME_HOURS: 4,
  UTILITY_STRIKE_PHASE_NUMBER: 2,

  MINOR_MISTAKE_HOURS_LOST_MIN: 1,
  MINOR_MISTAKE_HOURS_LOST_MAX: 2,

  SKILL_TIERS: [
    {
      level: 1,
      name: 'Novice',
      minHours: 0,
      maxHours: 19,
      outputMultiplier: 1.0,
      minorMistakeChance: 0.18,
      utilityStrikeChancePhase2: 0.12,
    },
    {
      level: 2,
      name: 'Competent',
      minHours: 20,
      maxHours: 49,
      outputMultiplier: 1.1,
      minorMistakeChance: 0.08,
      utilityStrikeChancePhase2: 0.04,
    },
    {
      level: 3,
      name: 'Pro',
      minHours: 50,
      maxHours: null,
      outputMultiplier: 1.2,
      minorMistakeChance: 0.02,
      utilityStrikeChancePhase2: 0.01,
    },
  ],
  WRONG_MACHINE_MINOR_MISTAKE_CHANCE: 0.35,
  WRONG_MACHINE_UTILITY_STRIKE_CHANCE: 0.3,

  REAL_MINUTES_PER_DAY: 90,
  TEST_SPEED_MULTIPLIERS: [1, 10, 60],
  DEFAULT_SPEED_MULTIPLIER: 1,

  OFFLINE_CATCHUP_CAP_HOURS: 24,

  DEFAULT_AWAY_POLICY: 'playItSafe',

  STARTING_OPERATOR_NAME: 'Dale',
  STARTING_MACHINE_TYPE: 'skidSteer',
  STARTING_MACHINE_NAME: 'Skid Steer',
};
