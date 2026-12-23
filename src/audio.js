/**
 * Procedural Web Audio SFX and machine loops for Excavation Idle.
 *
 * All sounds are original procedural Web Audio synthesis (CC0).
 * Zero third-party audio assets and zero external audio files.
 *
 * Safe to import in Node: missing window, AudioContext, localStorage, and
 * document never throw. Create or resume the AudioContext only from
 * initAudio(), which UI should call on a user gesture (tap / click).
 *
 * UI wiring:
 *   import { initAudio, isMuted, toggleMute, syncEngineAudio, playSfx } from './audio.js';
 *   button click: initAudio(); playSfx('cardSnap');
 *   mute button: initAudio(); toggleMute();
 *   each render / canvas tick: syncEngineAudio(state);
 */

export const AUDIO_STORAGE_KEY = 'excavation-idle.audioMuted';

export const ENGINE_TIERS = ['loudDiesel', 'standardDiesel', 'electric'];

export const SFX_NAMES = [
  'cardSnap',
  'scoop',
  'dump',
  'backupBeep',
  'alert',
  'payout',
];

const SFX_ALIASES = {
  cardSnap: 'cardSnap',
  stamp: 'cardSnap',
  card: 'cardSnap',
  office: 'cardSnap',
  scoop: 'scoop',
  dirtScoop: 'scoop',
  dump: 'dump',
  dumpThud: 'dump',
  backupBeep: 'backupBeep',
  truckBeep: 'backupBeep',
  backup: 'backupBeep',
  alert: 'alert',
  eventAlert: 'alert',
  neighbor: 'alert',
  inspector: 'alert',
  payout: 'payout',
  victory: 'payout',
  win: 'payout',
  chime: 'payout',
};

const SFX_THROTTLE_MS = {
  cardSnap: 70,
  scoop: 90,
  dump: 110,
  backupBeep: 420,
  alert: 280,
  payout: 320,
};

const TIER_GAIN = {
  loudDiesel: 0.2,
  standardDiesel: 0.13,
  electric: 0.055,
};

const RAMP_SEC = 0.06;
const MUTE_RAMP_SEC = 0.04;
const MASTER_LEVEL = 0.82;
const SFX_BUS_LEVEL = 0.9;
const MAX_SFX_VOICES = 8;

let muted = readStoredMute() === true;
let unlocked = false;
let ctx = null;
let masterGain = null;
let engineGain = null;
let sfxGain = null;
let noiseBuffer = null;
let loopsStarted = false;
let activeTier = 'standardDiesel';
let engineWanted = false;
let lastEngineCue = { tier: 'standardDiesel', running: false };
let sfxVoices = 0;
const lastSfxAt = Object.create(null);
const tierGains = {
  loudDiesel: null,
  standardDiesel: null,
  electric: null,
};

/**
 * Create or resume the AudioContext. Call from a user gesture.
 * @returns {boolean} True when a live audio context is available.
 */
export function initAudio() {
  try {
    const stored = readStoredMute();
    if (stored !== null) muted = stored;
    const audioCtx = ensureContext();
    if (!audioCtx) return false;
    unlocked = true;
    resumeContext(audioCtx);
    startLoops(audioCtx);
    activeTier = lastEngineCue.tier;
    engineWanted = lastEngineCue.running && !muted;
    applyMuteGain(true);
    applyEngineGains(true);
    return audioCtx.state !== 'closed';
  } catch {
    return false;
  }
}

/**
 * @returns {boolean}
 */
export function isMuted() {
  return Boolean(muted);
}

/**
 * Flip mute, persist it, and ramp the master bus.
 * @returns {boolean} The mute state after the toggle.
 */
export function toggleMute() {
  return setMuted(!muted);
}

/**
 * Issue #23 alias. Pass a boolean to set mute explicitly.
 * @param {boolean} [nextMuted]
 * @returns {boolean} The mute state after the call.
 */
export function setMuted(nextMuted) {
  try {
    if (typeof nextMuted === 'boolean') muted = nextMuted;
    writeStoredMute(muted);
    applyMuteGain(false);
    applyEngineGains(false);
    return muted;
  } catch {
    return Boolean(muted);
  }
}

/**
 * Match the machine loop to game state or an explicit cue.
 * Accepts the live game state, or `{ tier, running, active, paused, halted, offHours }`.
 * Pass null to ramp the loop down.
 *
 * @param {object|null|undefined} stateOrOptions
 * @returns {void}
 */
