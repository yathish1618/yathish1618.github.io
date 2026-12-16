/**
 * Planet configuration registry.
 * 
 * To add a new planet:
 * 1. Run the preprocessing script to generate heightmap + meta files
 * 2. Place them in public/data/
 * 3. Add a new entry here
 * 
 * NOTE: This tool only checks geometric terrain clearance.
 * For Earth, ocean vs. land elevation and atmospheric drag at low altitude
 * are separate concerns not modeled here.
 */

export const PLANET_CONFIGS = {
  moon: {
    name: 'Moon',
    heightmap: '/data/moon_heightmap.png',
    meta: '/data/moon_meta.json',
    refRadiusKm: 1737.4,
    defaultAltRange: [0, 100], // km
    defaultAlt: 15, // km - reasonable starting altitude
    synthetic: false, // Strictly uses real LOLA data
    description: 'Real LOLA GDR elevation data from NASA PDS',
  },
  synthetic: {
    name: 'Synthetic',
    heightmap: '/data/synthetic_heightmap.png',
    meta: '/data/synthetic_meta.json',
    refRadiusKm: 1737.4, // Same scale as Moon for demo
    defaultAltRange: [0, 100],
    defaultAlt: 15,
    synthetic: true,
    description: 'Procedurally generated terrain (demo mode)',
  },
  // Future: Earth
  // earth: {
  //   name: 'Earth',
  //   heightmap: '/data/earth_heightmap.png',
  //   meta: '/data/earth_meta.json',
  //   refRadiusKm: 6371.0,
  //   defaultAltRange: [0, 200],
  //   defaultAlt: 50,
  //   synthetic: false,
  //   description: 'SRTM/ETOPO1 elevation data',
  //   // NOTE: Ocean vs. land elevation and atmospheric drag
  //   // at low altitude are not modeled — geometric clearance only.
  // },
};

export const DEFAULT_PLANET = 'synthetic';

/**
 * Get config for a planet by key.
 * @param {string} key - Planet key from PLANET_CONFIGS
 * @returns {object} Planet configuration
 */
export function getPlanetConfig(key) {
  const config = PLANET_CONFIGS[key];
  if (!config) {
    throw new Error(`Unknown planet: ${key}. Available: ${Object.keys(PLANET_CONFIGS).join(', ')}`);
  }
  return config;
}
