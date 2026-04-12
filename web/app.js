import { FLIGHT, UI, DISPLAY } from "./config.js";

const mapWrap = document.getElementById("map-wrap");
const mapImg = document.getElementById("map-img");
const mapPlaceholder = document.getElementById("map-placeholder");
const mapBanner = document.getElementById("map-banner");
const canvas = document.getElementById("overlay");
const ctx = canvas.getContext("2d");
const poiSelect = document.getElementById("poi-select");
const btnResetBus = document.getElementById("btn-reset-bus");
const btnPlaceTarget = document.getElementById("btn-place-target");
const btnFindDrop = document.getElementById("btn-find-drop");
const chkPoiMode = document.getElementById("chk-poi-mode");
const coordLog = document.getElementById("coord-log");
const noPathMsg = document.getElementById("no-path-msg");

/** @type {{ id: string, name: string, x: number, y: number }[]} */
let pois = [];
/** @type {{ x: number, y: number }} */
let busA = { x: 0.12, y: 0.2 };
/** @type {{ x: number, y: number }} */
let busB = { x: 0.88, y: 0.82 };
/** @type {'A' | 'B' | null} */
let dragHandle = null;
let mapReady = false;

/** Click map to set landing when place mode is on. */
let placeTargetMode = false;

/** @type {{ x: number, y: number } | null} */
let targetMark = null;

/**
 * @type {null | {
 *   bestT: number,
 *   jump: { x: number, y: number },
 *   deploy: { x: number, y: number },
 *   target: { x: number, y: number },
 *   skydivePts: { x: number, y: number }[],
 *   glidePts: { x: number, y: number }[],
 *   glideDistNorm: number,
 * }}
 */
let solveResult = null;

function defaultBus() {
  busA = { x: 0.12, y: 0.2 };
  busB = { x: 0.88, y: 0.82 };
}

function invalidateSolve() {
  solveResult = null;
  noPathMsg.hidden = true;
}

function updateFindButton() {
  btnFindDrop.disabled = !targetMark;
}

function setBanner(text) {
  mapBanner.textContent = text;
}

/**
 * @param {number} jx
 * @param {number} jy
 * @param {number} tx
 * @param {number} ty
 */
function resolveDeployIndex(trail, deployIndex) {
  if (deployIndex >= 0) return deployIndex;
  const thr = FLIGHT.pullAltitude;
  for (let i = 0; i < trail.length; i++) {
    if (trail[i].h <= thr) return i;
  }
  return Math.max(0, trail.length - 1);
}

function simulate(jx, jy, tx, ty) {
  const cfg = FLIGHT;
  let x = jx;
  let y = jy;
  let h = cfg.startAltitude;
  /** @type {{ x: number, y: number, h: number }[]} */
  const trail = [{ x, y, h }];
  let deployIndex = -1;

  for (let i = 0; i < cfg.maxTicks; i++) {
    const dx = tx - x;
    const dy = ty - y;
    const d = Math.hypot(dx, dy);

    if (h <= cfg.groundAltitude && d <= cfg.landRadius) {
      return {
        ok: true,
        trail,
        deployIndex: resolveDeployIndex(trail, deployIndex),
        ticks: Math.max(0, trail.length - 1),
      };
    }

    if (h <= cfg.groundAltitude && d > cfg.landRadius) {
      return { ok: false, trail, deployIndex };
    }

    let ux = 0;
    let uy = 0;
    if (d > 1e-9) {
      ux = dx / d;
      uy = dy / d;
    }

    const wasSkydive = h > cfg.pullAltitude;
    const skydive = wasSkydive;
    const altLoss = skydive ? cfg.skydiveAltLoss : cfg.glideAltLoss;
    const lat = skydive ? cfg.skydiveLat : cfg.glideLat;

    x += ux * lat;
    y += uy * lat;
    h -= altLoss;
    if (h < 0) h = 0;
    trail.push({ x, y, h });

    if (deployIndex < 0 && wasSkydive && h <= cfg.pullAltitude) {
      deployIndex = trail.length - 1;
    }

    const dAfter = Math.hypot(tx - x, ty - y);
    if (h <= cfg.groundAltitude && dAfter <= cfg.landRadius) {
      return {
        ok: true,
        trail,
        deployIndex: resolveDeployIndex(trail, deployIndex),
        ticks: trail.length - 1,
      };
    }
  }

  return { ok: false, trail, deployIndex };
}

