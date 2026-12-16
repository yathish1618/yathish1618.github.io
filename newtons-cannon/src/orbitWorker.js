/**
 * Web Worker for orbit sweep computation.
 * 
 * Runs the computationally intensive sweepOrbits and findLowestSafeAltitude
 * functions off the main thread to keep the UI responsive.
 * 
 * Message protocol:
 *   IN:  { type: 'sweep', altitudeM, incStep, raanStep, numPoints, elevations (Float32Array), metadata }
 *   OUT: { type: 'sweepResult', result }
 *   OUT: { type: 'progress', value (0-1), phase }
 * 
 *   IN:  { type: 'binarySearch', minAlt, maxAlt, tolerance, incStep, raanStep, elevations, metadata }
 *   OUT: { type: 'binarySearchResult', result }
 */

// We can't use ES module imports in a classic worker across all browsers,
// so we inline the necessary functions here.

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** Simple terrain wrapper for worker context (no DOM access). */
class WorkerTerrain {
  constructor(elevations, metadata) {
    this.elevations = elevations;
    this.metadata = metadata;
    this.width = metadata.width;
    this.height = metadata.height;
    this.refRadiusM = metadata.ref_radius_km * 1000;
    this.elevOffset = metadata.elev_offset_m;
    this.elevScale = metadata.elev_scale || 1;
  }

  getElevation(latDeg, lonDeg) {
    let lon = ((lonDeg % 360) + 360) % 360;
    let lat = Math.max(-90, Math.min(90, latDeg));

    const x = (lon / 360) * this.width;
    const y = ((90 - lat) / 180) * this.height;

    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = (x0 + 1) % this.width;
    const y1 = Math.min(y0 + 1, this.height - 1);

    const fx = x - x0;
    const fy = y - y0;

    const e00 = this.elevations[y0 * this.width + x0];
    const e10 = this.elevations[y0 * this.width + x1];
    const e01 = this.elevations[y1 * this.width + x0];
    const e11 = this.elevations[y1 * this.width + x1];

    return (
      e00 * (1 - fx) * (1 - fy) +
      e10 * fx * (1 - fy) +
      e01 * (1 - fx) * fy +
      e11 * fx * fy
    );
  }

  getTerrainRadius(latDeg, lonDeg) {
    return this.refRadiusM + this.getElevation(latDeg, lonDeg);
  }
}

function sampleGreatCircle(incDeg, raanDeg, numPoints) {
  const i = incDeg * DEG2RAD;
  const omega = raanDeg * DEG2RAD;
  const sinI = Math.sin(i);
  const cosI = Math.cos(i);
  const points = new Array(numPoints);

  for (let k = 0; k < numPoints; k++) {
    const u = (k / numPoints) * 2 * Math.PI;
    const sinU = Math.sin(u);
    const cosU = Math.cos(u);
    points[k] = {
      lat: Math.asin(sinI * sinU) * RAD2DEG,
      lon: (omega + Math.atan2(cosI * sinU, cosU)) * RAD2DEG,
    };
  }
  return points;
}

function checkOrbitClearance(altitudeM, incDeg, raanDeg, terrain, numPoints) {
  const orbitRadius = terrain.refRadiusM + altitudeM;
  const points = sampleGreatCircle(incDeg, raanDeg, numPoints);
  let minClearance = Infinity;
  let worstPoint = { lat: 0, lon: 0 };

  for (let k = 0; k < points.length; k++) {
    const { lat, lon } = points[k];
    const terrainRadius = terrain.getTerrainRadius(lat, lon);
    const clearance = orbitRadius - terrainRadius;
    if (clearance < minClearance) {
      minClearance = clearance;
      worstPoint = { lat, lon };
    }
  }

  return { clear: minClearance > 0, minClearanceM: minClearance, worstPoint };
}

function sweepOrbits(altitudeM, terrain, incStep, raanStep, numPoints, onProgress) {
  const incSteps = Math.floor(180 / incStep) + 1;
  const raanSteps = Math.floor(360 / raanStep);
  const totalCount = incSteps * raanSteps;
  const grid = new Float32Array(totalCount);

  let clearCount = 0;
  let idx = 0;

  for (let ii = 0; ii < incSteps; ii++) {
    const inc = ii * incStep;
    for (let ri = 0; ri < raanSteps; ri++) {
      const raan = ri * raanStep;
      const result = checkOrbitClearance(altitudeM, inc, raan, terrain, numPoints);
      grid[idx] = result.minClearanceM;
      if (result.clear) clearCount++;
      idx++;
    }
    if (onProgress) onProgress((ii + 1) / incSteps);
  }

  return { grid, incSteps, raanSteps, incStep, raanStep, clearCount, totalCount };
}

function findLowestSafeAltitude(terrain, minAlt, maxAlt, tolerance, incStep, raanStep, onProgress) {
  let lo = minAlt;
  let hi = maxAlt;
  let iterations = 0;
  const maxIter = 20;

  while (hi - lo > tolerance && iterations < maxIter) {
    const mid = (lo + hi) / 2;
    const result = sweepOrbits(mid, terrain, incStep, raanStep, 360);
    if (result.clearCount > 0) {
      hi = mid;
    } else {
      lo = mid;
    }
    iterations++;
    if (onProgress) onProgress(iterations / maxIter);
  }

  const finalResult = sweepOrbits(hi, terrain, incStep, raanStep, 360);
  return {
    lowestSafeAlt: hi,
    clearPercentAtLowest: (finalResult.clearCount / finalResult.totalCount) * 100,
  };
}

// --- Worker message handler ---

self.onmessage = function (e) {
  const msg = e.data;
  const terrain = new WorkerTerrain(msg.elevations, msg.metadata);

  if (msg.type === 'sweep') {
    const result = sweepOrbits(
      msg.altitudeM,
      terrain,
      msg.incStep || 2,
      msg.raanStep || 4,
      msg.numPoints || 720,
      (progress) => self.postMessage({ type: 'progress', value: progress, phase: 'sweep' })
    );
    // Transfer the grid buffer for performance
    self.postMessage({ type: 'sweepResult', result }, [result.grid.buffer]);

  } else if (msg.type === 'binarySearch') {
    const result = findLowestSafeAltitude(
      terrain,
      msg.minAlt || 0,
      msg.maxAlt || 100000,
      msg.tolerance || 100,
      msg.incStep || 5,
      msg.raanStep || 10,
      (progress) => self.postMessage({ type: 'progress', value: progress, phase: 'binarySearch' })
    );
    self.postMessage({ type: 'binarySearchResult', result });
  }
};
