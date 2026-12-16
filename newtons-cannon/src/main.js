/**
 * Newton's Cannon — Main Application Entry Point
 *
 * Wires together: terrain loading, orbit calculations (via Web Worker),
 * Three.js globe visualization, heatmap, and collision navigator.
 */
import './style.css';
import { TerrainData } from './terrain.js';
import { sampleGreatCircle, checkOrbitClearance } from './orbitCheck.js';
import { PLANET_CONFIGS, DEFAULT_PLANET, getPlanetConfig } from './planetConfig.js';
import { Globe } from './globe.js';
import { Heatmap } from './heatmap.js';

// ── State ─────────────────────────────────────────────────────────────────────
let terrain = null;
let globe = null;
let heatmap = null;
let worker = null;
let currentPlanet = DEFAULT_PLANET;
let currentAltitudeKm = 15;
let currentSweepData = null;
let selectedOrbit = null; // { inc, raan, clearance }

// Collision navigator state
let collisionZones = [];   // Array of { lat, lon, depthM }
let currentZoneIdx = -1;

// ── DOM References ────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

const els = {
  planetSelect:              $('planet-select'),
  altSlider:                 $('altitude-slider'),
  altInput:                  $('altitude-input'),
  altDisplay:                $('altitude-display'),
  btnSweep:                  $('btn-sweep'),
  sweepProgressContainer:    $('sweep-progress-container'),
  sweepProgress:             $('sweep-progress'),
  resultsCard:               $('results-card'),
  statClear:                 $('stat-clear'),
  statBlocked:               $('stat-blocked'),
  statPercent:               $('stat-percent'),
  statMinClear:              $('stat-min-clear'),
  lowestSafeValue:           $('lowest-safe-value'),
  btnFindLowest:             $('btn-find-lowest'),
  lowestProgressContainer:   $('lowest-progress-container'),
  lowestProgress:            $('lowest-progress'),
  selectedOrbitCard:         $('selected-orbit-card'),
  orbitInfoText:             $('orbit-info-text'),
  orbitStatusDot:            $('orbit-status-dot'),
  btnExplore:                $('btn-explore'),
  exagSelect:                $('exag-select'),
  exagLabel:                 $('exag-label'),
  incStep:                   $('inc-step'),
  raanStep:                  $('raan-step'),
  orbitSamples:              $('orbit-samples'),
  globeContainer:            $('globe-container'),
  globeLoading:              $('globe-loading'),
  loadingText:               $('loading-text'),
  heatmapCanvas:             $('heatmap-canvas'),
  heatmapTooltipText:        $('heatmap-tooltip-text'),
  heatmapTooltip:            $('heatmap-tooltip'),
  // Collision navigator
  collisionNav:              $('collision-nav'),
  collisionZoneCount:        $('collision-zone-count'),
  collisionIndexLabel:       $('collision-index-label'),
  collisionDetailText:       $('collision-detail-text'),
  btnPrevCollision:          $('btn-prev-collision'),
  btnNextCollision:          $('btn-next-collision'),
  btnCloseNav:               $('btn-close-nav'),
};

// ── Initialization ────────────────────────────────────────────────────────────
async function init() {
  worker = new Worker(new URL('./orbitWorker.js', import.meta.url), { type: 'classic' });
  worker.onmessage = handleWorkerMessage;

  globe = new Globe(els.globeContainer);
  heatmap = new Heatmap(els.heatmapCanvas);
  heatmap.onClick = onHeatmapClick;
  heatmap.onHover = onHeatmapHover;

  setupEventListeners();
  resizeHeatmap();
  window.addEventListener('resize', resizeHeatmap);

  await loadPlanet(currentPlanet);
}

