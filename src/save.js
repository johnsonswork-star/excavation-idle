/**
 * localStorage persistence and offline elapsed-time helper.
 * Catch-up elapsed time is capped at the TUNE offline limit.
 */

import { TUNE } from './tune.js';
import { migrateSaveToV2, normalizeState } from './state.js';

export const STORAGE_KEY = 'excavation-idle.save';

const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * @returns {Storage|null}
 */
function getStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Load a saved game. Returns null when storage is missing, empty, or corrupt.
 * @param {typeof TUNE} [tune]
 * @returns {import('./state.js').GameState|null}
 */
export function loadState(tune = TUNE) {
  const storage = getStorage();
  if (!storage) return null;

  let rawText;
  try {
    rawText = storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!rawText) return null;

  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') return null;
    return normalizeState(migrateSaveToV2(parsed, tune), Date.now(), tune);
  } catch {
    return null;
  }
}

/**
 * Persist the full game state, including lastTickAt.
 * @param {import('./state.js').GameState} state
 * @returns {boolean} True when the write succeeded.
 */
export function saveState(state) {
  const storage = getStorage();
  if (!storage || !state) return false;

  const payload = {
    ...state,
    lastTickAt: Number.isFinite(state.lastTickAt) ? state.lastTickAt : Date.now(),
  };

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove the saved game.
 * @returns {boolean}
 */
export function clearSave() {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Real milliseconds elapsed since lastTickAt, capped at the TUNE offline limit.
 * Missing or invalid timestamps yield 0.
 * @param {number|null|undefined} lastTickAt
 * @param {number} [now]
 * @param {typeof TUNE} [tune]
 * @returns {number}
 */
export function computeOfflineElapsedMs(lastTickAt, now = Date.now(), tune = TUNE) {
  if (!Number.isFinite(lastTickAt) || !Number.isFinite(now)) return 0;
  const raw = Math.max(0, now - lastTickAt);
  const capMs = tune.OFFLINE_CATCHUP_CAP_HOURS * MS_PER_HOUR;
  return Math.min(raw, capMs);
}
