/**
 * Live Oak Creek jobsite viewport. Draws a grounded North Texas dirtwork
 * scene: upright 3/4 equipment, a work-cycle state machine, and pass-by-pass
 * earthwork tied to phase progress.
 */

import { playSfx, syncEngineAudio } from './audio.js';

const COLS = 8;
const ROWS = 5;
const CELL_COUNT = COLS * ROWS;
const TRUCK_CAPACITY = 4;

const PNG = ['.', 'p', 'n', 'g'].join('');

const SPRITE_FALLBACKS = {
  loudDiesel: `art/sprites/skid-loud${PNG}`,
  standardDiesel: `art/sprites/skid-standard${PNG}`,
  electric: `art/sprites/skid-electric${PNG}`,
  miniExcavator: `art/sprites/mini-excavator${PNG}`,
  compactDozer: `art/sprites/compact-dozer${PNG}`,
  truck: `art/sprites/dump-truck${PNG}`,
};

const ASSET_SPRITE_FALLBACKS = {
  miniExcavator: `assets/mini-excavator${PNG}`,
  compactDozer: `assets/compact-dozer${PNG}`,
};

const TEXTURE_FALLBACKS = {
  grass: `art/textures/ground-grass${PNG}`,
  cut: `art/textures/ground-topsoil${PNG}`,
  topsoil: `art/textures/ground-topsoil${PNG}`,
  caliche: `art/textures/ground-caliche${PNG}`,
  gravel: `art/textures/ground-caliche${PNG}`,
  packed: `art/textures/ground-compacted${PNG}`,
};

const SKID_DRAW_W = 138;
const SKID_DRAW_H = 88;
const MINI_DRAW_W = 152;
const MINI_DRAW_H = 100;
const DOZER_DRAW_W = 158;
const DOZER_DRAW_H = 106;
const TRUCK_DRAW_W = 162;
const TRUCK_DRAW_H = 78;
const TRUCK_SPRITE_W = 656;
const TRUCK_SPRITE_H = 309;
const TEXTURE_TILE = 112;

/** Dump-bed cavity in source PNG pixels. Cab faces right; bed sits behind it. */
const TRUCK_BED_CAVITY = [
  [78, 84],
  [314, 68],
  [318, 148],
  [88, 156],
];

/** @type {HTMLCanvasElement|null} */
let canvas = null;
/** @type {CanvasRenderingContext2D|null} */
let ctx = null;
/** @type {HTMLElement|null} */
let hostEl = null;
let rafId = 0;
let lastTs = 0;
let sceneTime = 0;
let resizeObs = null;
let artManifest = null;
let artRequested = false;

const images = {
  sprites: {},
  textures: {},
};
const missing = new Set();
const patterns = {};
let lastMachineBox = null;
let lastTruckBox = null;
let lastMachineBoxes = [];
let lastParkBadge = null;
let fleetScale = 1;
const extraMachines = [];

const machine = {
  x: 70,
  y: 300,
  facing: 1,
  boom: 0.12,
  bucket: 0.18,
  bucketFill: 0,
  parked: true,
  state: 'parked',
  stateT: 0,
  targetX: 70,
  targetY: 300,
  cutIndex: 0,
};

const truck = {
  active: false,
  x: -120,
  y: 318,
  facing: 1,
  bedTilt: 0,
  load: 0,
  loadKind: 'empty',
  mode: 'idle',
  trips: 0,
};

const cells = Array.from({ length: CELL_COUNT }, () => ({
  cut: 0,
  base: 0,
  pack: 0,
}));

const tracks = [];
const dust = [];
const chunks = [];
const exhaust = [];

let latest = null;
let lastPhase = -1;
let lastTruckPhase = -1;
let lastMachineSfxState = '';
let lastTruckSfxMode = '';
let mobilizeT = 0;
let calicheMound = 0;
let spreadCarry = 0;
let compactPass = 0;

/**
 * Mount the canvas into the jobsite host and start the animation loop.
 *
 * @param {HTMLElement} host
 * @returns {void}
 */
export function mountJobsiteCanvas(host) {
  if (!host) return;
  hostEl = host;
  if (!host.querySelector('canvas.jobsite-canvas')) {
    host.innerHTML = '';
    canvas = document.createElement('canvas');
    canvas.className = 'jobsite-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Live Oak Creek job site');
    canvas.dataset.jobsiteCanvas = 'true';
    host.appendChild(canvas);
  } else {
    canvas = host.querySelector('canvas.jobsite-canvas');
  }
  ctx = canvas.getContext('2d');
  resizeCanvas();
  if (typeof ResizeObserver === 'function') {
    if (resizeObs) resizeObs.disconnect();
    resizeObs = new ResizeObserver(() => resizeCanvas());
    resizeObs.observe(host);
  }
  window.addEventListener('resize', resizeCanvas);
  lastTs = 0;
  requestArt();
  if (!rafId) rafId = window.requestAnimationFrame(tick);
}

/**
 * Push the latest game state into the live scene.
 *
 * @param {object} state
 * @returns {void}
 */
export function syncJobsiteCanvas(state) {
  latest = state || latest;
  if (hostEl && hostEl.clientWidth > 0) resizeCanvas();
  if (canvas && latest) {
    canvas.dataset.phase = String(latest.phaseIndex || 0);
    canvas.dataset.tier = machineKind(latest);
    canvas.dataset.machine = machineKind(latest);
  }
}

function resizeCanvas() {
  if (!canvas || !hostEl || !ctx) return;
  const rect = hostEl.getBoundingClientRect();
  const cssW = Math.max(280, Math.floor(rect.width || hostEl.clientWidth || window.innerWidth || 320));
  const cssH = Math.max(180, Math.floor(rect.height || hostEl.clientHeight || window.innerHeight || 240));
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  canvas.dataset.cssWidth = String(cssW);
  canvas.dataset.cssHeight = String(cssH);
}

function tick(ts) {
  rafId = window.requestAnimationFrame(tick);
  if (!canvas || !ctx || !hostEl) return;
  if (hostEl.offsetParent === null && hostEl.closest('[hidden]')) {
    lastTs = ts;
    return;
  }
  const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
  lastTs = ts;
  const state = latest || (window.__ei && window.__ei.getState && window.__ei.getState());
  if (!state) return;
  stepScene(state, dt);
  drawScene(state);
  syncEngineAudio(state);
}

function visualRate(state) {
  const speed = Number(state.speedMultiplier) || 1;
  if (speed >= 60) return 6.2;
  if (speed >= 10) return 2.8;
  return 1;
}

function machineTier(state) {
  const raw = state.machineTier
    || (state.equipment && state.equipment[0] && (state.equipment[0].noiseTier || state.equipment[0].tier))
    || 'standardDiesel';
  return raw === 'silentElectric' ? 'electric' : raw;
}

function machineKind(state) {
  const eq = state && state.equipment && state.equipment[0];
  const id = (eq && (eq.machineId || eq.type)) || '';
  if (id === 'miniExcavator' || (eq && eq.type === 'miniExcavator')) return 'miniExcavator';
  if (id === 'compactDozer' || (eq && eq.type === 'compactDozer')) return 'compactDozer';
  return machineTier(state);
}

function machineDrawSize(kind) {
  if (kind === 'miniExcavator') return { w: MINI_DRAW_W, h: MINI_DRAW_H };
  if (kind === 'compactDozer') return { w: DOZER_DRAW_W, h: DOZER_DRAW_H };
  return { w: SKID_DRAW_W, h: SKID_DRAW_H };
}

function scaledMachineSize(kind) {
  const size = machineDrawSize(kind);
  return { w: size.w * fleetScale, h: size.h * fleetScale };
}

function fleetEquipment(state) {
  const list = Array.isArray(state && state.equipment) ? state.equipment.filter(Boolean) : [];
  return list.length ? list : [{}];
}

function kindFromEquipment(eq, state) {
  const id = (eq && (eq.machineId || eq.type)) || '';
  if (id === 'miniExcavator' || (eq && eq.type === 'miniExcavator')) return 'miniExcavator';
  if (id === 'compactDozer' || (eq && eq.type === 'compactDozer')) return 'compactDozer';
  if (eq && (eq.noiseTier === 'electric' || eq.tier === 'electric' || eq.tier === 'silentElectric')) return 'electric';
  if (eq && (eq.noiseTier === 'loudDiesel' || eq.tier === 'loudDiesel')) return 'loudDiesel';
  if (eq && (eq.noiseTier || eq.tier)) return 'standardDiesel';
  return machineKind(state || latest || {});
}

function truckLaneBox(site) {
  return {
    x: 0,
    y: site.truckLaneY - TRUCK_DRAW_H * 0.82,
    w: site.w,
    h: TRUCK_DRAW_H + 18,
  };
}

function computeFleetScale(count, site) {
  if (count <= 1) return 1;
  const pad = site.pad;
  const truckTop = truckLaneBox(site).y - 8;
  const usableH = Math.max(48, Math.min(pad.y + pad.h, truckTop) - pad.y - 8);
  const usableW = Math.max(80, pad.w - 10);
  const laneH = usableH / count;
  const byHeight = (laneH - 5) / DOZER_DRAW_H;
  const byWidth = (usableW * 0.62) / DOZER_DRAW_W;
  return Math.max(0.26, Math.min(1, byHeight, byWidth));
}

