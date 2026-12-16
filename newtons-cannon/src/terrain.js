/**
 * Terrain data loader and elevation query module.
 * 
 * Loads a heightmap PNG (RG-encoded 16-bit elevation) and provides
 * fast elevation lookups with bilinear interpolation.
 * 
 * The heightmap encoding:
 *   pixel_value = elevation_m + elev_offset_m
 *   R channel = pixel_value >> 8  (high byte)
 *   G channel = pixel_value & 0xFF (low byte)
 * 
 * Decoding:
 *   pixel_value = R * 256 + G
 *   elevation_m = pixel_value * elev_scale - elev_offset_m
 */

export class TerrainData {
  constructor() {
    /** @type {Float32Array|null} */
    this.elevations = null;
    /** @type {object|null} */
    this.metadata = null;
    this.width = 0;
    this.height = 0;
    this.refRadiusM = 0;
    this.elevOffset = 0;
    this.elevScale = 1;
    this.loaded = false;
  }

  /**
   * Load terrain data from heightmap PNG and metadata JSON.
   * @param {string} heightmapUrl - URL to the RG-encoded 16-bit heightmap PNG
   * @param {string} metaUrl - URL to the metadata JSON file
   * @returns {Promise<void>}
   */
  async load(heightmapUrl, metaUrl) {
    // Load metadata first
    const metaResponse = await fetch(metaUrl);
    if (!metaResponse.ok) {
      throw new Error(`Failed to load terrain metadata from ${metaUrl}: ${metaResponse.status}`);
    }
    this.metadata = await metaResponse.json();
    this.width = this.metadata.width;
    this.height = this.metadata.height;
    this.refRadiusM = this.metadata.ref_radius_km * 1000;
    this.elevOffset = this.metadata.elev_offset_m;
    this.elevScale = this.metadata.elev_scale || 1;

    // Load heightmap image
    const img = await this._loadImage(heightmapUrl);
    
    // Decode into Float32Array of elevations
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, this.width, this.height);
    const imageData = ctx.getImageData(0, 0, this.width, this.height);
    const pixels = imageData.data; // RGBA Uint8ClampedArray

    this.elevations = new Float32Array(this.width * this.height);
    for (let i = 0; i < this.width * this.height; i++) {
      const r = pixels[i * 4];     // high byte
      const g = pixels[i * 4 + 1]; // low byte
      const pixelValue = r * 256 + g;
      this.elevations[i] = (pixelValue * this.elevScale) - this.elevOffset;
    }

    this.loaded = true;
    console.log(`Terrain loaded: ${this.width}x${this.height}, ` +
      `elev range: ${this.metadata.min_elev_m}m to ${this.metadata.max_elev_m}m`);
  }

  /**
   * Initialize from raw data (for use in Web Workers where DOM is unavailable).
   * @param {Float32Array} elevations - Pre-decoded elevation array
   * @param {object} metadata - Terrain metadata
   */
  initFromData(elevations, metadata) {
    this.elevations = elevations;
    this.metadata = metadata;
    this.width = metadata.width;
    this.height = metadata.height;
    this.refRadiusM = metadata.ref_radius_km * 1000;
    this.elevOffset = metadata.elev_offset_m;
    this.elevScale = metadata.elev_scale || 1;
    this.loaded = true;
  }

  /**
   * Get elevation at a given lat/lon using bilinear interpolation.
   * @param {number} latDeg - Latitude in degrees (-90 to +90)
   * @param {number} lonDeg - Longitude in degrees (any range, will be wrapped)
   * @returns {number} Elevation in meters relative to reference sphere
   */
  getElevation(latDeg, lonDeg) {
    if (!this.loaded) throw new Error('Terrain data not loaded');

    // Convert lat/lon to pixel coordinates
    // Heightmap is equirectangular: lon 0-360 maps to x 0-width, lat +90 to -90 maps to y 0-height
    let lon = ((lonDeg % 360) + 360) % 360; // Normalize to 0-360
    let lat = Math.max(-90, Math.min(90, latDeg));

    const x = (lon / 360) * this.width;
    const y = ((90 - lat) / 180) * this.height;

    // Bilinear interpolation
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = (x0 + 1) % this.width; // Wrap longitude
    const y1 = Math.min(y0 + 1, this.height - 1); // Clamp latitude

    const fx = x - x0;
    const fy = y - y0;

    const e00 = this.elevations[y0 * this.width + x0];
    const e10 = this.elevations[y0 * this.width + x1];
    const e01 = this.elevations[y1 * this.width + x0];
    const e11 = this.elevations[y1 * this.width + x1];

    // Bilinear interpolation
    return (
      e00 * (1 - fx) * (1 - fy) +
      e10 * fx * (1 - fy) +
      e01 * (1 - fx) * fy +
      e11 * fx * fy
    );
  }

  /**
   * Get the terrain radius (reference radius + elevation) at a given lat/lon.
   * @param {number} latDeg - Latitude in degrees
   * @param {number} lonDeg - Longitude in degrees
   * @returns {number} Total radius in meters from center of body
   */
  getTerrainRadius(latDeg, lonDeg) {
    return this.refRadiusM + this.getElevation(latDeg, lonDeg);
  }

  /**
   * Get the raw elevation data for transfer to a Web Worker.
   * @returns {{ elevations: Float32Array, metadata: object }}
   */
  getTransferableData() {
    return {
      elevations: this.elevations,
      metadata: this.metadata,
    };
  }

  /** @private */
  _loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load heightmap image: ${url}`));
      img.src = url;
    });
  }
}
