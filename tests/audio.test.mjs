import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_STORAGE_KEY,
  ENGINE_TIERS,
  SFX_NAMES,
  initAudio,
  isMuted,
  toggleMute,
  setMuted,
  syncEngineAudio,
  updateEngineLoop,
  playSfx,
  resolveSfxName,
  readEngineCue,
  normalizeEngineTier,
} from '../src/audio.js';

function workingState(overrides = {}) {
  return {
    jobSetupComplete: true,
    jobStatus: 'running',
    paused: false,
    inGameHour: 10,
    schedule: { startHour: 8, endHour: 17 },
    machineTier: 'standardDiesel',
    equipment: [{ id: 'eq-skid-steer', noiseTier: 'standardDiesel', assignedOperatorId: 'op-1' }],
    dayFlags: { shutDownToday: false, downtimeHoursRemaining: 0 },
    siteInbox: [],
    ...overrides,
  };
}

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.ramps = [];
  }

  setValueAtTime(value) {
    this.value = value;
    return this;
  }

  linearRampToValueAtTime(value) {
    this.value = value;
    this.ramps.push({ type: 'linear', value });
    return this;
  }

  exponentialRampToValueAtTime(value) {
    this.value = value;
    this.ramps.push({ type: 'exp', value });
    return this;
  }

  setTargetAtTime(value) {
    this.value = value;
    this.ramps.push({ type: 'target', value });
    return this;
  }

  cancelScheduledValues() {
    return this;
  }
}

class FakeNode {
  constructor() {
    this.connections = [];
  }

  connect(dest) {
    this.connections.push(dest);
    return dest;
  }
}

class FakeGain extends FakeNode {
  constructor() {
    super();
    this.gain = new FakeParam(1);
  }
}

class FakeOscillator extends FakeNode {
  constructor() {
    super();
    this.type = 'sine';
    this.frequency = new FakeParam(440);
    this.started = false;
    this.stopped = false;
  }

  start() {
    this.started = true;
  }

  stop() {
    this.stopped = true;
  }
}

class FakeFilter extends FakeNode {
  constructor() {
    super();
    this.type = 'lowpass';
    this.frequency = new FakeParam(350);
    this.Q = new FakeParam(1);
  }
}

class FakeBuffer {
  constructor(channels, length) {
    this.numberOfChannels = channels;
    this.length = length;
    this._data = Array.from({ length: channels }, () => new Float32Array(length));
  }

  getChannelData(channel) {
    return this._data[channel];
  }
}

class FakeBufferSource extends FakeNode {
  constructor() {
    super();
    this.buffer = null;
    this.loop = false;
    this.started = false;
    this.stopped = false;
  }

  start() {
    this.started = true;
  }

  stop() {
    this.stopped = true;
  }
}

class FakeCompressor extends FakeNode {
  constructor() {
    super();
    this.threshold = new FakeParam(-24);
    this.knee = new FakeParam(30);
    this.ratio = new FakeParam(12);
    this.attack = new FakeParam(0.003);
    this.release = new FakeParam(0.25);
  }
}

class FakeAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.sampleRate = 44100;
    this.destination = new FakeNode();
    this.created = {
      gains: [],
      oscillators: [],
      filters: [],
      sources: [],
    };
    FakeAudioContext.instances.push(this);
    FakeAudioContext.live = this;
  }

  resume() {
    this.state = 'running';
    return Promise.resolve();
  }

  createGain() {
    const node = new FakeGain();
    this.created.gains.push(node);
    return node;
  }

  createOscillator() {
    const node = new FakeOscillator();
    this.created.oscillators.push(node);
    return node;
  }

  createBiquadFilter() {
    const node = new FakeFilter();
    this.created.filters.push(node);
    return node;
  }

  createBuffer(channels, length) {
    return new FakeBuffer(channels, length);
  }

  createBufferSource() {
    const node = new FakeBufferSource();
    this.created.sources.push(node);
    return node;
  }

  createDynamicsCompressor() {
    return new FakeCompressor();
  }
}

FakeAudioContext.instances = [];
FakeAudioContext.live = null;