function laneBand(site, count) {
  const pad = site.pad;
  const size = scaledMachineSize('compactDozer');
  const truckTop = truckLaneBox(site).y - 6;
  const top = pad.y + 4;
  const bottom = Math.min(pad.y + pad.h - 4, truckTop);
  const usable = Math.max(size.h + 4, bottom - top);
  const laneH = usable / Math.max(1, count);
  return { top, bottom: top + usable, laneH, size };
}

function laneGroundY(index, count, site) {
  const band = laneBand(site, count);
  const size = band.size;
  const sliceTop = band.top + band.laneH * index;
  const sliceBottom = sliceTop + band.laneH;
  const y = sliceBottom - size.h * 0.24 - 2;
  const minY = sliceTop + size.h * 0.78 + 1;
  return Math.max(minY, Math.min(sliceBottom - 2, y));
}

function padInnerX(site, kind) {
  const size = scaledMachineSize(kind || 'compactDozer');
  const left = site.pad.x + size.w * 0.44 + 3;
  const right = site.pad.x + site.pad.w - size.w * 0.58 - 3;
  return { left, right: Math.max(left + 8, right) };
}

function staggeredLaneX(index, count, site, kind, phase) {
  const span = padInnerX(site, kind);
  const width = span.right - span.left;
  const start = (index + 0.5) / Math.max(1, count);
  const travel = (Math.sin((phase + index * 0.37) * Math.PI * 2) + 1) * 0.5;
  const mix = start * 0.42 + travel * 0.58;
  return span.left + width * mix;
}

function boxInsidePad(box, site) {
  if (!box) return false;
  const pad = site.pad;
  return box.x >= pad.x - 1
    && box.y >= pad.y - 1
    && box.x + box.w <= pad.x + pad.w + 1
    && box.y + box.h <= pad.y + pad.h + 1;
}

function hudClearanceY(site) {
  const hud = typeof document !== 'undefined' ? document.querySelector('.play-hud') : null;
  if (hud && canvas) {
    const hudRect = hud.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    if (hudRect.height > 0 && canvasRect.height > 0) {
      return Math.max(64, hudRect.bottom - canvasRect.top + 10);
    }
  }
  return site.portrait ? Math.max(118, site.h * 0.18) : Math.max(96, site.h * 0.16);
}

function phaseHours() {
  return [4, 16, 14, 10];
}

function phaseProgress(state) {
  const hours = phaseHours();
  const index = Math.max(0, Math.min(3, Number(state.phaseIndex) || 0));
  if ((Number(state.phaseIndex) || 0) >= 4 || state.jobStatus === 'won') return 1;
  const need = hours[index];
  const banked = Number.isFinite(state.phaseHoursBanked) ? state.phaseHoursBanked : 0;
  return need > 0 ? Math.max(0, Math.min(1, banked / need)) : 0;
}

function inboxHalt(state) {
  const items = Array.isArray(state.siteInbox) ? state.siteInbox : [];
  if (items.some((item) => item.type === 'neighbor')) return 'neighbor';
  if (items.some((item) => item.type === 'stopWork' || item.type === 'inspector')) return 'inspector';
  if (state.pendingStopWork) return 'inspector';
  return '';
}

function isWorking(state) {
  if (!state || state.jobSetupComplete !== true) return false;
  if (state.jobStatus && state.jobStatus !== 'running') return false;
  if (state.paused) return false;
  if (state.dayFlags && state.dayFlags.shutDownToday) return false;
  if (state.dayFlags && state.dayFlags.downtimeHoursRemaining > 0) return false;
  if (inboxHalt(state)) return false;
  const hour = Number(state.inGameHour) || 0;
  const start = state.schedule ? state.schedule.startHour : 8;
  const end = state.schedule ? state.schedule.endHour : 17;
  if (hour < start || hour >= end) return false;
  const machineState = state.equipment && state.equipment[0];
  if (!machineState || !machineState.assignedOperatorId) return false;
  return true;
}

function lighting(state) {
  const hour = Number(state && state.inGameHour) || 8;
  if (hour < 6.5 || hour >= 20) return 'night';
  if (hour < 8 || hour >= 18) return 'dusk';
  return 'day';
}

function layout() {
  const w = Number(canvas && canvas.dataset.cssWidth) || 640;
  const h = Number(canvas && canvas.dataset.cssHeight) || 400;
  const portrait = h > w * 1.12;
  const skyH = portrait ? h * 0.24 : h * 0.30;
  const pad = portrait
    ? { x: w * 0.10, y: h * 0.36, w: w * 0.80, h: h * 0.30 }
    : { x: w * 0.27, y: h * 0.34, w: w * 0.54, h: h * 0.34 };
  const groundY = pad.y + pad.h + (portrait ? h * 0.04 : h * 0.05);
  return {
    w,
    h,
    portrait,
    skyH,
    lotTop: skyH - 6,
    pad,
    groundY,
    park: { x: portrait ? w * 0.78 : w * 0.84, y: pad.y + pad.h * 0.42 },
    entry: { x: portrait ? w * 0.18 : w * 0.12, y: h * 0.90 },
    truckLaneY: portrait ? h * 0.86 : h * 0.82,
    truckWait: { x: portrait ? pad.x + pad.w * 0.22 : pad.x + 24, y: portrait ? h * 0.86 : h * 0.82 },
    truckDump: { x: portrait ? pad.x + pad.w * 0.30 : pad.x + pad.w * 0.28, y: portrait ? h * 0.86 : h * 0.82 },
    skidHold: { x: pad.x + pad.w * 0.78, y: pad.y + pad.h * 0.38 },
    spoil: { x: pad.x - (portrait ? w * 0.01 : 18), y: pad.y + pad.h * 0.46 },
    fenceX: portrait ? w * 0.06 : w * 0.08,
  };
}

function cellRect(index, pad) {
  const col = index % COLS;
  const row = Math.floor(index / COLS);
  const cw = pad.w / COLS;
  const ch = pad.h / ROWS;
  return {
    x: pad.x + col * cw,
    y: pad.y + row * ch,
    w: cw,
    h: ch,
    cx: pad.x + col * cw + cw * 0.5,
    cy: pad.y + row * ch + ch * 0.62,
  };
}

function nextUncutIndex() {
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (cells[i].cut < 0.98) return i;
  }
  return CELL_COUNT - 1;
}

function nextUnspreadIndex() {
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (cells[i].base < 0.98) return i;
  }
  return CELL_COUNT - 1;
}

function nextUnpackedIndex() {
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (cells[i].pack < 0.98) return i;
  }
  return CELL_COUNT - 1;
}

function cutCount() {
  return cells.reduce((sum, cell) => sum + (cell.cut >= 0.98 ? 1 : 0), 0);
}

function baseCount() {
  return cells.reduce((sum, cell) => sum + (cell.base >= 0.98 ? 1 : 0), 0);
}

function packCount() {
  return cells.reduce((sum, cell) => sum + (cell.pack >= 0.98 ? 1 : 0), 0);
}

function catchUpEarthwork(phase, progress) {
  if (phase <= 0) {
    const stake = progress;
    void stake;
    return;
  }
  if (phase === 1) {
    const target = Math.floor(progress * CELL_COUNT);
    for (let i = 0; i < target; i += 1) cells[i].cut = 1;
  } else if (phase >= 2) {
    for (let i = 0; i < CELL_COUNT; i += 1) cells[i].cut = 1;
  }
  if (phase === 2) {
    const target = Math.floor(progress * CELL_COUNT);
    for (let i = 0; i < target; i += 1) cells[i].base = 1;
  } else if (phase >= 3) {
    for (let i = 0; i < CELL_COUNT; i += 1) cells[i].base = 1;
  }
  if (phase === 3) {
    const target = Math.floor(progress * CELL_COUNT);
    for (let i = 0; i < target; i += 1) cells[i].pack = 1;
  } else if (phase >= 4) {
    for (let i = 0; i < CELL_COUNT; i += 1) cells[i].pack = 1;
  }
}

function resetEarthwork() {
  cells.forEach((cell) => {
    cell.cut = 0;
    cell.base = 0;
    cell.pack = 0;
  });
  calicheMound = 0;
  spreadCarry = 0;
  compactPass = 0;
  mobilizeT = 0;
  truck.load = 0;
  truck.trips = 0;
  truck.mode = 'idle';
  lastTruckPhase = -1;
}