export function syncEngineAudio(stateOrOptions) {
  try {
    const cue = readEngineCue(stateOrOptions);
    lastEngineCue = cue;
    activeTier = cue.tier;
    engineWanted = cue.running && !muted;
    if (!unlocked || !ctx || ctx.state === 'closed') return;
    startLoops(ctx);
    applyEngineGains(false);
  } catch {
    // Keep the game loop alive if audio nodes fail.
  }
}

/**
 * Issue #23 alias for syncEngineAudio.
 * @param {object|null|undefined} stateOrOptions
 * @returns {void}
 */
export function updateEngineLoop(stateOrOptions) {
  syncEngineAudio(stateOrOptions);
}

/**
 * Play a one-shot procedural cue. Unknown names are ignored.
 * Canonical names: cardSnap, scoop, dump, backupBeep, alert, payout.
 *
 * @param {string} name
 * @returns {boolean} True when a voice was started.
 */
export function playSfx(name) {
  try {
    const key = resolveSfxName(name);
    if (!key) return false;
    if (muted || !unlocked) return false;
    const audioCtx = ctx;
    if (!audioCtx || audioCtx.state === 'closed') return false;
    if (!sfxGain) return false;
    if (sfxVoices >= MAX_SFX_VOICES) return false;
    const nowMs = nowMsSafe();
    const wait = SFX_THROTTLE_MS[key] || 80;
    if (lastSfxAt[key] && nowMs - lastSfxAt[key] < wait) return false;
    lastSfxAt[key] = nowMs;
    startSfxVoice(audioCtx, key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Map a caller-facing SFX name onto a canonical cue.
 * @param {unknown} name
 * @returns {string|null}
 */
export function resolveSfxName(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  return SFX_ALIASES[trimmed] || SFX_ALIASES[trimmed.toLowerCase()] || null;
}

/**
 * Read tier and whether the machine should be audible.
 * @param {object|null|undefined} stateOrOptions
 * @returns {{ tier: string, running: boolean }}
 */
export function readEngineCue(stateOrOptions) {
  if (!stateOrOptions || typeof stateOrOptions !== 'object') {
    return { tier: lastEngineCue.tier || 'standardDiesel', running: false };
  }

  const tier = normalizeEngineTier(
    stateOrOptions.tier
      || stateOrOptions.machineTier
      || stateOrOptions.noiseTier
      || (stateOrOptions.equipment
        && stateOrOptions.equipment[0]
        && (stateOrOptions.equipment[0].noiseTier || stateOrOptions.equipment[0].tier))
      || lastEngineCue.tier
      || 'standardDiesel',
  );

  if (looksLikeGameState(stateOrOptions)) {
    return { tier, running: isMachineAudible(stateOrOptions) };
  }

  if (stateOrOptions.halted === true || stateOrOptions.offHours === true) {
    return { tier, running: false };
  }
  if (stateOrOptions.paused === true) {
    return { tier, running: false };
  }
  if (typeof stateOrOptions.running === 'boolean') {
    return { tier, running: stateOrOptions.running };
  }
  if (typeof stateOrOptions.active === 'boolean') {
    return { tier, running: stateOrOptions.active };
  }
  return { tier, running: lastEngineCue.running };
}

/**
 * @param {unknown} tierId
 * @returns {string}
 */
export function normalizeEngineTier(tierId) {
  if (tierId === 'silentElectric' || tierId === 'electric') return 'electric';
  if (tierId === 'loudDiesel') return 'loudDiesel';
  if (tierId === 'standardDiesel') return 'standardDiesel';
  return 'standardDiesel';
}

function looksLikeGameState(value) {
  return Boolean(
    value.equipment
      || value.jobStatus
      || value.schedule
      || value.dayFlags
      || value.jobSetupComplete === true
      || value.jobSetupComplete === false
      || Number.isFinite(value.inGameHour),
  );
}

function isMachineAudible(state) {
  if (!state || state.jobSetupComplete !== true) return false;
  if (state.jobStatus && state.jobStatus !== 'running') return false;
  if (state.paused) return false;
  if (state.dayFlags && state.dayFlags.shutDownToday) return false;
  if (state.dayFlags && Number(state.dayFlags.downtimeHoursRemaining) > 0) return false;
  if (hasAudioHalt(state)) return false;
  const hour = Number(state.inGameHour);
  const start = state.schedule && Number.isFinite(state.schedule.startHour)
    ? state.schedule.startHour
    : 8;
  const end = state.schedule && Number.isFinite(state.schedule.endHour)
    ? state.schedule.endHour
    : 17;
  if (Number.isFinite(hour) && (hour < start || hour >= end)) return false;
  const machine = state.equipment && state.equipment[0];
  if (!machine || !machine.assignedOperatorId) return false;
  return true;
}

function hasAudioHalt(state) {
  const items = Array.isArray(state.siteInbox) ? state.siteInbox : [];
  if (items.some((item) => item && (item.type === 'neighbor' || item.type === 'inspector' || item.type === 'stopWork'))) {
    return true;
  }
  if (state.pendingStopWork) return true;
  if (state.pendingNeighbor) return true;
  return false;
}

function getRoot() {
  return typeof globalThis !== 'undefined' ? globalThis : {};
}

function getAudioContextCtor() {
  const root = getRoot();
  return root.AudioContext || root.webkitAudioContext || null;
}

function getStorage() {
  try {
    const root = getRoot();
    if (typeof root.localStorage === 'undefined') return null;
    return root.localStorage;
  } catch {
    return null;
  }
}

function readStoredMute() {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUDIO_STORAGE_KEY);
    if (raw === null || raw === undefined) return null;
    return raw === '1' || raw === 'true';
  } catch {
    return null;
  }
}

function writeStoredMute(value) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(AUDIO_STORAGE_KEY, value ? '1' : '0');
  } catch {
    // Private mode and quota errors must not break mute.
  }
}

