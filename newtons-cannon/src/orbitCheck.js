/**
 * Orbit clearance check module.
 * 
 * Implements great-circle orbit sampling and terrain clearance checking
 * for circular orbits defined by inclination and RAAN.
 * 
 * A circular orbit at altitude h above the reference sphere traces a
 * great circle on the celestial sphere. The ground track depends only
 * on the orbital inclination (i) and right ascension of ascending node (Ω/RAAN).
 * 
 * Physics assumptions:
 * - Circular orbits only (no eccentricity)
 * - No J2 or other gravitational perturbations
 * - No atmospheric drag effects
 * - Terrain clearance is purely geometric
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Sample points along a great circle defined by orbital inclination and RAAN.
 * 
 * The parametrization uses argument of latitude (u) from 0 to 360°:
 *   lat = arcsin(sin(i) * sin(u))
 *   lon = Ω + atan2(cos(i) * sin(u), cos(u))
 * 
 * @param {number} incDeg - Orbital inclination in degrees (0-180)
 * @param {number} raanDeg - Right Ascension of Ascending Node in degrees (0-360)
 * @param {number} numPoints - Number of sample points along the orbit (default 720)
 * @returns {Array<{lat: number, lon: number}>} Array of lat/lon points in degrees
 */
export function sampleGreatCircle(incDeg, raanDeg, numPoints = 720) {
  const i = incDeg * DEG2RAD;
  const omega = raanDeg * DEG2RAD;
  const sinI = Math.sin(i);
  const cosI = Math.cos(i);
  const points = new Array(numPoints);

  for (let k = 0; k < numPoints; k++) {
    const u = (k / numPoints) * 2 * Math.PI; // argument of latitude
    const sinU = Math.sin(u);
    const cosU = Math.cos(u);

    const lat = Math.asin(sinI * sinU) * RAD2DEG;
    const lon = (omega + Math.atan2(cosI * sinU, cosU)) * RAD2DEG;

    points[k] = { lat, lon };
  }

  return points;
}

/**
 * Check whether a circular orbit at given altitude clears all terrain.
 * 
 * @param {number} altitudeM - Orbit altitude in meters above the reference sphere
 * @param {number} incDeg - Orbital inclination in degrees (0-180)
 * @param {number} raanDeg - RAAN in degrees (0-360)
 * @param {object} terrain - TerrainData instance with getTerrainRadius()
 * @param {number} numPoints - Number of sample points (default 720)
 * @returns {{ clear: boolean, minClearanceM: number, worstPoint: {lat: number, lon: number}, clearances: Float32Array }}
 */
export function checkOrbitClearance(altitudeM, incDeg, raanDeg, terrain, numPoints = 720) {
  const orbitRadius = terrain.refRadiusM + altitudeM;
  const points = sampleGreatCircle(incDeg, raanDeg, numPoints);

  let minClearance = Infinity;
  let worstPoint = { lat: 0, lon: 0 };
  // Per-point clearance values (meters); negative = below terrain surface
  const clearances = new Float32Array(numPoints);

  for (let k = 0; k < points.length; k++) {
    const { lat, lon } = points[k];
    const terrainRadius = terrain.getTerrainRadius(lat, lon);
    const clearance = orbitRadius - terrainRadius;
    clearances[k] = clearance;

    if (clearance < minClearance) {
      minClearance = clearance;
      worstPoint = { lat, lon };
    }
  }

  return {
    clear: minClearance > 0,
    minClearanceM: minClearance,
    worstPoint,
    clearances, // Float32Array of per-point clearances (positive = safe, negative = terrain collision)
  };
}

/**
 * Sweep all orbit orientations at a given altitude and return clearance grid.
 * 
 * @param {number} altitudeM - Orbit altitude in meters
 * @param {object} terrain - TerrainData instance
 * @param {number} incStep - Inclination step in degrees (default 2)
 * @param {number} raanStep - RAAN step in degrees (default 4)
 * @param {number} numPoints - Points per orbit (default 720)
 * @param {function|null} onProgress - Optional progress callback (0-1)
 * @returns {{ grid: Float32Array, incSteps: number, raanSteps: number, incStep: number, raanStep: number, clearCount: number, totalCount: number, minAltNeeded: number }}
 */
export function sweepOrbits(altitudeM, terrain, incStep = 2, raanStep = 4, numPoints = 720, onProgress = null) {
  const incSteps = Math.floor(180 / incStep) + 1;
  const raanSteps = Math.floor(360 / raanStep);
  const totalCount = incSteps * raanSteps;
  const grid = new Float32Array(totalCount);

  let clearCount = 0;
  let globalMinClearance = Infinity;
  let idx = 0;

  for (let ii = 0; ii < incSteps; ii++) {
    const inc = ii * incStep;
    for (let ri = 0; ri < raanSteps; ri++) {
      const raan = ri * raanStep;
      const result = checkOrbitClearance(altitudeM, inc, raan, terrain, numPoints);
      grid[idx] = result.minClearanceM;
      if (result.clear) clearCount++;
      if (result.minClearanceM < globalMinClearance) {
        globalMinClearance = result.minClearanceM;
      }
      idx++;
    }

    if (onProgress) {
      onProgress((ii + 1) / incSteps);
    }
  }

  return {
    grid,
    incSteps,
    raanSteps,
    incStep,
    raanStep,
    clearCount,
    totalCount,
    minAltNeeded: -globalMinClearance, // how much more altitude is needed for worst case
  };
}

/**
 * Binary search to find the lowest altitude where at least one orbit is clear.
 * 
 * @param {object} terrain - TerrainData instance
 * @param {number} minAlt - Lower bound in meters (default 0)
 * @param {number} maxAlt - Upper bound in meters (default 100000 = 100km)
 * @param {number} tolerance - Precision in meters (default 100 = 0.1km)
 * @param {number} incStep - Coarse inclination step for speed (default 5)
 * @param {number} raanStep - Coarse RAAN step for speed (default 10)
 * @param {function|null} onProgress - Progress callback
 * @returns {{ lowestSafeAlt: number, clearPercentAtLowest: number }}
 */
export function findLowestSafeAltitude(terrain, minAlt = 0, maxAlt = 100000, tolerance = 100, incStep = 5, raanStep = 10, onProgress = null) {
  let lo = minAlt;
  let hi = maxAlt;
  let bestResult = null;
  let iterations = 0;
  const maxIter = 20; // log2(100000/100) ≈ 10, so 20 is plenty

  while (hi - lo > tolerance && iterations < maxIter) {
    const mid = (lo + hi) / 2;
    const result = sweepOrbits(mid, terrain, incStep, raanStep, 360);
    
    if (result.clearCount > 0) {
      hi = mid;
      bestResult = result;
    } else {
      lo = mid;
    }
    
    iterations++;
    if (onProgress) {
      onProgress(iterations / maxIter);
    }
  }

  // Final sweep at the found altitude with slightly finer resolution
  const finalAlt = hi;
  const finalResult = sweepOrbits(finalAlt, terrain, incStep, raanStep, 360);

  return {
    lowestSafeAlt: finalAlt,
    clearPercentAtLowest: (finalResult.clearCount / finalResult.totalCount) * 100,
  };
}