async function loadPlanet(planetKey) {
  currentPlanet = planetKey;
  const config = getPlanetConfig(planetKey);

  els.globeLoading.classList.remove('hidden');
  els.loadingText.textContent = `Loading ${config.name} terrain data...`;

  // Reset state
  currentSweepData = null;
  selectedOrbit = null;
  collisionZones = [];
  currentZoneIdx = -1;
  els.resultsCard.classList.add('hidden');
  els.selectedOrbitCard.classList.add('hidden');
  els.collisionNav.classList.add('hidden');
  els.lowestSafeValue.textContent = 'Searching...';
  els.lowestSafeValue.className = 'stat-value';

  try {
    terrain = new TerrainData();
    await terrain.load(config.heightmap, config.meta);

    const exag = parseInt(els.exagSelect.value);
    // Pass elevation array so globe can build a proper lunar colour texture
    globe.createGlobe(config.heightmap, terrain.metadata, exag, terrain.elevations);

    const [minAlt, maxAlt] = config.defaultAltRange;
    els.altSlider.min = minAlt;
    els.altSlider.max = maxAlt;
    currentAltitudeKm = config.defaultAlt;
    els.altSlider.value = currentAltitudeKm;
    els.altInput.value = currentAltitudeKm;
    els.altDisplay.textContent = currentAltitudeKm.toFixed(1);

    els.globeLoading.classList.add('hidden');
    findLowestSafeAltitude();
  } catch (err) {
    console.error('Failed to load planet:', err);
    els.loadingText.textContent = `Error: ${err.message}. Run preprocess_dem.py to generate data.`;
  }
}

// ── Event Listeners ───────────────────────────────────────────────────────────
function setupEventListeners() {
  els.planetSelect.addEventListener('change', (e) => loadPlanet(e.target.value));

  els.altSlider.addEventListener('input', (e) => {
    currentAltitudeKm = parseFloat(e.target.value);
    els.altInput.value = currentAltitudeKm.toFixed(1);
    els.altDisplay.textContent = currentAltitudeKm.toFixed(1);
    updateOrbitPreview();
  });

  els.altInput.addEventListener('change', (e) => {
    currentAltitudeKm = Math.max(0, Math.min(100, parseFloat(e.target.value) || 0));
    els.altSlider.value = currentAltitudeKm;
    els.altInput.value = currentAltitudeKm.toFixed(1);
    els.altDisplay.textContent = currentAltitudeKm.toFixed(1);
    updateOrbitPreview();
  });

  els.btnSweep.addEventListener('click', runSweep);
  els.btnFindLowest.addEventListener('click', findLowestSafeAltitude);

  els.exagSelect.addEventListener('change', (e) => {
    const exag = parseInt(e.target.value);
    els.exagLabel.textContent = `${exag}×`;
    if (terrain && terrain.loaded) {
      globe.setExaggeration(exag, terrain.metadata);
      updateOrbitPreview();
    }
  });

  // Collision Navigator — Explore button
  els.btnExplore.addEventListener('click', openCollisionNavigator);

  // Collision Navigator — Prev / Next / Close
  els.btnPrevCollision.addEventListener('click', () => navigateCollision(-1));
  els.btnNextCollision.addEventListener('click', () => navigateCollision(+1));
  els.btnCloseNav.addEventListener('click', closeCollisionNavigator);
}

// ── Sweep ─────────────────────────────────────────────────────────────────────
function runSweep() {
  if (!terrain || !terrain.loaded) return;

  const altM     = currentAltitudeKm * 1000;
  const incStep  = parseInt(els.incStep.value) || 2;
  const raanStep = parseInt(els.raanStep.value) || 4;
  const numPoints = parseInt(els.orbitSamples.value) || 720;

  els.sweepProgressContainer.classList.remove('hidden');
  els.sweepProgress.style.width = '0%';
  els.btnSweep.disabled = true;

  const { elevations, metadata } = terrain.getTransferableData();
  worker.postMessage({ type: 'sweep', altitudeM: altM, incStep, raanStep, numPoints, elevations, metadata });
}

function findLowestSafeAltitude() {
  if (!terrain || !terrain.loaded) return;

  els.lowestSafeValue.textContent = 'Searching...';
  els.lowestSafeValue.className = 'stat-value';
  els.lowestProgressContainer.classList.remove('hidden');
  els.lowestProgress.style.width = '0%';
  els.btnFindLowest.disabled = true;

  const { elevations, metadata } = terrain.getTransferableData();
  worker.postMessage({ type: 'binarySearch', minAlt: 0, maxAlt: 100000, tolerance: 50, incStep: 5, raanStep: 10, elevations, metadata });
}

// ── Worker Message Handler ────────────────────────────────────────────────────
function handleWorkerMessage(e) {
  const msg = e.data;
  if (msg.type === 'progress') {
    const pct = Math.round(msg.value * 100);
    if (msg.phase === 'sweep')        els.sweepProgress.style.width   = `${pct}%`;
    else if (msg.phase === 'binarySearch') els.lowestProgress.style.width = `${pct}%`;
  } else if (msg.type === 'sweepResult') {
    onSweepComplete(msg.result);
  } else if (msg.type === 'binarySearchResult') {
    onBinarySearchComplete(msg.result);
  }
}

