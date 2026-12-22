/**
 * Live Oak Creek jobsite viewport. Draws a hand-built North Texas dirtwork
 * scene on canvas: moving skid steer, dump trucks, and phase-driven pad work.
 */

const LOGICAL_W = 640;
const LOGICAL_H = 400;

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

const machine = {
  x: 92,
  y: 292,
  heading: 0,
  boom: 0.15,
  bucket: 0.2,
  parked: true,
};

const truck = {
  active: false,
  x: -90,
  y: 318,
  heading: 0,
  bedTilt: 0,
  load: 0,
  loadKind: 'empty',
  phaseKey: '',
  cycle: 0,
};

const tracks = [];
const dust = [];
const exhaust = [];

let latest = null;

/**
 * Mount the canvas into the jobsite host and start the animation loop.
 *
 * @param {HTMLElement} host
 * @returns {void}
 */
export function mountJobsiteCanvas(host) {
  if (!host) return;
  hostEl = host;
  host.innerHTML = '';
  canvas = document.createElement('canvas');
  canvas.className = 'jobsite-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Live Oak Creek job site');
  canvas.dataset.jobsiteCanvas = 'true';
  host.appendChild(canvas);
  ctx = canvas.getContext('2d');
  resizeCanvas();
  if (typeof ResizeObserver === 'function') {
    resizeObs = new ResizeObserver(() => resizeCanvas());
    resizeObs.observe(host);
  }
  window.addEventListener('resize', resizeCanvas);
  lastTs = 0;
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
    canvas.dataset.tier = machineTier(latest);
  }
}

function resizeCanvas() {
  if (!canvas || !hostEl || !ctx) return;
  const rect = hostEl.getBoundingClientRect();
  const cssW = Math.max(280, Math.floor(rect.width || hostEl.clientWidth || 320));
  const cssH = Math.max(180, Math.round(cssW * (LOGICAL_H / LOGICAL_W)));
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
}

function visualRate(state) {
  const speed = Number(state.speedMultiplier) || 1;
  if (speed >= 60) return 7.5;
  if (speed >= 10) return 3.4;
  return 1;
}

function machineTier(state) {
  const raw = state.machineTier
    || (state.equipment && state.equipment[0] && (state.equipment[0].noiseTier || state.equipment[0].tier))
    || 'standardDiesel';
  return raw === 'silentElectric' ? 'electric' : raw;
}