function busPoint(t) {
  return {
    x: busA.x + t * (busB.x - busA.x),
    y: busA.y + t * (busB.y - busA.y),
  };
}

/**
 * Polyline length in normalized map units.
 * @param {{ x: number, y: number }[]} pts
 */
function polylineLengthNorm(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return s;
}

function runSolver() {
  if (!targetMark) return;

  const n = Math.max(2, FLIGHT.busSamples);
  /** Best jump = fewest simulation steps to land (then closest jump point to target). "Latest feasible" was always t≈1 because the model marks the whole bus as reachable. */
  let bestT = 0;
  let bestTicks = Infinity;
  let bestDist = Infinity;

  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    const p = busPoint(t);
    const res = simulate(p.x, p.y, targetMark.x, targetMark.y);
    if (!res.ok || res.ticks === undefined) continue;
    const dist = Math.hypot(targetMark.x - p.x, targetMark.y - p.y);
    if (
      res.ticks < bestTicks ||
      (res.ticks === bestTicks && dist < bestDist)
    ) {
      bestTicks = res.ticks;
      bestDist = dist;
      bestT = t;
    }
  }

  if (bestTicks === Infinity) {
    solveResult = null;
    noPathMsg.hidden = false;
    setBanner("No path — adjust bus or target");
    return;
  }

  noPathMsg.hidden = true;
  const jump = busPoint(bestT);
  const { ok, trail, deployIndex: diRaw } = simulate(jump.x, jump.y, targetMark.x, targetMark.y);
  const deployIndex = resolveDeployIndex(trail, diRaw);
  if (!ok) {
    solveResult = null;
    noPathMsg.hidden = false;
    setBanner("Could not place glider deploy — tune config");
    return;
  }

  const flat = trail.map((p) => ({ x: p.x, y: p.y }));
  const skydivePts = flat.slice(0, deployIndex + 1);
  const glidePts = flat.slice(deployIndex);
  const deploy = flat[deployIndex];
  const glideDistNorm = polylineLengthNorm(glidePts);

  solveResult = {
    bestT,
    jump,
    deploy,
    target: { ...targetMark },
    skydivePts,
    glidePts,
    glideDistNorm,
  };
  setBanner("Automatic glider deployment");
}

function getSelectedPoi() {
  const id = poiSelect.value;
  if (!id) return null;
  return pois.find((p) => p.id === id) ?? null;
}

function wrapRect() {
  return mapWrap.getBoundingClientRect();
}

function clientToNorm(clientX, clientY) {
  const r = wrapRect();
  return {
    x: (clientX - r.left) / r.width,
    y: (clientY - r.top) / r.height,
  };
}

function normToCanvas(nx, ny) {
  const r = wrapRect();
  return { x: nx * r.width, y: ny * r.height };
}

function updateOverlayCursor() {
  canvas.classList.remove("cursor-place", "cursor-bus");
  if (placeTargetMode) {
    canvas.classList.add("cursor-place");
  } else {
    canvas.classList.add("cursor-bus");
  }
}