function ensureContext() {
  if (ctx && ctx.state !== 'closed') {
    if (!masterGain) buildGraph(ctx);
    return ctx;
  }
  const Ctor = getAudioContextCtor();
  if (typeof Ctor !== 'function') return null;
  ctx = new Ctor();
  buildGraph(ctx);
  bindVisibility();
  return ctx;
}

function resumeContext(audioCtx) {
  if (!audioCtx || typeof audioCtx.resume !== 'function') return;
  if (audioCtx.state === 'suspended') {
    try {
      const result = audioCtx.resume();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Autoplay policies can reject resume until the next gesture.
    }
  }
}

function buildGraph(audioCtx) {
  masterGain = audioCtx.createGain();
  engineGain = audioCtx.createGain();
  sfxGain = audioCtx.createGain();
  masterGain.gain.value = muted ? 0 : MASTER_LEVEL;
  engineGain.gain.value = 0;
  sfxGain.gain.value = SFX_BUS_LEVEL;

  if (typeof audioCtx.createDynamicsCompressor === 'function') {
    const compressor = audioCtx.createDynamicsCompressor();
    setParam(compressor.threshold, -18);
    setParam(compressor.knee, 10);
    setParam(compressor.ratio, 3.5);
    setParam(compressor.attack, 0.004);
    setParam(compressor.release, 0.12);
    masterGain.connect(compressor);
    compressor.connect(audioCtx.destination);
  } else {
    masterGain.connect(audioCtx.destination);
  }

  engineGain.connect(masterGain);
  sfxGain.connect(masterGain);

  ENGINE_TIERS.forEach((tier) => {
    const gain = audioCtx.createGain();
    gain.gain.value = 0;
    gain.connect(engineGain);
    tierGains[tier] = gain;
  });

  noiseBuffer = makeNoiseBuffer(audioCtx, 1.25);
}

function startLoops(audioCtx) {
  if (loopsStarted) return;
  loopsStarted = true;
  startLoudDiesel(audioCtx, tierGains.loudDiesel);
  startStandardDiesel(audioCtx, tierGains.standardDiesel);
  startElectric(audioCtx, tierGains.electric);
}