function stepScene(state, dt) {
  const rate = visualRate(state);
  const working = isWorking(state);
  const phase = Math.max(0, Number(state.phaseIndex) || 0);
  const progress = phaseProgress(state);
  const site = layout();
  const fleet = fleetEquipment(state);
  const count = fleet.length;
  fleetScale = computeFleetScale(count, site);
  sceneTime += dt * (working ? rate : 0.28);

  if (phase !== lastPhase) {
    if (phase === 0 || lastPhase < 0) resetEarthwork();
    lastPhase = phase;
    machine.state = working ? (phase <= 0 ? 'mobilizing' : 'toCut') : 'parked';
    machine.stateT = 0;
  }

  catchUpEarthwork(phase, progress);

  if (!working) {
    parkMachine(site, dt);
    parkTruck();
  } else {
    machine.parked = false;
    stepWork(state, phase, progress, dt, rate, site);
    stepTruck(phase, progress, dt, rate, site);
    clampMachineToSite(site);
  }

  syncFleetLanes(state, site, working, dt);
  refreshMachineBoxes(state, site);

  fadeBits(tracks, dt, 0.07);
  fadeBits(dust, dt, 0.95);
  fadeBits(chunks, dt, 1.15);
  fadeBits(exhaust, dt, 0.7);

  if (canvas) {
    canvas.dataset.working = working ? 'true' : 'false';
    canvas.dataset.truck = truck.active && truck.x > 8 && truck.x < site.w - 8 ? 'on' : 'off';
    canvas.dataset.machineX = String(Math.round(machine.x));
    canvas.dataset.truckX = String(Math.round(truck.x));
    canvas.dataset.truckMode = truck.mode;
    canvas.dataset.facing = String(machine.facing);
    canvas.dataset.upright = 'true';
    canvas.dataset.work = machine.state;
    canvas.dataset.cut = String(cutCount());
    canvas.dataset.base = String(baseCount());
    canvas.dataset.pack = String(packCount());
    canvas.dataset.truckLoad = truck.load.toFixed(2);
    canvas.dataset.bucketFill = machine.bucketFill.toFixed(2);
    canvas.dataset.texGrass = textureWidth('grass');
    canvas.dataset.texTopsoil = textureWidth('topsoil') || textureWidth('cut');
    canvas.dataset.texCaliche = textureWidth('caliche');
    canvas.dataset.texCompacted = textureWidth('packed');
    canvas.dataset.texturesUsed = texturesReady() ? 'true' : 'false';
    canvas.dataset.skidBox = lastMachineBox ? boxAttr(lastMachineBox) : '';
    canvas.dataset.sprite = machineKind(state);
    canvas.dataset.truckBox = lastTruckBox ? boxAttr(lastTruckBox) : '';
    canvas.dataset.overlap = lastMachineBoxes.some((box) => boxesOverlap(box, lastTruckBox)) ? 'true' : 'false';
    canvas.dataset.machineCount = String(count);
    canvas.dataset.machineBoxes = JSON.stringify(lastMachineBoxes.map((box) => ({
      x: Math.round(box.x),
      y: Math.round(box.y),
      w: Math.round(box.w),
      h: Math.round(box.h),
    })));
    canvas.dataset.machineOverlap = machineBoxesOverlap(lastMachineBoxes) ? 'true' : 'false';
    canvas.dataset.truckLane = boxAttr(truckLaneBox(site));
    canvas.dataset.truckLaneOverlap = lastMachineBoxes.some((box) => boxesOverlap(box, truckLaneBox(site))) ? 'true' : 'false';
    canvas.dataset.padBox = boxAttr({ x: site.pad.x, y: site.pad.y, w: site.pad.w, h: site.pad.h });
    canvas.dataset.machinesInPad = lastMachineBoxes.every((box) => boxInsidePad(box, site)) ? 'true' : 'false';
    canvas.dataset.hudBottom = String(Math.round(hudClearanceY(site)));
    canvas.dataset.parkBadge = lastParkBadge ? JSON.stringify(lastParkBadge) : '';
  }
  cueWorkSfx();
}

function syncFleetLanes(state, site, working, dt) {
  const fleet = fleetEquipment(state);
  const count = fleet.length;
  while (extraMachines.length < Math.max(0, count - 1)) {
    const index = extraMachines.length + 1;
    const kind = kindFromEquipment(fleet[index], state);
    extraMachines.push({
      x: staggeredLaneX(index, count, site, kind, index * 0.21),
      y: laneGroundY(index, count, site),
      facing: 1,
      phase: index * 0.21,
    });
  }
  extraMachines.length = Math.max(0, count - 1);

  if (count <= 1) return;

  const primaryKind = kindFromEquipment(fleet[0], state);
  const primarySpan = padInnerX(site, primaryKind);
  machine.y = laneGroundY(0, count, site);
  if (!working) {
    machine.x += (staggeredLaneX(0, count, site, primaryKind, 0.12) - machine.x) * Math.min(1, dt * 3.2);
  } else {
    machine.x += (staggeredLaneX(0, count, site, primaryKind, sceneTime * 0.18) - machine.x) * Math.min(1, dt * 2.4);
  }
  machine.x = Math.max(primarySpan.left, Math.min(primarySpan.right, machine.x));
  machine.facing = machine.facing < 0 ? -1 : 1;

  extraMachines.forEach((actor, extraIndex) => {
    const index = extraIndex + 1;
    const kind = kindFromEquipment(fleet[index], state);
    const span = padInnerX(site, kind);
    actor.phase += dt * (working ? 0.22 + index * 0.03 : 0.04);
    const targetX = staggeredLaneX(index, count, site, kind, actor.phase);
    const targetY = laneGroundY(index, count, site);
    actor.x += (targetX - actor.x) * Math.min(1, dt * (working ? 2.6 : 3.2));
    actor.y += (targetY - actor.y) * Math.min(1, dt * 4);
    actor.x = Math.max(span.left, Math.min(span.right, actor.x));
    actor.facing = targetX >= actor.x ? 1 : -1;
    if (Math.abs(targetX - actor.x) < 1.4) actor.facing = index % 2 === 0 ? 1 : -1;
  });
}

function refreshMachineBoxes(state, site) {
  const fleet = fleetEquipment(state);
  lastMachineBoxes = fleet.map((eq, index) => {
    const actor = index === 0 ? machine : extraMachines[index - 1] || machine;
    return machineBoxFor(actor, kindFromEquipment(eq, state));
  });
  lastMachineBox = lastMachineBoxes[0] || machineBox();
  lastTruckBox = truckBox();
  void site;
}

function machineBoxesOverlap(boxes) {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      if (boxesOverlap(boxes[i], boxes[j])) return true;
    }
  }
  return false;
}

function cueWorkSfx() {
  if (machine.state !== lastMachineSfxState) {
    if (machine.state === 'digging') playSfx('scoop');
    if (machine.state === 'dumping') playSfx('dump');
    if (machine.state === 'backingOut') playSfx('backupBeep');
    lastMachineSfxState = machine.state;
  }
  if (truck.mode !== lastTruckSfxMode) {
    if (truck.mode === 'dumping') playSfx('dump');
    if (truck.mode === 'arriving' || truck.mode === 'leaving') playSfx('backupBeep');
    lastTruckSfxMode = truck.mode;
  }
}

function parkMachine(site, dt) {
  machine.parked = true;
  machine.state = 'parked';
  machine.facing = 1;
  machine.x += (site.park.x - machine.x) * Math.min(1, dt * 3.2);
  machine.y += (site.park.y - machine.y) * Math.min(1, dt * 3.2);
  machine.boom += (0.06 - machine.boom) * Math.min(1, dt * 4);
  machine.bucket += (0.1 - machine.bucket) * Math.min(1, dt * 4);
  machine.bucketFill += (0 - machine.bucketFill) * Math.min(1, dt * 3);
}

function truckOnSite(site) {
  return Boolean(truck.active && truck.mode !== 'idle' && truck.x > -90 && truck.x < site.w + 50);
}

function shouldHoldForTruck(phase, site) {
  if (!truckOnSite(site)) return false;
  if (phase === 2) {
    return truck.mode === 'arriving' || truck.mode === 'dumping' || truck.mode === 'leaving';
  }
  return false;
}

function holdSkidClear(site, speed) {
  machine.state = 'holding';
  machine.parked = false;
  moveMachine(site.skidHold.x, site.skidHold.y, speed);
  machine.boom += (0.14 - machine.boom) * 0.18;
  machine.bucket += (0.12 - machine.bucket) * 0.18;
  machine.bucketFill += (0 - machine.bucketFill) * 0.2;
}

function stepWork(state, phase, progress, dt, rate, site) {
  void state;
  const speed = (phase >= 3 ? 92 : 78) * (0.82 + rate * 0.16);
  machine.stateT += dt * rate;
  machine._dt = dt;

  if (shouldHoldForTruck(phase, site)) {
    holdSkidClear(site, speed);
    emitTravelDust(phase, rate);
    emitExhaust(rate);
    return;
  }

  if (phase <= 0) {
    stepMobilize(progress, dt, rate, site, speed);
  } else if (phase === 1) {
    stepExcavate(progress, dt, rate, site, speed);
  } else if (phase === 2) {
    stepSpread(progress, dt, rate, site, speed);
  } else {
    stepCompact(progress, dt, rate, site, speed);
  }

  emitTravelDust(phase, rate);
  emitExhaust(rate);
}

function stepMobilize(progress, dt, rate, site, speed) {
  void dt;
  void rate;
  machine.state = 'mobilizing';
  mobilizeT = Math.min(1, Math.max(mobilizeT, progress));
  const destX = site.park.x + (site.pad.x + site.pad.w * 0.18 - site.park.x) * Math.min(1, 0.25 + progress);
  const destY = site.entry.y + (site.park.y - site.entry.y) * Math.min(1, progress * 1.4);
  moveMachine(destX, destY, speed);
  machine.boom = 0.18;
  machine.bucket = 0.22;
  machine.bucketFill = 0;
}