function installMemoryStorage(seed = {}) {
  const store = { ...seed };
  const storage = {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key, value) {
      store[key] = String(value);
    },
    removeItem(key) {
      delete store[key];
    },
  };
  globalThis.localStorage = storage;
  return store;
}

describe('procedural audio module', () => {
  const originalAudioContext = globalThis.AudioContext;
  const originalWebkit = globalThis.webkitAudioContext;
  const originalStorage = globalThis.localStorage;

  beforeEach(() => {
    FakeAudioContext.instances = [];
    delete globalThis.AudioContext;
    delete globalThis.webkitAudioContext;
    try {
      delete globalThis.localStorage;
    } catch {
      globalThis.localStorage = undefined;
    }
    setMuted(false);
  });

  afterEach(() => {
    if (originalAudioContext) globalThis.AudioContext = originalAudioContext;
    else delete globalThis.AudioContext;
    if (originalWebkit) globalThis.webkitAudioContext = originalWebkit;
    else delete globalThis.webkitAudioContext;
    if (originalStorage) globalThis.localStorage = originalStorage;
    else {
      try {
        delete globalThis.localStorage;
      } catch {
        globalThis.localStorage = undefined;
      }
    }
    setMuted(false);
  });

  it('imports and calls every export in Node without throwing', () => {
    assert.equal(typeof initAudio, 'function');
    assert.equal(typeof isMuted, 'function');
    assert.equal(typeof toggleMute, 'function');
    assert.equal(typeof syncEngineAudio, 'function');
    assert.equal(typeof playSfx, 'function');
    assert.doesNotThrow(() => initAudio());
    assert.doesNotThrow(() => isMuted());
    assert.doesNotThrow(() => toggleMute());
    assert.doesNotThrow(() => toggleMute());
    assert.doesNotThrow(() => setMuted(false));
    assert.doesNotThrow(() => syncEngineAudio());
    assert.doesNotThrow(() => syncEngineAudio(null));
    assert.doesNotThrow(() => syncEngineAudio(workingState()));
    assert.doesNotThrow(() => updateEngineLoop(workingState({ machineTier: 'loudDiesel' })));
    assert.doesNotThrow(() => playSfx());
    assert.doesNotThrow(() => playSfx('cardSnap'));
    assert.doesNotThrow(() => playSfx('not-a-real-cue'));
    assert.equal(initAudio(), false);
    assert.equal(playSfx('payout'), false);
  });

  it('keeps mute state in memory when localStorage is missing or throws', () => {
    setMuted(false);
    assert.equal(isMuted(), false);
    assert.equal(toggleMute(), true);
    assert.equal(isMuted(), true);
    assert.equal(setMuted(false), false);

    globalThis.localStorage = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
    };
    assert.doesNotThrow(() => toggleMute());
    assert.equal(isMuted(), true);
    assert.doesNotThrow(() => setMuted(false));
  });

  it('persists mute through localStorage when storage works', () => {
    const store = installMemoryStorage();
    setMuted(true);
    assert.equal(store[AUDIO_STORAGE_KEY], '1');
    setMuted(false);
    assert.equal(store[AUDIO_STORAGE_KEY], '0');
  });

  it('normalizes machine tiers and SFX aliases used by the rest of the game', () => {
    assert.deepEqual(ENGINE_TIERS, ['loudDiesel', 'standardDiesel', 'electric']);
    assert.deepEqual(SFX_NAMES, ['cardSnap', 'scoop', 'dump', 'backupBeep', 'alert', 'payout']);
    assert.equal(normalizeEngineTier('silentElectric'), 'electric');
    assert.equal(normalizeEngineTier('loudDiesel'), 'loudDiesel');
    assert.equal(normalizeEngineTier('unknown'), 'standardDiesel');
    assert.equal(resolveSfxName('stamp'), 'cardSnap');
    assert.equal(resolveSfxName('dirtScoop'), 'scoop');
    assert.equal(resolveSfxName('dumpThud'), 'dump');
    assert.equal(resolveSfxName('truckBeep'), 'backupBeep');
    assert.equal(resolveSfxName('neighbor'), 'alert');
    assert.equal(resolveSfxName('inspector'), 'alert');
    assert.equal(resolveSfxName('victory'), 'payout');
    assert.equal(resolveSfxName('nope'), null);
  });

  it('derives engine activity from game state the same way the jobsite parks the machine', () => {
    assert.deepEqual(readEngineCue(workingState()), { tier: 'standardDiesel', running: true });
    assert.equal(readEngineCue(workingState({ paused: true })).running, false);
    assert.equal(readEngineCue(workingState({ inGameHour: 7 })).running, false);
    assert.equal(readEngineCue(workingState({ inGameHour: 17 })).running, false);
    assert.equal(
      readEngineCue(workingState({
        dayFlags: { shutDownToday: false, downtimeHoursRemaining: 2 },
      })).running,
      false,
    );
    assert.equal(
      readEngineCue(workingState({
        equipment: [{ noiseTier: 'loudDiesel', assignedOperatorId: null }],
      })).running,
      false,
    );
    assert.equal(
      readEngineCue(workingState({
        siteInbox: [{ type: 'neighbor' }],
        machineTier: 'loudDiesel',
      })).running,
      false,
    );
    assert.equal(
      readEngineCue(workingState({
        machineTier: 'silentElectric',
        equipment: [{ noiseTier: 'silentElectric', assignedOperatorId: 'op-1' }],
      })).tier,
      'electric',
    );
    assert.deepEqual(
      readEngineCue({ tier: 'electric', running: true }),
      { tier: 'electric', running: true },
    );
    assert.equal(readEngineCue({ tier: 'loudDiesel', halted: true }).running, false);
    assert.equal(readEngineCue({ tier: 'loudDiesel', offHours: true }).running, false);
  });

  it('creates and resumes AudioContext only from initAudio, then plays throttled SFX', () => {
    globalThis.AudioContext = FakeAudioContext;
    assert.equal(FakeAudioContext.instances.length, 0);
    syncEngineAudio(workingState({ machineTier: 'loudDiesel' }));
    playSfx('scoop');
    assert.equal(FakeAudioContext.instances.length, 0);

    assert.equal(initAudio(), true);
    assert.equal(FakeAudioContext.instances.length, 1);
    const audioCtx = FakeAudioContext.instances[0];
    assert.equal(audioCtx.state, 'running');

    syncEngineAudio(workingState({
      machineTier: 'loudDiesel',
      equipment: [{ noiseTier: 'loudDiesel', assignedOperatorId: 'op-1' }],
    }));
    assert.ok(audioCtx.created.oscillators.length > 0);
    assert.ok(audioCtx.created.oscillators.every((osc) => osc.started));

    setMuted(false);
    assert.equal(playSfx('cardSnap'), true);
    assert.equal(playSfx('cardSnap'), false);
    assert.equal(playSfx('scoop'), true);
    assert.equal(playSfx('dump'), true);
    assert.equal(playSfx('backupBeep'), true);
    assert.equal(playSfx('alert'), true);
    assert.equal(playSfx('payout'), true);

    setMuted(true);
    assert.equal(playSfx('alert'), false);
    syncEngineAudio(workingState());
    setMuted(false);
  });

  it('ramps engine gain down for mute, off-hours, halt, and idle cues', () => {
    globalThis.webkitAudioContext = FakeAudioContext;
    assert.equal(initAudio(), true);
    const audioCtx = FakeAudioContext.live;
    assert.ok(audioCtx);
    const master = audioCtx.created.gains[0];
    const engine = audioCtx.created.gains[1];

    syncEngineAudio(workingState());
    assert.ok(engine.gain.value > 0);

    syncEngineAudio(workingState({ paused: true }));
    assert.equal(engine.gain.value, 0);

    syncEngineAudio(workingState({ inGameHour: 6 }));
    assert.equal(engine.gain.value, 0);

    syncEngineAudio({ tier: 'electric', running: true });
    assert.ok(engine.gain.value > 0);

    setMuted(true);
    assert.equal(master.gain.value, 0);
    assert.equal(engine.gain.value, 0);

    setMuted(false);
    assert.ok(master.gain.value > 0);
    syncEngineAudio(null);
    assert.equal(engine.gain.value, 0);
  });
});