function startLoudDiesel(audioCtx, dest) {
  const rumble = audioCtx.createOscillator();
  rumble.type = 'sawtooth';
  rumble.frequency.value = 78;
  const rumbleFilter = audioCtx.createBiquadFilter();
  rumbleFilter.type = 'lowpass';
  rumbleFilter.frequency.value = 420;
  rumbleFilter.Q.value = 0.9;
  const rumbleGain = audioCtx.createGain();
  rumbleGain.gain.value = 0.55;

  const knock = audioCtx.createOscillator();
  knock.type = 'square';
  knock.frequency.value = 39;
  const knockGain = audioCtx.createGain();
  knockGain.gain.value = 0.18;

  const chatter = audioCtx.createOscillator();
  chatter.type = 'sawtooth';
  chatter.frequency.value = 156;
  const chatterGain = audioCtx.createGain();
  chatterGain.gain.value = 0.12;

  const wobble = audioCtx.createOscillator();
  wobble.type = 'sine';
  wobble.frequency.value = 7.4;
  const wobbleDepth = audioCtx.createGain();
  wobbleDepth.gain.value = 9;
  wobble.connect(wobbleDepth);
  wobbleDepth.connect(rumble.frequency);

  const noise = makeLoopNoise(audioCtx);
  const noiseFilter = audioCtx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = 280;
  noiseFilter.Q.value = 0.7;
  const noiseGain = audioCtx.createGain();
  noiseGain.gain.value = 0.22;

  rumble.connect(rumbleFilter);
  rumbleFilter.connect(rumbleGain);
  rumbleGain.connect(dest);
  knock.connect(knockGain);
  knockGain.connect(dest);
  chatter.connect(chatterGain);
  chatterGain.connect(dest);
  if (noise) {
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(dest);
  }

  startNode(rumble);
  startNode(knock);
  startNode(chatter);
  startNode(wobble);
  startNode(noise);
}

function startStandardDiesel(audioCtx, dest) {
  const body = audioCtx.createOscillator();
  body.type = 'triangle';
  body.frequency.value = 96;
  const bodyFilter = audioCtx.createBiquadFilter();
  bodyFilter.type = 'lowpass';
  bodyFilter.frequency.value = 640;
  const bodyGain = audioCtx.createGain();
  bodyGain.gain.value = 0.5;

  const harmonic = audioCtx.createOscillator();
  harmonic.type = 'sine';
  harmonic.frequency.value = 192;
  const harmonicGain = audioCtx.createGain();
  harmonicGain.gain.value = 0.16;

  const purr = audioCtx.createOscillator();
  purr.type = 'sine';
  purr.frequency.value = 5.2;
  const purrDepth = audioCtx.createGain();
  purrDepth.gain.value = 3.2;
  purr.connect(purrDepth);
  purrDepth.connect(body.frequency);

  const noise = makeLoopNoise(audioCtx);
  const noiseFilter = audioCtx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = 520;
  noiseFilter.Q.value = 1.1;
  const noiseGain = audioCtx.createGain();
  noiseGain.gain.value = 0.08;

  body.connect(bodyFilter);
  bodyFilter.connect(bodyGain);
  bodyGain.connect(dest);
  harmonic.connect(harmonicGain);
  harmonicGain.connect(dest);
  if (noise) {
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(dest);
  }

  startNode(body);
  startNode(harmonic);
  startNode(purr);
  startNode(noise);
}

function startElectric(audioCtx, dest) {
  const whirr = audioCtx.createOscillator();
  whirr.type = 'sine';
  whirr.frequency.value = 420;
  const whirrGain = audioCtx.createGain();
  whirrGain.gain.value = 0.28;

  const air = audioCtx.createOscillator();
  air.type = 'triangle';
  air.frequency.value = 860;
  const airFilter = audioCtx.createBiquadFilter();
  airFilter.type = 'highpass';
  airFilter.frequency.value = 500;
  const airGain = audioCtx.createGain();
  airGain.gain.value = 0.08;

  const shimmer = audioCtx.createOscillator();
  shimmer.type = 'sine';
  shimmer.frequency.value = 6.8;
  const shimmerDepth = audioCtx.createGain();
  shimmerDepth.gain.value = 12;
  shimmer.connect(shimmerDepth);
  shimmerDepth.connect(whirr.frequency);

  whirr.connect(whirrGain);
  whirrGain.connect(dest);
  air.connect(airFilter);
  airFilter.connect(airGain);
  airGain.connect(dest);

  startNode(whirr);
  startNode(air);
  startNode(shimmer);
}

function startSfxVoice(audioCtx, key) {
  sfxVoices += 1;
  const release = () => {
    sfxVoices = Math.max(0, sfxVoices - 1);
  };
  try {
    if (key === 'cardSnap') playCardSnap(audioCtx, release);
    else if (key === 'scoop') playScoop(audioCtx, release);
    else if (key === 'dump') playDump(audioCtx, release);
    else if (key === 'backupBeep') playBackupBeep(audioCtx, release);
    else if (key === 'alert') playAlert(audioCtx, release);
    else if (key === 'payout') playPayout(audioCtx, release);
    else release();
  } catch {
    release();
  }
}