function stepExcavate(progress, dt, rate, site, speed) {
  void progress;
  const pad = site.pad;
  const index = nextUncutIndex();
  machine.cutIndex = index;
  const cell = cellRect(index, pad);
  const dumpAtTruck = truck.active && truck.mode === 'waiting' && truck.load < 0.98;
  const dumpX = dumpAtTruck ? Math.min(site.pad.x + site.pad.w * 0.42, truck.x + 18) : site.spoil.x + 10;
  const dumpY = dumpAtTruck ? site.pad.y + site.pad.h - 4 : site.spoil.y;

  if (machine.state === 'parked' || machine.state === 'mobilizing' || machine.state === 'spreading' || machine.state === 'compacting') {
    machine.state = 'toCut';
    machine.stateT = 0;
  }

  if (machine.state === 'toCut') {
    moveMachine(cell.cx - 18, cell.cy + 10, speed);
    machine.boom += (0.22 - machine.boom) * 0.12;
    machine.bucket += (0.2 - machine.bucket) * 0.12;
    if (near(machine.x, machine.y, cell.cx - 18, cell.cy + 10, 10)) {
      machine.state = 'digging';
      machine.stateT = 0;
    }
  } else if (machine.state === 'digging') {
    machine.facing = 1;
    const t = Math.min(1, machine.stateT / 0.85);
    machine.boom = 0.18 + t * 0.72;
    machine.bucket = 0.15 + t * 0.7;
    machine.bucketFill = t;
    machine.x += (cell.cx - 8 - machine.x) * Math.min(1, dt * 3);
    machine.y += (cell.cy + 8 - machine.y) * Math.min(1, dt * 3);
    if (t > 0.35 && Math.random() < 0.55 * rate) spitDirt(cell.cx, cell.cy, 'dirt');
    if (t >= 1) {
      cells[index].cut = 1;
      machine.state = 'backingOut';
      machine.stateT = 0;
    }
  } else if (machine.state === 'backingOut') {
    machine.facing = 1;
    const backX = cell.cx - 46;
    const backY = cell.cy + 22;
    moveMachine(backX, backY, speed * 0.72, true);
    machine.boom += (0.55 - machine.boom) * 0.15;
    machine.bucketFill = 1;
    if (near(machine.x, machine.y, backX, backY, 12) || machine.stateT > 0.7) {
      machine.state = 'toDump';
      machine.stateT = 0;
    }
  } else if (machine.state === 'toDump') {
    moveMachine(dumpX, dumpY, speed);
    machine.boom = 0.62;
    machine.bucketFill = 1;
    if (near(machine.x, machine.y, dumpX, dumpY, 14)) {
      machine.state = 'dumping';
      machine.stateT = 0;
    }
  } else if (machine.state === 'dumping') {
    const t = Math.min(1, machine.stateT / 0.7);
    machine.boom = 0.62 + t * 0.28;
    machine.bucket = 0.85 - t * 0.7;
    machine.bucketFill = 1 - t;
    if (t > 0.25 && Math.random() < 0.7 * rate) spitDirt(dumpX + 10, dumpY - 8, 'dirt');
    if (t >= 1) {
      if (dumpAtTruck) truck.load = Math.min(1, truck.load + 1 / TRUCK_CAPACITY);
      machine.bucketFill = 0;
      machine.state = cutCount() >= CELL_COUNT ? 'parked' : 'toCut';
      machine.stateT = 0;
    }
  } else {
    machine.state = 'toCut';
  }
}

function stepSpread(progress, dt, rate, site, speed) {
  void progress;
  const pad = site.pad;
  if (calicheMound < 0.08 && truck.mode !== 'dumping' && baseCount() < CELL_COUNT) {
    machine.state = 'holding';
    moveMachine(site.skidHold.x, site.skidHold.y, speed);
    machine.boom = 0.2;
    return;
  }

  const index = nextUnspreadIndex();
  const cell = cellRect(index, pad);
  const moundX = site.pad.x + site.pad.w * 0.28;
  const moundY = site.pad.y + site.pad.h - 10;

  if (machine.state !== 'toCut' && machine.state !== 'digging' && machine.state !== 'backingOut' && machine.state !== 'spreading') {
    machine.state = 'toCut';
    machine.stateT = 0;
  }

  if (machine.state === 'toCut') {
    moveMachine(moundX, moundY, speed);
    machine.boom = 0.28;
    if (near(machine.x, machine.y, moundX, moundY, 12)) {
      machine.state = 'digging';
      machine.stateT = 0;
    }
  } else if (machine.state === 'digging') {
    const t = Math.min(1, machine.stateT / 0.7);
    machine.boom = 0.2 + t * 0.55;
    machine.bucket = 0.2 + t * 0.55;
    machine.bucketFill = t;
    spreadCarry = t;
    if (t > 0.4 && Math.random() < 0.4 * rate) spitDirt(moundX, moundY, 'caliche');
    if (t >= 1) {
      calicheMound = Math.max(0, calicheMound - 0.22);
      machine.state = 'spreading';
      machine.stateT = 0;
    }
  } else if (machine.state === 'spreading') {
    moveMachine(cell.cx, cell.cy + 8, speed);
    machine.boom = 0.34;
    machine.bucketFill = Math.max(0, 1 - machine.stateT);
    if (near(machine.x, machine.y, cell.cx, cell.cy + 8, 12) || machine.stateT > 1.1) {
      cells[index].base = 1;
      machine.bucketFill = 0;
      spreadCarry = 0;
      machine.state = 'toCut';
      machine.stateT = 0;
    }
  }
  void dt;
}

function stepCompact(progress, dt, rate, site, speed) {
  void progress;
  void dt;
  void rate;
  const pad = site.pad;
  const index = nextUnpackedIndex();
  const cell = cellRect(index, pad);
  machine.state = 'compacting';
  const row = Math.floor(index / COLS);
  const leftToRight = row % 2 === 0;
  machine.facing = leftToRight ? 1 : -1;
  const targetX = leftToRight ? cell.x + cell.w * 0.7 : cell.x + cell.w * 0.3;
  moveMachine(targetX, cell.cy + 6, speed * 0.9, false, true);
  machine.boom = 0.08;
  machine.bucket = 0.04;
  machine.bucketFill = 0;
  if (near(machine.x, machine.y, targetX, cell.cy + 6, 11)) {
    cells[index].pack = Math.min(1, cells[index].pack + 0.55);
    if (cells[index].pack >= 0.98) compactPass += 1;
  }
}

function moveMachine(tx, ty, speed, keepFacing, lockFacing) {
  const dx = tx - machine.x;
  const dy = ty - machine.y;
  const dist = Math.hypot(dx, dy);
  if (!lockFacing && !keepFacing) {
    if (dx > 1.2) machine.facing = 1;
    else if (dx < -1.2) machine.facing = -1;
  }
  if (keepFacing) {
    machine.facing = 1;
  }
  if (dist > 1.2) {
    const dt = machine._dt || 0.016;
    const step = Math.min(dist, speed * dt);
    machine.x += (dx / dist) * step;
    machine.y += (dy / dist) * step;
    tracks.push({
      x: machine.x - machine.facing * 8,
      y: machine.y + 12,
      life: 1,
    });
    if (tracks.length > 56) tracks.shift();
  }
}

function near(x, y, tx, ty, r) {
  return Math.hypot(tx - x, ty - y) <= r;
}

function clampMachineToSite(site) {
  const count = fleetEquipment(latest || {}).length;
  if (count > 1) {
    const span = padInnerX(site, machineKind(latest || {}));
    machine.x = Math.max(span.left, Math.min(span.right, machine.x));
    machine.y = laneGroundY(0, count, site);
  } else {
    machine.x = Math.max(52, Math.min(site.w - 52, machine.x));
    machine.y = Math.max(site.lotTop + 48, Math.min(site.h - 36, machine.y));
  }
  machine.facing = machine.facing < 0 ? -1 : 1;
  truck.facing = 1;
  separateVehicles(site);
}

function machineBoxFor(actor, kind) {
  const size = scaledMachineSize(kind);
  return {
    x: actor.x - size.w * 0.42,
    y: actor.y - size.h * 0.78,
    w: size.w,
    h: size.h,
  };
}

function machineBox() {
  return machineBoxFor(machine, machineKind(latest || {}));
}

function truckBox() {
  if (!truck.active) return null;
  return {
    x: truck.x - TRUCK_DRAW_W * 0.34,
    y: truck.y - TRUCK_DRAW_H * 0.78,
    w: TRUCK_DRAW_W,
    h: TRUCK_DRAW_H,
  };
}