function phaseProgress(state) {
  const phases = [
    { machineHours: 4 },
    { machineHours: 16 },
    { machineHours: 14 },
    { machineHours: 10 },
  ];
  const index = Math.max(0, Math.min(3, Number(state.phaseIndex) || 0));
  if ((Number(state.phaseIndex) || 0) >= 4) return 1;
  const need = phases[index].machineHours;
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

function stepScene(state, dt) {
  const rate = visualRate(state);
  const working = isWorking(state);
  const phase = Math.max(0, Number(state.phaseIndex) || 0);
  const progress = phaseProgress(state);
  sceneTime += dt * (working ? rate : 0.35);

  const parkX = 108;
  const parkY = 300;
  if (!working) {
    machine.parked = true;
    machine.x += (parkX - machine.x) * Math.min(1, dt * 3.2);
    machine.y += (parkY - machine.y) * Math.min(1, dt * 3.2);
    machine.heading += (0.15 - machine.heading) * Math.min(1, dt * 3);
    machine.boom += (0.05 - machine.boom) * Math.min(1, dt * 4);
    machine.bucket += (0.1 - machine.bucket) * Math.min(1, dt * 4);
    parkTruck();
  } else {
    machine.parked = false;
    driveMachine(phase, progress, dt, rate);
    driveTruck(phase, progress, dt, rate);
  }

  fadeBits(tracks, dt, 0.08);
  fadeBits(dust, dt, 0.9);
  fadeBits(exhaust, dt, 0.7);

  if (canvas) {
    canvas.dataset.working = working ? 'true' : 'false';
    canvas.dataset.truck = truck.active && truck.x > 20 && truck.x < 560 ? 'on' : 'off';
    canvas.dataset.machineX = String(Math.round(machine.x));
    canvas.dataset.truckX = String(Math.round(truck.x));
  }
}

function driveMachine(phase, progress, dt, rate) {
  const t = sceneTime;
  let tx = 250;
  let ty = 230;
  if (phase <= 0) {
    tx = 150 + Math.sin(t * 0.55) * 70;
    ty = 268 + Math.cos(t * 0.4) * 18;
  } else if (phase === 1) {
    tx = 250 + Math.sin(t * 0.85) * 92;
    ty = 228 + Math.cos(t * 1.15) * 28;
  } else if (phase === 2) {
    tx = 268 + Math.sin(t * 0.95) * 88;
    ty = 232 + Math.cos(t * 1.05) * 26;
  } else {
    tx = 250 + Math.sin(t * 1.15) * 100;
    ty = 230 + Math.sin(t * 2.1) * 16;
  }

  if (truck.active && truck.x > 70 && truck.x < 210 && phase === 1) {
    tx = truck.x + 78;
    ty = truck.y - 18;
  }
  if (truck.active && truck.x > 180 && truck.x < 340 && phase === 2) {
    tx = 300 + Math.sin(t * 1.2) * 40;
    ty = 236;
  }

  const dx = tx - machine.x;
  const dy = ty - machine.y;
  const dist = Math.hypot(dx, dy);
  const speed = (phase >= 3 ? 78 : 64) * (0.75 + rate * 0.18);
  if (dist > 1.5) {
    const step = Math.min(dist, speed * dt);
    machine.x += (dx / dist) * step;
    machine.y += (dy / dist) * step;
    const targetHeading = Math.atan2(dy, dx);
    machine.heading = lerpAngle(machine.heading, targetHeading, Math.min(1, dt * 5.5));
  }

  const scoop = (Math.sin(t * 3.1) + 1) / 2;
  if (phase === 1) {
    machine.boom = 0.15 + scoop * 0.7;
    machine.bucket = 0.2 + scoop * 0.65;
  } else if (phase === 2) {
    machine.boom = 0.25 + scoop * 0.55;
    machine.bucket = 0.15 + (1 - scoop) * 0.5;
  } else if (phase >= 3) {
    machine.boom = 0.08 + scoop * 0.18;
    machine.bucket = 0.05;
  } else {
    machine.boom = 0.2;
    machine.bucket = 0.25;
  }

  if (Math.hypot(dx, dy) > 4) {
    tracks.push({ x: machine.x - 10, y: machine.y + 10, life: 1, heading: machine.heading });
    if (tracks.length > 48) tracks.shift();
    if (Math.random() < 0.28 * rate) {
      dust.push({
        x: machine.x - 8,
        y: machine.y + 8,
        vx: -12 - Math.random() * 10,
        vy: -8 - Math.random() * 10,
        life: 1,
        size: 4 + Math.random() * 5,
        tone: phase >= 2 ? 'caliche' : 'dirt',
      });
    }
  }

  const tier = machineTier(latest || {});
  if (tier !== 'electric' && Math.random() < 0.22 * rate) {
    exhaust.push({
      x: machine.x - 16,
      y: machine.y - 10,
      vx: -8,
      vy: -16 - Math.random() * 8,
      life: 1,
      size: tier === 'loudDiesel' ? 7 : 4.5,
      dark: tier === 'loudDiesel',
    });
  }
}

function driveTruck(phase, progress, dt, rate) {
  void progress;
  if (phase !== 1 && phase !== 2) {
    truck.active = false;
    truck.x = 760;
    truck.bedTilt = 0;
    truck.load = 0;
    truck.phaseKey = '';
    return;
  }
  const key = `${phase}`;
  if (truck.phaseKey !== key) {
    truck.phaseKey = key;
    truck.cycle = 0;
    truck.x = -100;
    truck.active = true;
    truck.bedTilt = 0;
    truck.load = phase === 2 ? 1 : 0;
    truck.loadKind = phase === 2 ? 'caliche' : 'empty';
  }
  truck.active = true;
  const cycleLen = 9.2;
  truck.cycle = (truck.cycle + dt * rate) % cycleLen;
  const c = truck.cycle;
  const loadX = phase === 1 ? 128 : 214;
  truck.y = 308;
  truck.heading = 0;

  if (c < 1.6) {
    truck.x = -100 + (c / 1.6) * (loadX + 100);
    truck.bedTilt = 0;
    if (phase === 1) {
      truck.load = 0;
      truck.loadKind = 'empty';
    } else {
      truck.load = 1;
      truck.loadKind = 'caliche';
    }
    puffTruckDust(rate);
  } else if (c < 6.8) {
    truck.x = loadX;
    if (phase === 1) {
      truck.load = Math.min(1, (c - 1.6) / 4.2);
      truck.loadKind = truck.load > 0.05 ? 'dirt' : 'empty';
      truck.bedTilt = 0;
    } else {
      const dumpT = Math.min(1, Math.max(0, (c - 2.0) / 1.8));
      truck.bedTilt = dumpT < 0.7 ? dumpT / 0.7 : Math.max(0, 1 - (dumpT - 0.7) / 0.3);
      truck.load = Math.max(0, 1 - dumpT);
      truck.loadKind = truck.load > 0.05 ? 'caliche' : 'empty';
      if (dumpT > 0.15 && dumpT < 0.85 && Math.random() < 0.45) {
        dust.push({
          x: truck.x + 36,
          y: truck.y - 8,
          vx: 10 + Math.random() * 12,
          vy: -6 - Math.random() * 10,
          life: 1,
          size: 6 + Math.random() * 6,
          tone: 'caliche',
        });
      }
    }
  } else if (c < 8.6) {
    const u = (c - 6.8) / 1.8;
    truck.x = loadX + u * 520;
    truck.bedTilt = 0;
    if (phase === 1) {
      truck.load = 1;
      truck.loadKind = 'dirt';
    } else {
      truck.load = 0;
      truck.loadKind = 'empty';
    }
    puffTruckDust(rate);
  } else {
    truck.x = 640;
    truck.load = 0;
    truck.bedTilt = 0;
  }
}

function puffTruckDust(rate) {
  if (Math.random() < 0.35 * rate) {
    dust.push({
      x: truck.x - 8,
      y: truck.y + 12,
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
  truck.x = 760;
  truck.bedTilt = 0;
}

function fadeBits(list, dt, rate) {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const bit = list[i];
    bit.life -= dt * rate;
    if (bit.vx) bit.x += bit.vx * dt;
    if (bit.vy) bit.y += bit.vy * dt;
    if (bit.life <= 0) list.splice(i, 1);
  }
}

function drawScene(state) {
  if (!ctx || !canvas) return;
  const cssW = Number(canvas.dataset.cssWidth) || LOGICAL_W;
  const cssH = Number(canvas.dataset.cssHeight) || LOGICAL_H;
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.save();
  ctx.scale(cssW / LOGICAL_W, cssH / LOGICAL_H);

  const phase = Math.max(0, Number(state.phaseIndex) || 0);
  const progress = phaseProgress(state);
  const light = lighting(state);
  drawSky(light);
  drawLot(light);
  drawPad(phase, progress, state);
  drawFence();
  drawStakes();
  drawSpoilAndPiles(phase, progress);
  if (state.safetyPrep) drawCones();
  drawTracks();
  if (phase === 0) drawTrailer(progress);
  drawTruck();
  drawMachine(state);
  drawDust();
  drawHaltCue(state);
  drawLightWash(light);
  ctx.restore();
}

function drawSky(light) {
  const g = ctx.createLinearGradient(0, 0, 0, 150);
  if (light === 'night') {
    g.addColorStop(0, '#1b2433');
    g.addColorStop(1, '#3a3328');
  } else if (light === 'dusk') {
    g.addColorStop(0, '#c46a3a');
    g.addColorStop(1, '#e2b07a');
  } else {
    g.addColorStop(0, '#d7e4c8');
    g.addColorStop(1, '#f0dfb8');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, LOGICAL_W, 150);
}

function drawLot(light) {
  ctx.fillStyle = light === 'night' ? '#3d4a2c' : '#6b8f3e';
  ctx.fillRect(0, 118, LOGICAL_W, 282);
  ctx.fillStyle = light === 'night' ? '#4a3a28' : '#8a6a42';
  ctx.beginPath();
  ctx.moveTo(0, 292);
  ctx.lineTo(168, 292);
  ctx.lineTo(198, 400);
  ctx.lineTo(0, 400);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(90, 61, 40, 0.18)';
  for (let i = 0; i < 18; i += 1) {
    ctx.fillRect(18 + (i * 37) % 600, 140 + (i * 19) % 140, 10, 3);
  }
}

function drawPad(phase, progress, state) {
  const dug = phase > 1 ? 1 : phase === 1 ? progress : 0;
  const base = phase > 2 ? 1 : phase === 2 ? progress : 0;
  const packed = phase > 3 ? 1 : phase === 3 ? progress : 0;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(214, 168);
  ctx.lineTo(438, 168);
  ctx.lineTo(492, 292);
  ctx.lineTo(168, 292);
  ctx.closePath();
  ctx.clip();

  if (phase <= 0) {
    ctx.fillStyle = '#5f8a38';
    ctx.fillRect(160, 160, 350, 150);
    ctx.fillStyle = '#4a732c';
    for (let i = 0; i < 16; i += 1) {
      ctx.fillRect(190 + (i * 17) % 260, 180 + (i * 13) % 90, 8, 10);
    }
    const arrive = Math.min(1, progress * 1.2);
    ctx.globalAlpha = arrive * 0.35;
    ctx.fillStyle = '#8a5a32';
    ctx.fillRect(160, 160, 350, 150);
    ctx.globalAlpha = 1;
  }

  if (dug > 0) {
    ctx.fillStyle = mix('#6b4a32', '#3a281c', dug);
    ctx.fillRect(160, 160, 350, 150);
    ctx.fillStyle = `rgba(47, 33, 24, ${0.25 + dug * 0.35})`;
    ctx.fillRect(188, 186, 280 * dug, 86);
  }

  if (base > 0) {
    ctx.fillStyle = `rgba(212, 188, 144, ${0.35 + base * 0.6})`;
    ctx.fillRect(176, 176, 310, 108);
    ctx.fillStyle = `rgba(232, 212, 176, ${base * 0.45})`;
    for (let i = 0; i < 20; i += 1) {
      ctx.beginPath();
      ctx.arc(200 + (i * 23) % 270, 190 + (i * 17) % 80, 3 + (i % 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (packed > 0) {
    ctx.fillStyle = `rgba(234, 217, 176, ${0.4 + packed * 0.55})`;
    ctx.fillRect(180, 178, 300, 104);
    ctx.strokeStyle = `rgba(184, 154, 108, ${0.35 + packed * 0.4})`;
    ctx.lineWidth = 2;
    for (let y = 190; y < 276; y += 14) {
      ctx.beginPath();
      ctx.moveTo(190, y);
      ctx.lineTo(470, y);
      ctx.stroke();
    }
  }
  ctx.restore();

  ctx.strokeStyle = '#efe6c8';
  ctx.setLineDash([7, 5]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(214, 168);
  ctx.lineTo(438, 168);
  ctx.lineTo(492, 292);
  ctx.lineTo(168, 292);
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);

  if (state.jobStatus === 'won' || phase >= 4) {
    ctx.fillStyle = 'rgba(243, 230, 204, 0.35)';
    ctx.fillRect(190, 186, 270, 88);
  }
}

function drawFence() {
  ctx.strokeStyle = '#4a463c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(36, 150);
  ctx.lineTo(36, 292);
  ctx.lineTo(150, 292);
  ctx.stroke();
  ctx.fillStyle = '#5e5a52';
  for (let y = 156; y < 292; y += 16) {
    ctx.fillRect(32, y, 8, 10);
  }
}

function drawStakes() {
  const stakes = [
    [214, 168],
    [438, 168],
    [492, 292],
    [168, 292],
    [326, 168],
    [330, 292],
  ];
  stakes.forEach(([x, y]) => {
    ctx.fillStyle = '#c4a06a';
    ctx.fillRect(x - 2, y - 16, 4, 18);
    ctx.fillStyle = '#f07818';
    ctx.fillRect(x - 1, y - 16, 10, 5);
  });
}

function drawSpoilAndPiles(phase, progress) {
  const spoil = phase > 1 ? 1 : phase === 1 ? progress : 0;
  if (spoil > 0.02) {
    ctx.fillStyle = '#3f2a1c';
    ctx.beginPath();
    ctx.ellipse(118, 248, 28 + spoil * 26, 12 + spoil * 14, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5a3b24';
    ctx.beginPath();
    ctx.ellipse(126, 240, 16 + spoil * 14, 8 + spoil * 8, -0.15, 0, Math.PI * 2);
    ctx.fill();
  }
  const dumped = phase === 2 && truck.active && truck.cycle > 2.6 && truck.cycle < 7.4
    ? Math.min(1, (truck.cycle - 2.6) / 1.8)
    : 0;
  const base = phase > 2 ? 1 : phase === 2 ? Math.max(progress, dumped * 0.7) : 0;
  if (base > 0.04) {
    ctx.fillStyle = '#d4bc90';
    ctx.beginPath();
    ctx.ellipse(248, 268, 18 + base * 16, 8 + base * 8, 0.1, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawCones() {
  [[176, 300], [250, 308], [330, 308], [410, 304], [486, 298]].forEach(([x, y]) => {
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
    ctx.save();
    ctx.translate(mark.x, mark.y);
    ctx.rotate(mark.heading);
    ctx.fillStyle = `rgba(62, 42, 28, ${0.18 * mark.life})`;
    ctx.fillRect(-8, -2, 16, 4);
    ctx.restore();
  });
}

function drawTrailer(progress) {
  const x = 70 + Math.min(1, progress) * 18;
  ctx.fillStyle = '#8a8478';
  ctx.fillRect(x, 268, 54, 22);
  ctx.fillStyle = '#5e5a52';
  ctx.fillRect(x + 8, 286, 10, 8);
  ctx.fillRect(x + 36, 286, 10, 8);
  ctx.fillStyle = '#c4a06a';
  ctx.fillRect(x + 4, 272, 46, 6);
}

function drawTruck() {
  if (!truck.active && truck.x > 700) return;
  if (truck.x < -80 || truck.x > 700) return;
  ctx.save();
  ctx.translate(truck.x, truck.y);
  ctx.fillStyle = 'rgba(40, 28, 18, 0.28)';
  ctx.beginPath();
  ctx.ellipse(18, 16, 42, 8, 0, 0, Math.PI * 2);
  ctx.fill();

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
    ctx.fillStyle = truck.loadKind === 'caliche' ? '#d8c49a' : '#3a281c';
    ctx.fillRect(5, -18 - truck.load * 10, 46, 8 + truck.load * 10);
  }
  ctx.restore();
  ctx.restore();
}

function drawMachine(state) {
  const tier = machineTier(state);
  ctx.save();
  ctx.translate(machine.x, machine.y);
  ctx.rotate(machine.heading);
  ctx.fillStyle = 'rgba(40, 28, 18, 0.32)';
  ctx.beginPath();
  ctx.ellipse(2, 14, 28, 8, 0, 0, Math.PI * 2);
  ctx.fill();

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
  ctx.fillStyle = body;
  ctx.fillRect(-22, -8, 42, 16);
  ctx.fillStyle = cab;
  ctx.fillRect(-8, -22, 22, 16);
  ctx.fillStyle = '#34506a';
  ctx.fillRect(-4, -19, 14, 9);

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
  ctx.restore();
  ctx.restore();
}

function drawDust() {
  dust.forEach((puff) => {
    ctx.fillStyle = puff.tone === 'caliche'
      ? `rgba(216, 196, 154, ${0.45 * puff.life})`
      : `rgba(122, 86, 50, ${0.4 * puff.life})`;
    ctx.beginPath();
    ctx.arc(puff.x, puff.y, puff.size * puff.life, 0, Math.PI * 2);
    ctx.fill();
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

function drawHaltCue(state) {
  const halt = inboxHalt(state);
  if (halt === 'neighbor') {
    ctx.fillStyle = '#4a6a8a';
    ctx.fillRect(48, 214, 12, 28);
    ctx.beginPath();
    ctx.arc(54, 208, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#e0b088';
    ctx.fill();
    ctx.fillStyle = '#5a3d28';
    ctx.font = '700 13px "Barlow Condensed", sans-serif';
    ctx.fillText('NEIGHBOR AT FENCE', 68, 214);
  } else if (halt === 'inspector') {
    ctx.fillStyle = '#3f3a34';
    ctx.fillRect(500, 214, 12, 28);
    ctx.fillStyle = '#e0b088';
    ctx.beginPath();
    ctx.arc(506, 208, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f6efe2';
    ctx.fillRect(514, 222, 12, 16);
    ctx.fillStyle = '#5a3d28';
    ctx.font = '700 13px "Barlow Condensed", sans-serif';
    ctx.fillText('INSPECTOR ON SITE', 392, 208);
  } else if (!isWorking(state) && state.jobSetupComplete) {
    ctx.fillStyle = 'rgba(42, 36, 28, 0.55)';
    ctx.fillRect(214, 18, 212, 22);
    ctx.fillStyle = '#f6efe2';
    ctx.font = '700 13px "Barlow Condensed", sans-serif';
    ctx.fillText(parkReason(state), 224, 34);
  }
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

function drawLightWash(light) {
  if (light === 'day') return;
  ctx.fillStyle = light === 'night' ? 'rgba(12, 16, 28, 0.38)' : 'rgba(120, 52, 18, 0.18)';
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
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

function lerpAngle(from, to, t) {
  let diff = to - from;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return from + diff * t;
}