function onSweepComplete(result) {
  currentSweepData = result;
  els.sweepProgressContainer.classList.add('hidden');
  els.btnSweep.disabled = false;
  els.resultsCard.classList.remove('hidden');

  els.statClear.textContent   = result.clearCount.toString();
  els.statBlocked.textContent = (result.totalCount - result.clearCount).toString();
  const pct = ((result.clearCount / result.totalCount) * 100).toFixed(1);
  els.statPercent.textContent  = `${pct}%`;
  els.statPercent.className    = `stat-value ${parseFloat(pct) > 50 ? 'safe' : parseFloat(pct) > 10 ? 'warn' : 'danger'}`;

  let minClear = Infinity;
  for (let i = 0; i < result.grid.length; i++) {
    if (result.grid[i] < minClear) minClear = result.grid[i];
  }
  els.statMinClear.textContent = `${(minClear / 1000).toFixed(2)} km`;
  els.statMinClear.className   = `stat-value ${minClear > 0 ? 'safe' : 'danger'}`;

  heatmap.render(result);
}

function onBinarySearchComplete(result) {
  els.lowestProgressContainer.classList.add('hidden');
  els.btnFindLowest.disabled = false;

  const altKm = result.lowestSafeAlt / 1000;
  els.lowestSafeValue.textContent = `${altKm.toFixed(1)} km`;
  els.lowestSafeValue.className = 'stat-value safe';

  const pct = result.clearPercentAtLowest.toFixed(1);
  const desc = document.createElement('div');
  desc.style.cssText = 'font-size:0.65rem;color:var(--text-secondary);margin-top:4px';
  desc.textContent = `At ${altKm.toFixed(1)} km, ${pct}% of orbital planes are clear.`;
  const existing = els.lowestSafeValue.parentElement.querySelector('.lowest-desc');
  if (existing) existing.remove();
  desc.className = 'lowest-desc';
  els.lowestSafeValue.parentElement.appendChild(desc);
}

// ── Heatmap Interaction ───────────────────────────────────────────────────────
function onHeatmapClick(incDeg, raanDeg, clearanceM) {
  selectedOrbit = { inc: incDeg, raan: raanDeg, clearance: clearanceM };
  els.selectedOrbitCard.classList.remove('hidden');

  const isClear = clearanceM > 0;
  els.orbitStatusDot.className = `orbit-dot ${isClear ? 'clear' : 'blocked'}`;
  const clearText = isClear
    ? `Clearance: ${(clearanceM / 1000).toFixed(2)} km`
    : `Blocked: ${(clearanceM / 1000).toFixed(2)} km into terrain`;
  els.orbitInfoText.textContent = `i=${incDeg}° Ω=${raanDeg}° — ${clearText}`;

  // Explore button only active for blocked orbits
  els.btnExplore.disabled = isClear;
  els.btnExplore.title = isClear ? 'No collisions on this orbit' : 'Navigate to collision zones';

  updateOrbitPreview();
}

function onHeatmapHover(incDeg, raanDeg, clearanceM) {
  if (incDeg === null) { els.heatmapTooltipText.textContent = ''; return; }
  const isClear = clearanceM > 0;
  const clearStr = isClear ? `+${(clearanceM / 1000).toFixed(2)} km` : `${(clearanceM / 1000).toFixed(2)} km`;
  els.heatmapTooltipText.textContent = `i=${incDeg}° Ω=${raanDeg}° | ${clearStr}`;
  els.heatmapTooltipText.style.color = isClear ? 'var(--accent-green)' : 'var(--accent-red)';
}