function boxesOverlap(a, b) {
  if (!a || !b) return false;
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function boxAttr(box) {
  return [box.x, box.y, box.w, box.h].map((n) => Math.round(n)).join(',');
}

function separateVehicles(site) {
  if (!truckOnSite(site)) return;
  const count = fleetEquipment(latest || {}).length;
  if (count > 1) {
    machine.y = laneGroundY(0, count, site);
    return;
  }
  const gap = 10;
  let guard = 0;
  while (boxesOverlap(machineBox(), truckBox()) && guard < 24) {
    guard += 1;
    machine.y -= 6;
    if (machine.y < site.pad.y + 18) {
      machine.x = site.skidHold.x;
      machine.y = site.skidHold.y;
      break;
    }
  }
  if (boxesOverlap(machineBox(), truckBox())) {
    machine.x = site.skidHold.x;
    machine.y = site.skidHold.y;
  }
  void gap;
}

function stepTruck(phase, progress, dt, rate, site) {
  void progress;
  if (phase !== 1 && phase !== 2) {
    truck.active = false;
    truck.x = site.w + 80;
    truck.bedTilt = 0;
    truck.mode = 'idle';
    return;
  }

  truck.active = true;
  if (phase !== lastTruckPhase) {
    lastTruckPhase = phase;
    truck.mode = 'idle';
    truck.bedTilt = 0;
    truck.load = 0;
    truck.x = -110;
  }
  truck.y = site.truckWait.y;
  const waitX = phase === 1 ? site.truckWait.x : site.truckDump.x;
  const enterSpeed = 150 * (0.8 + rate * 0.12);
  const leaveSpeed = 170 * (0.8 + rate * 0.12);

  if (truck.mode === 'idle' || truck.x > site.w + 40) {
    truck.mode = 'arriving';
    truck.x = -110;
    truck.facing = 1;
    truck.bedTilt = 0;
    truck.load = phase === 2 ? 1 : 0;
    truck.loadKind = phase === 2 ? 'caliche' : 'empty';
  }

  if (truck.mode === 'arriving') {
    truck.facing = 1;
    truck.x += enterSpeed * dt;
    puffTruckDust(rate);
    if (truck.x >= waitX) {
      truck.x = waitX;
      truck.mode = phase === 2 ? 'dumping' : 'waiting';
    }
  } else if (truck.mode === 'waiting') {
    truck.x = waitX;
    truck.facing = 1;
    truck.bedTilt = 0;
    truck.loadKind = truck.load > 0.04 ? 'dirt' : 'empty';
    if (truck.load >= 0.98) {
      truck.mode = 'leaving';
    }
  } else if (truck.mode === 'dumping') {
    truck.x = waitX;
    truck.facing = 1;
    const t = Math.min(1, (truck.bedTilt + dt * rate * 0.55));
    truck.bedTilt = t < 0.72 ? t : Math.max(0, truck.bedTilt - dt * rate * 0.7);
    if (truck.bedTilt > 0.2) {
      truck.load = Math.max(0, truck.load - dt * rate * 0.55);
      truck.loadKind = truck.load > 0.04 ? 'caliche' : 'empty';
      calicheMound = Math.min(1, calicheMound + dt * rate * 0.5);
      if (Math.random() < 0.5) spitDirt(truck.x + 40, truck.y - 6, 'caliche');
    }
    if (truck.load <= 0.02 && truck.bedTilt <= 0.04) {
      truck.mode = 'leaving';
      truck.bedTilt = 0;
    }
  } else if (truck.mode === 'leaving') {
    truck.facing = 1;
    truck.x += leaveSpeed * dt;
    truck.bedTilt = 0;
    puffTruckDust(rate);
    if (truck.x > site.w + 70) {
      truck.trips += 1;
      truck.mode = 'idle';
      truck.load = 0;
    }
  }
}

function puffTruckDust(rate) {
  if (Math.random() < 0.32 * rate) {
    dust.push({
      x: truck.x - 10,
      y: truck.y + 14,
      vx: -18 - Math.random() * 10,
      vy: -4 - Math.random() * 8,
      life: 1,
      size: 5 + Math.random() * 5,
      tone: 'dirt',
    });
  }
}

function parkTruck() {
  truck.active = false;
  truck.x = 4000;
  truck.bedTilt = 0;
  truck.mode = 'idle';
}

function emitTravelDust(phase, rate) {
  if (machine.parked) return;
  if (Math.random() < 0.22 * rate) {
    dust.push({
      x: machine.x - machine.facing * 10,
      y: machine.y + 10,
      vx: -machine.facing * (10 + Math.random() * 10),
      vy: -8 - Math.random() * 10,
      life: 1,
      size: 4 + Math.random() * 5,
      tone: phase >= 2 ? 'caliche' : 'dirt',
    });
  }
}

function emitExhaust(rate) {
  const kind = machineKind(latest || {});
  const tier = machineTier(latest || {});
  if (tier === 'electric' || kind === 'electric' || machine.parked) return;
  if (Math.random() < 0.2 * rate) {
    exhaust.push({
      x: machine.x - machine.facing * 18,
      y: machine.y - 12,
      vx: -machine.facing * 8,
      vy: -16 - Math.random() * 8,
      life: 1,
      size: tier === 'loudDiesel' ? 7 : 4.5,
      dark: tier === 'loudDiesel',
    });
  }
}

function spitDirt(x, y, tone) {
  chunks.push({
    x,
    y,
    vx: (Math.random() - 0.5) * 40,
    vy: -20 - Math.random() * 24,
    life: 1,
    size: 2.4 + Math.random() * 2.6,
    tone,
  });
  dust.push({
    x,
    y,
    vx: (Math.random() - 0.5) * 16,
    vy: -10 - Math.random() * 10,
    life: 1,
    size: 5 + Math.random() * 5,
    tone,
  });
}

function fadeBits(list, dt, rate) {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const bit = list[i];
    bit.life -= dt * rate;
    if (bit.vx) bit.x += bit.vx * dt;
    if (bit.vy) {
      bit.y += bit.vy * dt;
      if (list === chunks) bit.vy += 70 * dt;
    }
    if (bit.life <= 0) list.splice(i, 1);
  }
}

function drawScene(state) {
  if (!ctx || !canvas) return;
  const site = layout();
  ctx.clearRect(0, 0, site.w, site.h);
  const phase = Math.max(0, Number(state.phaseIndex) || 0);
  const progress = phaseProgress(state);
  const light = lighting(state);
  drawSky(site, light);
  drawLot(site, light);
  drawPad(site, phase, progress, state);
  drawFence(site);
  drawStakes(site, phase, progress);
  drawSpoilAndPiles(site, phase, progress);
  if (state.safetyPrep && (phase > 0 || progress > 0.2)) drawCones(site);
  drawTracks();
  if (phase === 0) drawTrailer(site, progress);
  drawTruck(site);
  drawSecondaryMachines(state, site);
  drawMachine(state, site);
  drawBits();
  drawLightWash(site, light);
  drawHaltCue(state, site);
  if (canvas) {
    canvas.dataset.parkBadge = lastParkBadge ? JSON.stringify(lastParkBadge) : '';
    canvas.dataset.hudBottom = String(Math.round(hudClearanceY(site)));
  }
}

function drawSky(site, light) {
  const g = ctx.createLinearGradient(0, 0, 0, site.skyH + 20);
  if (light === 'night') {
    g.addColorStop(0, '#1b2433');
    g.addColorStop(1, '#3a3328');
  } else if (light === 'dusk') {
    g.addColorStop(0, '#c46a3a');
    g.addColorStop(1, '#e2b07a');
  } else {
    g.addColorStop(0, '#8fb7d8');
    g.addColorStop(0.55, '#d7e4c8');
    g.addColorStop(1, '#f0dfb8');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, site.w, site.skyH + 24);

  ctx.fillStyle = light === 'night' ? '#243044' : '#d9c39a';
  ctx.beginPath();
  ctx.moveTo(0, site.skyH);
  ctx.lineTo(site.w * 0.18, site.skyH - 18);
  ctx.lineTo(site.w * 0.34, site.skyH - 8);
  ctx.lineTo(site.w * 0.52, site.skyH - 22);
  ctx.lineTo(site.w * 0.78, site.skyH - 10);
  ctx.lineTo(site.w, site.skyH - 16);
  ctx.lineTo(site.w, site.skyH + 20);
  ctx.lineTo(0, site.skyH + 20);
  ctx.closePath();
  ctx.fill();
}

function drawLot(site, light) {
  const grass = images.textures.grass;
  if (grass) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, site.lotTop, site.w, site.h - site.lotTop);
    ctx.clip();
    paintTexture(grass, 0, site.lotTop, site.w, site.h - site.lotTop, TEXTURE_TILE);
    ctx.restore();
  } else {
    ctx.fillStyle = light === 'night' ? '#3d4a2c' : '#6b8f3e';
    ctx.fillRect(0, site.lotTop, site.w, site.h - site.lotTop);
    ctx.fillStyle = light === 'night' ? '#334226' : '#5c8234';
    for (let i = 0; i < 28; i += 1) {
      ctx.fillRect(12 + (i * 47) % (site.w - 20), site.lotTop + 18 + (i * 23) % (site.h * 0.4), 9, 4);
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, site.groundY + 8);
  ctx.lineTo(site.w * 0.34, site.groundY + 8);
  ctx.lineTo(site.w * 0.42, site.h);
  ctx.lineTo(0, site.h);
  ctx.closePath();
  ctx.clip();
  const driveway = images.textures.caliche || images.textures.gravel;
  if (driveway) {
    paintTexture(driveway, 0, site.groundY, site.w * 0.46, site.h - site.groundY, TEXTURE_TILE);
  } else {
    ctx.fillStyle = light === 'night' ? '#4a3a28' : '#8a6a42';
    ctx.fillRect(0, site.groundY, site.w * 0.46, site.h - site.groundY);
  }
  ctx.restore();
}