function resizeCanvas() {
  const r = wrapRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  canvas.style.width = `${r.width}px`;
  canvas.style.height = `${r.height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function hitHandle(clientX, clientY) {
  const pa = normToCanvas(busA.x, busA.y);
  const pb = normToCanvas(busB.x, busB.y);
  const r = wrapRect();
  const mx = clientX - r.left;
  const my = clientY - r.top;
  const ra = UI.handleRadiusPx;
  if (Math.hypot(mx - pa.x, my - pa.y) <= ra) return "A";
  if (Math.hypot(mx - pb.x, my - pb.y) <= ra) return "B";
  return null;
}

/**
 * @param {number} ax
 * @param {number} ay
 * @param {number} bx
 * @param {number} by
 */
function drawBusRoute(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;

  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.92)";
  ctx.lineWidth = UI.busLineWidth;
  ctx.lineCap = "round";
  ctx.setLineDash(UI.busDash);
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.setLineDash([]);

  const ux = dx / len;
  const uy = dy / len;
  const spacing = UI.chevronSpacing;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  for (let d = spacing * 0.6; d < len - spacing * 0.4; d += spacing) {
    const cx = ax + ux * d;
    const cy = ay + uy * d;
    const s = 6;
    const px = -uy;
    const py = ux;
    ctx.beginPath();
    ctx.moveTo(cx - ux * s + px * (s * 0.45), cy - uy * s + py * (s * 0.45));
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx - ux * s - px * (s * 0.45), cy - uy * s - py * (s * 0.45));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * @param {number} cx
 * @param {number} cy
 * @param {string} fill
 * @param {number} scale
 */
function drawPin(cx, cy, fill, scale = 1) {
  const r = 9 * scale;
  const stem = 14 * scale;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy - stem * 0.35, r, Math.PI * 0.2, Math.PI * 0.8, true);
  ctx.lineTo(cx, cy + stem * 0.65);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(cx, cy - stem * 0.35, r * 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * @param {{ x: number, y: number }[]} pts
 * @param {boolean} dashed
 * @param {string} color
 */
function drawPath(pts, dashed, color) {
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = dashed ? UI.glideLineWidth : UI.skydiveLineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (dashed) ctx.setLineDash([10, 7]);
  ctx.beginPath();
  const p0 = normToCanvas(pts[0].x, pts[0].y);
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < pts.length; i++) {
    const p = normToCanvas(pts[i].x, pts[i].y);
    ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.restore();
}

function draw() {
  const r = wrapRect();
  ctx.clearRect(0, 0, r.width, r.height);

  const ca = normToCanvas(busA.x, busA.y);
  const cb = normToCanvas(busB.x, busB.y);
  drawBusRoute(ca.x, ca.y, cb.x, cb.y);

  if (solveResult) {
    const { skydivePts, glidePts, glideDistNorm } = solveResult;
    drawPath(skydivePts, false, "rgba(239, 68, 68, 0.95)");
    drawPath(glidePts, true, "rgba(248, 113, 113, 0.9)");

    const dm = Math.round(glideDistNorm * DISPLAY.metersPerNorm);
    if (glidePts.length >= 2) {
      const mid = Math.floor(glidePts.length / 2);
      const a = normToCanvas(glidePts[mid].x, glidePts[mid].y);
      ctx.save();
      ctx.font = "600 11px system-ui,sans-serif";
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.strokeStyle = "rgba(0,0,0,0.6)";
      ctx.lineWidth = 3;
      const label = `${dm} m`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeText(label, a.x, a.y - 14);
      ctx.fillText(label, a.x, a.y - 14);
      ctx.restore();
    }

    const jc = normToCanvas(solveResult.jump.x, solveResult.jump.y);
    ctx.fillStyle = "#ef4444";
    ctx.strokeStyle = "rgba(0,0,0,0.4)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(jc.x, jc.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (targetMark) {
    const tc = normToCanvas(targetMark.x, targetMark.y);
    drawPin(tc.x, tc.y, "#f8fafc", 1);
  }

  if (solveResult) {
    const dc = normToCanvas(solveResult.deploy.x, solveResult.deploy.y);
    drawPin(dc.x, dc.y, "#facc15", 1.12);
  }

  function drawBusHandle(p, endLabel) {
    ctx.save();
    ctx.fillStyle = "#1c1f26";
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, UI.handleRadiusPx, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#e8eaed";
    ctx.font = "bold 10px system-ui,sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(endLabel, p.x, p.y);
    ctx.restore();
  }
  drawBusHandle(ca, "▶");
  drawBusHandle(cb, "■");
}

async function loadPois() {
  const res = await fetch("/data/pois.json", { cache: "no-store" });
  if (!res.ok) {
    pois = [];
    return;
  }
  pois = await res.json();
  poiSelect.innerHTML = "";
  const blank = document.createElement("option");
  blank.value = "";
  blank.textContent = "— Map only —";
  poiSelect.appendChild(blank);
  for (const p of pois) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.name;
    poiSelect.appendChild(opt);
  }
}

function appendCoordLog(line) {
  const prev = coordLog.value.trim();
  coordLog.value = prev ? `${prev}\n${line}` : line;
}

function onMapPointerDown(e) {
  const clientX = e.clientX;
  const clientY = e.clientY;
  const h = hitHandle(clientX, clientY);
  if (h) {
    dragHandle = h;
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }

  if (placeTargetMode) {
    const { x, y } = clientToNorm(clientX, clientY);
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
      targetMark = { x, y };
      invalidateSolve();
      updateFindButton();
      setBanner("Target set — press Find best drop");
      draw();
    }
    e.preventDefault();
    return;
  }

  if (chkPoiMode.checked) {
    const { x, y } = clientToNorm(clientX, clientY);
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
      const line = `{ "id": "poi-${Math.round(x * 1000)}", "name": "New POI", "x": ${x.toFixed(4)}, "y": ${y.toFixed(4)} }`;
      appendCoordLog(line);
    }
    e.preventDefault();
  }
}

function onMapPointerMove(e) {
  if (!dragHandle) return;
  const { x, y } = clientToNorm(e.clientX, e.clientY);
  const nx = Math.min(1, Math.max(0, x));
  const ny = Math.min(1, Math.max(0, y));
  if (dragHandle === "A") {
    busA = { x: nx, y: ny };
  } else {
    busB = { x: nx, y: ny };
  }
  invalidateSolve();
  draw();
  e.preventDefault();
}

function onMapPointerUp(e) {
  if (dragHandle) {
    dragHandle = null;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }
}

function setupMapImage() {
  mapImg.addEventListener("load", () => {
    mapPlaceholder.classList.remove("visible");
    mapImg.classList.remove("hidden");
    mapReady = true;
    resizeCanvas();
    draw();
  });
  mapImg.addEventListener("error", () => {
    mapPlaceholder.classList.add("visible");
    mapImg.classList.add("hidden");
    mapReady = true;
    resizeCanvas();
    draw();
  });
  if (mapImg.complete && mapImg.naturalWidth > 0) {
    mapImg.dispatchEvent(new Event("load"));
  }
}

btnPlaceTarget.addEventListener("click", () => {
  placeTargetMode = !placeTargetMode;
  btnPlaceTarget.setAttribute("aria-pressed", String(placeTargetMode));
  updateOverlayCursor();
});

btnFindDrop.addEventListener("click", () => {
  runSolver();
  draw();
});

poiSelect.addEventListener("change", () => {
  const p = getSelectedPoi();
  if (p) {
    targetMark = { x: p.x, y: p.y };
    invalidateSolve();
    updateFindButton();
    setBanner("POI loaded — press Find best drop");
  }
  draw();
});

btnResetBus.addEventListener("click", () => {
  defaultBus();
  invalidateSolve();
  draw();
});

canvas.addEventListener("pointerdown", onMapPointerDown);
canvas.addEventListener("pointermove", onMapPointerMove);
canvas.addEventListener("pointerup", onMapPointerUp);
canvas.addEventListener("pointercancel", onMapPointerUp);

window.addEventListener("resize", () => {
  resizeCanvas();
});

loadPois().then(() => {
  setupMapImage();
  if (!mapImg.complete) {
    mapReady = true;
    resizeCanvas();
  }
  updateFindButton();
  updateOverlayCursor();
  setBanner("Set landing target, then find best drop");
});