function playCardSnap(audioCtx, done) {
  const t = audioCtx.currentTime;
  const noise = makeBurstNoise(audioCtx, 0.05);
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 2400;
  filter.Q.value = 1.4;
  const gain = audioCtx.createGain();
  envelope(gain.gain, t, 0.0008, 0.012, 0.045, 0.28);
  if (noise) {
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(sfxGain);
    startNode(noise, t);
    stopNode(noise, t + 0.06);
  }

  const click = audioCtx.createOscillator();
  click.type = 'square';
  click.frequency.setValueAtTime(1680, t);
  click.frequency.exponentialRampToValueAtTime(720, t + 0.04);
  const clickGain = audioCtx.createGain();
  envelope(clickGain.gain, t, 0.0006, 0.01, 0.04, 0.12);
  click.connect(clickGain);
  clickGain.connect(sfxGain);
  startNode(click, t);
  stopNode(click, t + 0.05);
  scheduleDone(done, 80);
}

function playScoop(audioCtx, done) {
  const t = audioCtx.currentTime;
  const noise = makeBurstNoise(audioCtx, 0.16);
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(900, t);
  filter.frequency.exponentialRampToValueAtTime(280, t + 0.14);
  filter.Q.value = 0.8;
  const gain = audioCtx.createGain();
  envelope(gain.gain, t, 0.008, 0.05, 0.15, 0.26);
  if (noise) {
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(sfxGain);
    startNode(noise, t);
    stopNode(noise, t + 0.17);
  }
  scheduleDone(done, 190);
}

function playDump(audioCtx, done) {
  const t = audioCtx.currentTime;
  const thud = audioCtx.createOscillator();
  thud.type = 'sine';
  thud.frequency.setValueAtTime(148, t);
  thud.frequency.exponentialRampToValueAtTime(72, t + 0.16);
  const thudGain = audioCtx.createGain();
  envelope(thudGain.gain, t, 0.004, 0.04, 0.18, 0.34);
  thud.connect(thudGain);
  thudGain.connect(sfxGain);
  startNode(thud, t);
  stopNode(thud, t + 0.2);

  const grit = makeBurstNoise(audioCtx, 0.12);
  const gritFilter = audioCtx.createBiquadFilter();
  gritFilter.type = 'lowpass';
  gritFilter.frequency.value = 380;
  const gritGain = audioCtx.createGain();
  envelope(gritGain.gain, t, 0.003, 0.03, 0.12, 0.16);
  if (grit) {
    grit.connect(gritFilter);
    gritFilter.connect(gritGain);
    gritGain.connect(sfxGain);
    startNode(grit, t);
    stopNode(grit, t + 0.13);
  }
  scheduleDone(done, 220);
}

function playBackupBeep(audioCtx, done) {
  const t = audioCtx.currentTime;
  beepAt(audioCtx, t, 0.09);
  beepAt(audioCtx, t + 0.16, 0.09);
  scheduleDone(done, 280);
}

function beepAt(audioCtx, t, dur) {
  const osc = audioCtx.createOscillator();
  osc.type = 'square';
  osc.frequency.value = 980;
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1100;
  filter.Q.value = 2.2;
  const gain = audioCtx.createGain();
  envelope(gain.gain, t, 0.004, dur * 0.45, dur, 0.16);
  osc.connect(filter);
  filter.connect(gain);
  gain.connect(sfxGain);
  startNode(osc, t);
  stopNode(osc, t + dur + 0.02);
}

function playAlert(audioCtx, done) {
  const t = audioCtx.currentTime;
  toneAt(audioCtx, t, 880, 0.11, 0.16, 'triangle');
  toneAt(audioCtx, t + 0.12, 1174, 0.14, 0.15, 'triangle');
  scheduleDone(done, 300);
}

function playPayout(audioCtx, done) {
  const t = audioCtx.currentTime;
  toneAt(audioCtx, t, 523.25, 0.1, 0.14, 'sine');
  toneAt(audioCtx, t + 0.09, 659.25, 0.1, 0.14, 'sine');
  toneAt(audioCtx, t + 0.18, 783.99, 0.12, 0.15, 'sine');
  toneAt(audioCtx, t + 0.28, 1046.5, 0.18, 0.16, 'triangle');
  scheduleDone(done, 500);
}