function drawPad(site, phase, progress, state) {
  const pad = site.pad;
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad.x, pad.y, pad.w, pad.h);
  ctx.clip();

  for (let i = 0; i < CELL_COUNT; i += 1) {
    const rect = cellRect(i, pad);
    const cell = cells[i];
    if (cell.pack > 0.05) {
      fillCell(rect, images.textures.packed, mix('#d8c49a', '#c4ae82', cell.pack), '#cbb892');
      ctx.strokeStyle = `rgba(150, 122, 82, ${0.25 + cell.pack * 0.35})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(rect.x + 2, rect.y + rect.h * 0.35);
      ctx.lineTo(rect.x + rect.w - 2, rect.y + rect.h * 0.35);
      ctx.moveTo(rect.x + 2, rect.y + rect.h * 0.68);
      ctx.lineTo(rect.x + rect.w - 2, rect.y + rect.h * 0.68);
      ctx.stroke();
    } else if (cell.base > 0.05) {
      fillCell(rect, images.textures.caliche || images.textures.gravel, '#d4bc90', '#e8d4b0');
    } else if (cell.cut > 0.05) {
      fillCell(rect, images.textures.cut || images.textures.topsoil, '#3f2a1c', '#5a3b24');
    } else {
      fillCell(rect, images.textures.grass, phase <= 0 ? '#5f8a38' : '#547c32', '#4a732c');
    }
  }
  ctx.restore();

  const outlineAlpha = phase <= 0 ? Math.min(1, progress * 1.4) : 1;
  ctx.save();
  ctx.globalAlpha = outlineAlpha;
  ctx.strokeStyle = '#efe6c8';
  ctx.setLineDash([7, 5]);
  ctx.lineWidth = 2;
  ctx.strokeRect(pad.x, pad.y, pad.w, pad.h);
  ctx.setLineDash([]);
  ctx.restore();

  if (state.jobStatus === 'won' || phase >= 4) {
    ctx.fillStyle = 'rgba(243, 230, 204, 0.18)';
    ctx.fillRect(pad.x + 6, pad.y + 6, pad.w - 12, pad.h - 12);
  }
}

function fillCell(rect, texture, base, accent) {
  if (texture) {
    paintTexture(texture, rect.x, rect.y, rect.w + 0.5, rect.h + 0.5, 96);
  } else {
    ctx.fillStyle = base;
    ctx.fillRect(rect.x, rect.y, rect.w + 0.5, rect.h + 0.5);
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.28;
    ctx.fillRect(rect.x + 2, rect.y + 2, Math.max(2, rect.w * 0.28), 3);
    ctx.globalAlpha = 1;
  }
}

function texturePattern(img, tile) {
  if (!img || !ctx) return null;
  const key = `${img.src}|${tile}`;
  if (patterns[key]) return patterns[key];
  const scale = tile / Math.max(1, img.naturalWidth || img.width || 512);
  const pattern = ctx.createPattern(img, 'repeat');
  if (pattern && typeof pattern.setTransform === 'function' && typeof DOMMatrix === 'function') {
    pattern.setTransform(new DOMMatrix().scale(scale, scale));
    patterns[key] = pattern;
    return pattern;
  }
  const tileCanvas = document.createElement('canvas');
  tileCanvas.width = tile;
  tileCanvas.height = tile;
  const tileCtx = tileCanvas.getContext('2d');
  tileCtx.imageSmoothingEnabled = true;
  tileCtx.imageSmoothingQuality = 'high';
  tileCtx.drawImage(img, 0, 0, tile, tile);
  const tiled = ctx.createPattern(tileCanvas, 'repeat');
  patterns[key] = tiled;
  return tiled;
}

function paintTexture(img, x, y, w, h, tile) {
  const pattern = texturePattern(img, tile);
  if (pattern) {
    ctx.save();
    ctx.fillStyle = pattern;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    return;
  }
  const tw = tile;
  const th = tile;
  for (let yy = y; yy < y + h; yy += th) {
    for (let xx = x; xx < x + w; xx += tw) {
      ctx.drawImage(img, xx, yy, tw, th);
    }
  }
}

function textureWidth(id) {
  const img = images.textures[id];
  return img && img.naturalWidth > 0 ? String(img.naturalWidth) : '0';
}

function texturesReady() {
  return ['grass', 'topsoil', 'caliche', 'packed'].every((id) => {
    const img = images.textures[id] || (id === 'topsoil' ? images.textures.cut : null);
    return Boolean(img && img.complete && img.naturalWidth > 0);
  });
}

function drawFence(site) {
  ctx.strokeStyle = '#4a463c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(site.fenceX, site.lotTop + 18);
  ctx.lineTo(site.fenceX, site.groundY);
  ctx.lineTo(site.pad.x - 8, site.groundY);
  ctx.stroke();
  ctx.fillStyle = '#5e5a52';
  for (let y = site.lotTop + 24; y < site.groundY; y += 16) {
    ctx.fillRect(site.fenceX - 4, y, 8, 10);
  }
}

function drawStakes(site, phase, progress) {
  const show = phase > 0 || progress > 0.18;
  if (!show) return;
  const pad = site.pad;
  const stakes = [
    [pad.x, pad.y],
    [pad.x + pad.w, pad.y],
    [pad.x + pad.w, pad.y + pad.h],
    [pad.x, pad.y + pad.h],
    [pad.x + pad.w * 0.5, pad.y],
    [pad.x + pad.w * 0.5, pad.y + pad.h],
  ];
  stakes.forEach(([x, y]) => {
    ctx.fillStyle = '#c4a06a';
    ctx.fillRect(x - 2, y - 16, 4, 18);
    ctx.fillStyle = '#f07818';
    ctx.fillRect(x - 1, y - 16, 10, 5);
  });
}

function moundPath(x, y, rx, ry) {
  ctx.beginPath();
  ctx.moveTo(x - rx * 0.92, y + ry * 0.18);
  ctx.bezierCurveTo(x - rx * 1.05, y - ry * 0.35, x - rx * 0.42, y - ry * 1.12, x - rx * 0.08, y - ry * 0.92);
  ctx.bezierCurveTo(x + rx * 0.28, y - ry * 1.22, x + rx * 0.72, y - ry * 0.78, x + rx * 0.96, y - ry * 0.18);
  ctx.bezierCurveTo(x + rx * 1.08, y + ry * 0.28, x + rx * 0.62, y + ry * 0.92, x + rx * 0.08, y + ry * 0.78);
  ctx.bezierCurveTo(x - rx * 0.38, y + ry * 0.98, x - rx * 0.88, y + ry * 0.62, x - rx * 0.92, y + ry * 0.18);
  ctx.closePath();
}

function drawTexturedMound(x, y, rx, ry, texture, fallback) {
  ctx.save();
  ctx.fillStyle = 'rgba(28, 18, 10, 0.30)';
  ctx.beginPath();
  ctx.ellipse(x + rx * 0.12, y + ry * 0.42, rx * 1.08, ry * 0.48, 0.08, 0, Math.PI * 2);
  ctx.fill();
  moundPath(x, y, rx, ry);
  ctx.clip();
  if (texture) {
    paintTexture(texture, x - rx * 1.2, y - ry * 1.4, rx * 2.5, ry * 2.8, 88);
  } else {
    ctx.fillStyle = fallback;
    ctx.fillRect(x - rx * 1.2, y - ry * 1.4, rx * 2.5, ry * 2.8);
  }
  const light = ctx.createLinearGradient(x - rx, y - ry, x + rx, y + ry);
  light.addColorStop(0, 'rgba(255, 228, 176, 0.34)');
  light.addColorStop(0.42, 'rgba(255, 228, 176, 0.04)');
  light.addColorStop(1, 'rgba(24, 14, 8, 0.32)');
  ctx.fillStyle = light;
  ctx.fillRect(x - rx * 1.2, y - ry * 1.4, rx * 2.5, ry * 2.8);
  ctx.restore();
}

function drawSpoilAndPiles(site, phase, progress) {
  const spoil = phase > 1 ? 1 : phase === 1 ? Math.max(progress, cutCount() / CELL_COUNT) : 0;
  if (spoil > 0.02) {
    const topsoil = images.textures.topsoil || images.textures.cut;
    drawTexturedMound(
      site.spoil.x,
      site.spoil.y,
      24 + spoil * 30,
      14 + spoil * 16,
      topsoil,
      '#3f2a1c',
    );
    drawTexturedMound(
      site.spoil.x + 10,
      site.spoil.y - 10,
      14 + spoil * 16,
      9 + spoil * 9,
      topsoil,
      '#5a3b24',
    );
  }
  if (calicheMound > 0.04 || (phase === 2 && baseCount() < CELL_COUNT)) {
    const mound = Math.max(calicheMound, phase === 2 && baseCount() < CELL_COUNT ? 0.42 : 0.12);
    drawTexturedMound(
      site.pad.x + site.pad.w * 0.22,
      site.pad.y + site.pad.h + 8,
      20 + mound * 26,
      11 + mound * 13,
      images.textures.caliche || images.textures.gravel,
      '#d4bc90',
    );
  }
}

function drawCones(site) {
  const pad = site.pad;
  const spots = [
    [pad.x - 10, pad.y + pad.h + 16],
    [pad.x + pad.w * 0.25, pad.y + pad.h + 20],
    [pad.x + pad.w * 0.5, pad.y + pad.h + 20],
    [pad.x + pad.w * 0.75, pad.y + pad.h + 18],
    [pad.x + pad.w + 8, pad.y + pad.h + 14],
  ];
  spots.forEach(([x, y]) => {
    ctx.fillStyle = '#f07818';
    ctx.beginPath();
    ctx.moveTo(x, y - 20);
    ctx.lineTo(x + 9, y);
    ctx.lineTo(x - 9, y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f6efe2';
    ctx.fillRect(x - 6, y - 10, 12, 4);
  });
}

function drawTracks() {
  tracks.forEach((mark) => {
    ctx.fillStyle = `rgba(62, 42, 28, ${0.18 * mark.life})`;
    ctx.fillRect(mark.x - 8, mark.y - 2, 16, 4);
  });
}

function drawTrailer(site, progress) {
  const x = site.park.x - 36 + Math.min(1, progress) * 10;
  const y = site.park.y - 18;
  ctx.fillStyle = '#8a8478';
  ctx.fillRect(x, y, 54, 22);
  ctx.fillStyle = '#5e5a52';
  ctx.fillRect(x + 8, y + 18, 10, 8);
  ctx.fillRect(x + 36, y + 18, 10, 8);
  ctx.fillStyle = '#c4a06a';
  ctx.fillRect(x + 4, y + 4, 46, 6);
}

function drawTruck(site) {
  void site;
  lastTruckBox = null;
  if (!truck.active) return;
  if (truck.x < -100 || truck.x > (Number(canvas.dataset.cssWidth) || 640) + 90) return;
  lastTruckBox = truckBox();
  ctx.save();
  ctx.translate(truck.x, truck.y);
  ctx.scale(truck.facing < 0 ? -1 : 1, 1);
  ctx.fillStyle = 'rgba(40, 28, 18, 0.30)';
  ctx.beginPath();
  ctx.ellipse(22, 18, 62, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  const sprite = images.sprites.truck;
  if (sprite) {
    ctx.drawImage(sprite, truckDrawX(), truckDrawY(), TRUCK_DRAW_W, TRUCK_DRAW_H);
    drawTruckBedLoad();
  } else {
    drawTruckFallback();
  }
  ctx.restore();
}

function truckDrawX() {
  return -TRUCK_DRAW_W * 0.34;
}

function truckDrawY() {
  return -TRUCK_DRAW_H * 0.78;
}

function truckSpritePoint(sx, sy) {
  return {
    x: truckDrawX() + (sx / TRUCK_SPRITE_W) * TRUCK_DRAW_W,
    y: truckDrawY() + (sy / TRUCK_SPRITE_H) * TRUCK_DRAW_H,
  };
}

function truckBedCavityPath() {
  const points = TRUCK_BED_CAVITY.map(([sx, sy]) => truckSpritePoint(sx, sy));
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
  return points;
}

function drawTruckBedLoad() {
  if (truck.load <= 0.04) return;
  const caliche = truck.loadKind === 'caliche';
  const texture = caliche
    ? (images.textures.caliche || images.textures.gravel)
    : (images.textures.topsoil || images.textures.cut);
  const fallback = caliche ? '#d4bc90' : '#4a3424';
  const fill = Math.max(0.16, Math.min(1, truck.load));
  const slide = truck.bedTilt * 8;

  ctx.save();
  truckBedCavityPath();
  ctx.clip();

  const rearFloor = truckSpritePoint(92 - slide * 0.2, 150);
  const frontFloor = truckSpritePoint(308, 144);
  const rearRim = truckSpritePoint(92, 88);
  const frontRim = truckSpritePoint(308, 74);
  const bedLeft = Math.min(rearFloor.x, rearRim.x) - 1;
  const bedRight = Math.max(frontFloor.x, frontRim.x) + 1;
  const bedTop = Math.min(rearRim.y, frontRim.y);
  const bedBottom = Math.max(rearFloor.y, frontFloor.y);
  const bedW = bedRight - bedLeft;
  const bedH = bedBottom - bedTop;
  const moundX = (rearFloor.x + frontFloor.x) * 0.5 - slide * 0.4;
  const floorY = (rearFloor.y + frontFloor.y) * 0.5;
  const rimY = (rearRim.y + frontRim.y) * 0.5;
  const moundH = Math.max(4.6, (floorY - rimY) * (0.52 + fill * 0.44));
  const moundW = Math.max(13, (frontFloor.x - rearFloor.x) * (0.41 + fill * 0.1));

  ctx.save();
  moundPath(moundX, floorY + 1.2, moundW * 1.08, Math.max(3.4, moundH * 0.62));
  ctx.clip();
  if (texture) {
    paintTexture(texture, bedLeft, bedTop, bedW, bedH, 30);
  } else {
    ctx.fillStyle = fallback;
    ctx.fillRect(bedLeft, bedTop, bedW, bedH);
  }
  ctx.restore();

  moundPath(moundX, floorY - moundH * 0.24, moundW, moundH);
  ctx.save();
  ctx.clip();
  if (texture) {
    paintTexture(texture, bedLeft, bedTop, bedW, bedH, 26);
  } else {
    ctx.fillStyle = fallback;
    ctx.fillRect(bedLeft, bedTop, bedW, bedH);
  }
  if (!caliche) {
    ctx.fillStyle = 'rgba(118, 82, 50, 0.28)';
    ctx.fillRect(bedLeft, bedTop, bedW, bedH);
  }
  const shade = ctx.createLinearGradient(moundX - moundW, rimY, moundX + moundW, floorY);
  shade.addColorStop(0, caliche ? 'rgba(255, 244, 214, 0.32)' : 'rgba(176, 128, 82, 0.36)');
  shade.addColorStop(0.48, 'rgba(255, 228, 176, 0.06)');
  shade.addColorStop(1, 'rgba(24, 14, 8, 0.24)');
  ctx.fillStyle = shade;
  ctx.fillRect(bedLeft, bedTop, bedW, bedH);
  ctx.restore();
  ctx.restore();
}

function drawTruckFallback() {
  ctx.fillStyle = '#3f3a34';
  ctx.beginPath();
  ctx.arc(-10, 14, 10, 0, Math.PI * 2);
  ctx.arc(34, 14, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8a8478';
  ctx.beginPath();
  ctx.arc(-10, 14, 4, 0, Math.PI * 2);
  ctx.arc(34, 14, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#8a3b1c';
  ctx.fillRect(-28, -14, 34, 26);
  ctx.fillStyle = '#c45a0c';
  ctx.fillRect(-24, -24, 22, 12);
  ctx.fillStyle = '#34506a';
  ctx.fillRect(-20, -21, 14, 8);

  ctx.save();
  ctx.translate(8, 6);
  ctx.rotate(-truck.bedTilt * 0.62);
  ctx.fillStyle = '#6b4a2e';
  ctx.fillRect(0, -20, 56, 24);
  ctx.fillStyle = '#8a6840';
  ctx.fillRect(3, -17, 50, 5);
  if (truck.load > 0.04) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(4, -18, 48, 16);
    ctx.clip();
    ctx.fillStyle = truck.loadKind === 'caliche' ? '#d8c49a' : '#3a281c';
    ctx.beginPath();
    ctx.ellipse(28, -10 - truck.load * 3, 20, 5 + truck.load * 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function spriteForKind(kind) {
  return images.sprites[kind] || images.sprites[kind === 'miniExcavator' || kind === 'compactDozer' ? 'standardDiesel' : kind] || null;
}

function drawMachineSprite(kind, fillBucket) {
  const size = scaledMachineSize(kind);
  ctx.fillStyle = 'rgba(40, 28, 18, 0.34)';
  ctx.beginPath();
  ctx.ellipse(4, 16 * fleetScale, size.w * 0.32, 11 * fleetScale, 0, 0, Math.PI * 2);
  ctx.fill();

  const sprite = spriteForKind(kind);
  if (sprite) {
    ctx.drawImage(sprite, -size.w * 0.42, -size.h * 0.78, size.w, size.h);
    if (fillBucket && machine.bucketFill > 0.08) {
      ctx.fillStyle = machine.state === 'spreading' || latestPhase() === 2 ? '#d8c49a' : '#3a281c';
      ctx.fillRect(size.w * 0.22, -10 - machine.bucketFill * 5, 22 * fleetScale, 6 + machine.bucketFill * 8);
    }
  } else {
    ctx.save();
    ctx.scale(fleetScale, fleetScale);
    drawMachineFallback(kind === 'miniExcavator' || kind === 'compactDozer' ? 'standardDiesel' : kind);
    ctx.restore();
  }
}

function drawSecondaryMachines(state, site) {
  void site;
  const extras = fleetEquipment(state).slice(1);
  extras.forEach((eq, index) => {
    const actor = extraMachines[index];
    if (!actor) return;
    const kind = kindFromEquipment(eq, state);
    ctx.save();
    ctx.translate(actor.x, actor.y);
    ctx.scale(actor.facing < 0 ? -1 : 1, 1);
    drawMachineSprite(kind, false);
    ctx.restore();
  });
}

function drawMachine(state, site) {
  void site;
  lastMachineBox = machineBox();
  const kind = machineKind(state);
  ctx.save();
  ctx.translate(machine.x, machine.y);
  ctx.scale(machine.facing < 0 ? -1 : 1, 1);
  drawMachineSprite(kind, true);
  ctx.restore();
}

function latestPhase() {
  return Math.max(0, Number(latest && latest.phaseIndex) || 0);
}

function drawMachineFallback(tier) {
  const body = tier === 'electric' ? '#3d6d78' : tier === 'loudDiesel' ? '#b85a12' : '#f0a024';
  const cab = tier === 'electric' ? '#2b515a' : tier === 'loudDiesel' ? '#8a4310' : '#d98412';
  if (tier === 'loudDiesel') {
    ctx.fillStyle = 'rgba(70, 48, 28, 0.35)';
    ctx.fillRect(-20, -8, 10, 6);
  }
  if (tier === 'electric') {
    ctx.strokeStyle = 'rgba(120, 220, 210, 0.7)';
    ctx.lineWidth = 2;
    ctx.strokeRect(-24, -16, 46, 28);
  }

  ctx.fillStyle = '#3f3a34';
  ctx.fillRect(-22, 6, 16, 8);
  ctx.fillRect(6, 6, 16, 8);
  ctx.fillStyle = '#2a2622';
  ctx.fillRect(-20, 8, 12, 4);
  ctx.fillRect(8, 8, 12, 4);
  ctx.fillStyle = body;
  ctx.fillRect(-22, -8, 42, 16);
  ctx.fillStyle = cab;
  ctx.fillRect(-8, -22, 22, 16);
  ctx.fillStyle = '#34506a';
  ctx.fillRect(-4, -19, 14, 9);
  ctx.fillStyle = '#d9c39a';
  ctx.fillRect(-2, -17, 4, 5);

  ctx.save();
  ctx.translate(16, -6);
  ctx.rotate(-0.2 - machine.boom * 0.9);
  ctx.fillStyle = body;
  ctx.fillRect(0, -3, 26, 6);
  ctx.translate(26, 0);
  ctx.rotate(0.4 + machine.bucket * 0.8);
  ctx.fillStyle = '#8a6840';
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(14, -4);
  ctx.lineTo(12, 8);
  ctx.lineTo(-2, 6);
  ctx.closePath();
  ctx.fill();
  if (machine.bucketFill > 0.08) {
    ctx.fillStyle = latestPhase() === 2 ? '#d8c49a' : '#3a281c';
    ctx.fillRect(1, -2, 10, 3 + machine.bucketFill * 5);
  }
  ctx.restore();
}

function drawBits() {
  dust.forEach((puff) => {
    ctx.fillStyle = puff.tone === 'caliche'
      ? `rgba(216, 196, 154, ${0.45 * puff.life})`
      : `rgba(122, 86, 50, ${0.4 * puff.life})`;
    ctx.beginPath();
    ctx.arc(puff.x, puff.y, puff.size * puff.life, 0, Math.PI * 2);
    ctx.fill();
  });
  chunks.forEach((bit) => {
    ctx.fillStyle = bit.tone === 'caliche'
      ? `rgba(212, 188, 144, ${0.85 * bit.life})`
      : `rgba(58, 40, 28, ${0.9 * bit.life})`;
    ctx.fillRect(bit.x, bit.y, bit.size, bit.size * 0.8);
  });
  exhaust.forEach((puff) => {
    ctx.fillStyle = puff.dark
      ? `rgba(48, 42, 38, ${0.5 * puff.life})`
      : `rgba(90, 84, 76, ${0.35 * puff.life})`;
    ctx.beginPath();
    ctx.arc(puff.x, puff.y, puff.size * puff.life, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawHaltCue(state, site) {
  const halt = inboxHalt(state);
  if (halt === 'neighbor') {
    drawPerson(site.fenceX + 18, site.lotTop + 70, '#4a6a8a');
    drawBanner(site, 'NEIGHBOR AT FENCE');
  } else if (halt === 'inspector') {
    drawPerson(site.pad.x + site.pad.w + 18, site.lotTop + 78, '#3f3a34');
    ctx.fillStyle = '#f6efe2';
    ctx.fillRect(site.pad.x + site.pad.w + 28, site.lotTop + 86, 12, 16);
    drawBanner(site, 'INSPECTOR ON SITE');
  } else if (!isWorking(state) && state.jobSetupComplete) {
    drawBanner(site, parkReason(state));
  } else {
    lastParkBadge = null;
  }
}

function drawPerson(x, y, shirt) {
  ctx.fillStyle = shirt;
  ctx.fillRect(x, y, 12, 28);
  ctx.beginPath();
  ctx.arc(x + 6, y - 6, 7, 0, Math.PI * 2);
  ctx.fillStyle = '#e0b088';
  ctx.fill();
}

function drawBanner(site, text) {
  const label = String(text || '');
  ctx.font = '700 13px "Barlow Condensed", sans-serif';
  const textW = Math.ceil(ctx.measureText(label).width);
  const padX = 14;
  const badgeW = Math.min(site.w - 20, Math.max(168, textW + padX * 2));
  const badgeH = 28;
  const badgeX = Math.round((site.w - badgeW) * 0.5);
  const badgeY = Math.round(hudClearanceY(site));
  const radius = 12;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(badgeX + radius, badgeY);
  ctx.arcTo(badgeX + badgeW, badgeY, badgeX + badgeW, badgeY + badgeH, radius);
  ctx.arcTo(badgeX + badgeW, badgeY + badgeH, badgeX, badgeY + badgeH, radius);
  ctx.arcTo(badgeX, badgeY + badgeH, badgeX, badgeY, radius);
  ctx.arcTo(badgeX, badgeY, badgeX + badgeW, badgeY, radius);
  ctx.closePath();
  ctx.fillStyle = 'rgba(18, 24, 34, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(246, 234, 210, 0.55)';
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.fillStyle = '#fff7ea';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, site.w * 0.5, badgeY + badgeH * 0.52);
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  lastParkBadge = {
    x: badgeX,
    y: badgeY,
    w: badgeW,
    h: badgeH,
    text: label,
    fill: 'rgba(18, 24, 34, 0.88)',
    color: '#fff7ea',
    hudBottom: Math.round(hudClearanceY(site) - 10),
  };
}

function parkReason(state) {
  if (state.paused) return 'MACHINE PARKED';
  const hour = Number(state.inGameHour) || 0;
  const start = state.schedule ? state.schedule.startHour : 8;
  const end = state.schedule ? state.schedule.endHour : 17;
  if (hour < start || hour >= end) return 'OFF HOURS: MACHINE PARKED';
  const machineState = state.equipment && state.equipment[0];
  if (!machineState || !machineState.assignedOperatorId) return 'NO OPERATOR: MACHINE IDLE';
  return 'SITE HOLD';
}

function drawLightWash(site, light) {
  if (light === 'day') return;
  ctx.fillStyle = light === 'night' ? 'rgba(12, 16, 28, 0.38)' : 'rgba(120, 52, 18, 0.18)';
  ctx.fillRect(0, 0, site.w, site.h);
}

function mix(a, b, t) {
  const pa = hex(a);
  const pb = hex(b);
  const m = (i) => Math.round(pa[i] + (pb[i] - pa[i]) * t);
  return `rgb(${m(0)}, ${m(1)}, ${m(2)})`;
}

function hex(value) {
  const n = value.replace('#', '');
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)];
}

function requestArt() {
  if (artRequested) return;
  artRequested = true;
  fetch('art/manifest.json')
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest) => {
      artManifest = manifest;
      loadListedArt();
    })
    .catch(() => {
      artManifest = null;
      loadListedArt();
    });
}

function manifestPaths() {
  const paths = new Set();
  if (!artManifest) return paths;
  const bag = [];
  if (artManifest.assets && typeof artManifest.assets === 'object') {
    bag.push(...Object.values(artManifest.assets));
  }
  ['sprites', 'textures', 'portraits'].forEach((group) => {
    if (artManifest[group] && typeof artManifest[group] === 'object') {
      bag.push(...Object.values(artManifest[group]));
    }
  });
  bag.forEach((entry) => {
    if (!entry) return;
    if (typeof entry === 'string') paths.add(entry);
    else if (entry.path) paths.add(entry.path);
  });
  return paths;
}

function manifestPathFor(keys, fallback) {
  if (artManifest && artManifest.assets) {
    for (const key of keys) {
      const entry = artManifest.assets[key];
      if (entry && entry.path) return entry.path;
    }
  }
  return fallback || '';
}

function loadListedArt() {
  const spriteKeys = {
    loudDiesel: ['sprite.skidLoud', 'sprite.skid-loud', 'machine.skidLoud', 'sprites.skidLoud'],
    standardDiesel: ['sprite.skidStandard', 'sprite.skid-standard', 'machine.skidStandard', 'sprites.skidStandard'],
    electric: ['sprite.skidElectric', 'sprite.skid-electric', 'machine.skidElectric', 'sprites.skidElectric'],
    miniExcavator: ['sprite.miniExcavator', 'sprite.mini-excavator', 'machine.miniExcavator'],
    compactDozer: ['sprite.compactDozer', 'sprite.compact-dozer', 'machine.compactDozer'],
    truck: ['sprite.dumpTruck', 'sprite.dump-truck', 'machine.dumpTruck', 'sprites.dumpTruck'],
  };
  Object.keys(SPRITE_FALLBACKS).forEach((id) => {
    const path = manifestPathFor(spriteKeys[id], SPRITE_FALLBACKS[id]);
    if (path) loadImage(`sprite:${id}`, path, (img) => {
      images.sprites[id] = img;
    }, ASSET_SPRITE_FALLBACKS[id]);
  });

  const textureKeys = {
    grass: ['texture.groundGrass', 'texture.grass', 'textures.groundGrass', 'textures.grass'],
    cut: ['texture.groundTopsoil', 'texture.cutEarth', 'texture.cut', 'texture.topsoil', 'textures.cutEarth'],
    topsoil: ['texture.groundTopsoil', 'texture.topsoil', 'textures.groundTopsoil', 'textures.topsoil'],
    caliche: ['texture.groundCaliche', 'texture.caliche', 'textures.groundCaliche', 'textures.caliche'],
    gravel: ['texture.groundCaliche', 'texture.gravel', 'textures.gravel'],
    packed: ['texture.groundCompacted', 'texture.compacted', 'texture.compactedPad', 'textures.groundCompacted', 'textures.compacted'],
  };
  Object.keys(TEXTURE_FALLBACKS).forEach((id) => {
    const path = manifestPathFor(textureKeys[id], TEXTURE_FALLBACKS[id]);
    if (path) loadImage(`texture:${id}`, path, (img) => {
      images.textures[id] = img;
    });
  });
}

function loadImage(key, path, onReady, fallbackPath) {
  if (!path || missing.has(path) || images[key]) return;
  const img = new Image();
  img.onload = () => onReady(img);
  img.onerror = () => {
    missing.add(path);
    if (fallbackPath && fallbackPath !== path) {
      loadImage(key, fallbackPath, onReady);
    }
  };
  img.src = path;
}