// ── Orbit Preview on Globe ────────────────────────────────────────────────────
function updateOrbitPreview() {
  if (!terrain || !terrain.loaded || !selectedOrbit) return;

  const { inc, raan } = selectedOrbit;
  const altM      = currentAltitudeKm * 1000;
  const numPoints = 720;
  const points    = sampleGreatCircle(inc, raan, numPoints);
  const result    = checkOrbitClearance(altM, inc, raan, terrain, numPoints);

  selectedOrbit.clearance = result.minClearanceM;

  globe.setOrbitLine(points, altM, result.clear, result.clear ? null : result.worstPoint, result.clearances);

  // Build collision zones from clearances (used by navigator)
  collisionZones = buildCollisionZones(points, result.clearances);
  globe.setCollisionMarkers(collisionZones);

  // Close navigator if orbit changed
  els.collisionNav.classList.add('hidden');
  currentZoneIdx = -1;
  globe.resetCamera();

  const isClear = result.clear;
  els.orbitStatusDot.className = `orbit-dot ${isClear ? 'clear' : 'blocked'}`;
  const clearText = isClear
    ? `Clearance: ${(result.minClearanceM / 1000).toFixed(2)} km`
    : `Blocked: ${(result.minClearanceM / 1000).toFixed(2)} km`;
  els.orbitInfoText.textContent = `i=${inc}° Ω=${raan}° — ${clearText}`;

  // Update explore button state
  if (els.btnExplore) {
    els.btnExplore.disabled = isClear || collisionZones.length === 0;
    els.btnExplore.title = isClear ? 'No collisions on this orbit' : `${collisionZones.length} collision zone(s) found`;
  }
}

// ── Collision Zone Clustering ─────────────────────────────────────────────────
/**
 * Given sampled orbit points and their clearances, cluster the sub-zero
 * clearance points into distinct collision zones (adjacent points within 8°).
 * Returns one representative point per zone — the deepest penetration.
 *
 * @param {Array<{lat:number,lon:number}>} points
 * @param {Float32Array} clearances
 * @returns {Array<{lat:number, lon:number, depthM:number}>}
 */
function buildCollisionZones(points, clearances) {
  if (!clearances) return [];

  const zones = [];
  let inZone = false;
  let bestDepth = 0, bestLat = 0, bestLon = 0;

  const flush = () => {
    if (inZone) {
      zones.push({ lat: bestLat, lon: bestLon, depthM: bestDepth });
      inZone = false;
      bestDepth = 0;
    }
  };

  for (let i = 0; i < points.length; i++) {
    const c = clearances[i];
    if (c <= 0) {
      inZone = true;
      if (c < bestDepth) {
        bestDepth = c; // most negative = deepest penetration
        bestLat = points[i].lat;
        bestLon = points[i].lon;
      }
      // Check if next point breaks the zone
      const nextC = clearances[(i + 1) % points.length];
      if (nextC > 0) flush();
    }
  }
  flush(); // catch zone that wraps to end

  return zones;
}

// ── Collision Navigator ───────────────────────────────────────────────────────
function openCollisionNavigator() {
  if (collisionZones.length === 0) return;

  els.collisionZoneCount.textContent = `${collisionZones.length} Collision Zone${collisionZones.length > 1 ? 's' : ''} Found`;
  els.collisionNav.classList.remove('hidden');

  // Jump to zone 0
  currentZoneIdx = 0;
  showCurrentZone();
}

function closeCollisionNavigator() {
  els.collisionNav.classList.add('hidden');
  currentZoneIdx = -1;
  globe.resetCamera();
}

function navigateCollision(delta) {
  if (collisionZones.length === 0) return;
  currentZoneIdx = (currentZoneIdx + delta + collisionZones.length) % collisionZones.length;
  showCurrentZone();
}

function showCurrentZone() {
  const zone = collisionZones[currentZoneIdx];
  if (!zone) return;

  const total = collisionZones.length;
  els.collisionIndexLabel.textContent = `Zone ${currentZoneIdx + 1} of ${total}`;
  els.collisionDetailText.textContent =
    `Depth: ${(zone.depthM / 1000).toFixed(2)} km  |  Lat: ${zone.lat.toFixed(1)}°  |  Lon: ${zone.lon.toFixed(1)}°`;

  globe.focusOnCollision(currentZoneIdx);
}

// ── Heatmap Resize ────────────────────────────────────────────────────────────
function resizeHeatmap() {
  const container   = els.heatmapCanvas.parentElement;
  const rect        = container.getBoundingClientRect();
  const headerHeight = container.querySelector('.heatmap-header')?.offsetHeight || 30;
  const availHeight  = rect.height - headerHeight - 16;

  els.heatmapCanvas.width  = (rect.width - 32) * Math.min(window.devicePixelRatio, 2);
  els.heatmapCanvas.height = Math.max(100, availHeight) * Math.min(window.devicePixelRatio, 2);
  els.heatmapCanvas.style.width  = `${rect.width - 32}px`;
  els.heatmapCanvas.style.height = `${Math.max(100, availHeight)}px`;

  if (currentSweepData) heatmap.render(currentSweepData);
}

// ── Start ─────────────────────────────────────────────────────────────────────
init().catch(console.error);