function toneAt(audioCtx, t, freq, dur, peak, type) {
  const osc = audioCtx.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const gain = audioCtx.createGain();
  envelope(gain.gain, t, 0.006, dur * 0.4, dur, peak);
  osc.connect(gain);
  gain.connect(sfxGain);
  startNode(osc, t);
  stopNode(osc, t + dur + 0.03);
}

function envelope(param, t, attack, hold, release, peak) {
  if (!param) return;
  try {
    param.cancelScheduledValues(t);
    param.setValueAtTime(0.0001, t);
    param.linearRampToValueAtTime(peak, t + attack);
    param.setValueAtTime(peak, t + attack + hold);
    param.linearRampToValueAtTime(0.0001, t + attack + hold + release);
  } catch {
    setParam(param, peak);
  }
}

function applyMuteGain(immediate) {
  if (!masterGain || !ctx) return;
  rampParam(masterGain.gain, muted ? 0 : MASTER_LEVEL, immediate ? 0.001 : MUTE_RAMP_SEC);
}

function applyEngineGains(immediate) {
  if (!engineGain || !ctx) return;
  const timeConstant = immediate ? 0.001 : RAMP_SEC;
  const busTarget = engineWanted && !muted ? 1 : 0;
  rampParam(engineGain.gain, busTarget, timeConstant);
  ENGINE_TIERS.forEach((tier) => {
    const node = tierGains[tier];
    if (!node) return;
    const target = engineWanted && !muted && tier === activeTier ? TIER_GAIN[tier] : 0;
    rampParam(node.gain, target, timeConstant);
  });
}

function rampParam(param, target, timeConstant) {
  if (!param || !ctx) return;
  const now = ctx.currentTime || 0;
  const value = Number.isFinite(target) ? target : 0;
  try {
    if (typeof param.cancelScheduledValues === 'function') {
      param.cancelScheduledValues(now);
    }
    if (typeof param.setTargetAtTime === 'function' && timeConstant > 0.002) {
      param.setTargetAtTime(value, now, timeConstant);
      return;
    }
    if (typeof param.linearRampToValueAtTime === 'function') {
      const current = Number.isFinite(param.value) ? param.value : 0;
      param.setValueAtTime(current, now);
      param.linearRampToValueAtTime(value, now + Math.max(0.01, timeConstant));
      return;
    }
    param.value = value;
  } catch {
    try {
      param.value = value;
    } catch {
      // Ignore dead audio params.
    }
  }
}

function makeNoiseBuffer(audioCtx, seconds) {
  const rate = audioCtx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buffer = audioCtx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function makeLoopNoise(audioCtx) {
  if (!noiseBuffer || typeof audioCtx.createBufferSource !== 'function') return null;
  const src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;
  return src;
}

function makeBurstNoise(audioCtx, seconds) {
  if (typeof audioCtx.createBuffer !== 'function' || typeof audioCtx.createBufferSource !== 'function') {
    return null;
  }
  const src = audioCtx.createBufferSource();
  src.buffer = makeNoiseBuffer(audioCtx, seconds);
  src.loop = false;
  return src;
}

function startNode(node, when) {
  if (!node || typeof node.start !== 'function') return;
  try {
    if (typeof when === 'number') node.start(when);
    else node.start();
  } catch {
    // Already started or context closed.
  }
}

function stopNode(node, when) {
  if (!node || typeof node.stop !== 'function') return;
  try {
    if (typeof when === 'number') node.stop(when);
    else node.stop();
  } catch {
    // Already stopped.
  }
}

function setParam(param, value) {
  if (!param) return;
  try {
    param.value = value;
  } catch {
    // Ignore.
  }
}

function scheduleDone(done, ms) {
  const root = getRoot();
  const timer = typeof root.setTimeout === 'function' ? root.setTimeout : setTimeout;
  timer(done, ms);
}

function nowMsSafe() {
  const root = getRoot();
  if (root.performance && typeof root.performance.now === 'function') {
    return root.performance.now();
  }
  return Date.now();
}

let visibilityBound = false;

function bindVisibility() {
  if (visibilityBound) return;
  const root = getRoot();
  const doc = root.document;
  if (!doc || typeof doc.addEventListener !== 'function') return;
  visibilityBound = true;
  doc.addEventListener('visibilitychange', () => {
    try {
      if (!ctx) return;
      if (doc.visibilityState === 'hidden') {
        engineWanted = false;
        applyEngineGains(false);
        return;
      }
      engineWanted = lastEngineCue.running && !muted;
      applyEngineGains(false);
    } catch {
      // Ignore visibility audio errors.
    }
  });
}
