/**
 * Three.js 3D Globe visualization module.
 *
 * Renders the Moon (or other body) as a sphere with displacement-mapped terrain,
 * orbit lines as per-segment green/red great circles, and collision zone markers.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Starfield } from './starfield.js';

const DEG2RAD = Math.PI / 180;

// Lunar elevation colour palette — maps normalised elevation [0,1] to RGB
// Low (craters) → near-black.  High (peaks) → light silver-grey.
const LUNAR_PALETTE = [
  { t: 0.00, r: 0.08, g: 0.08, b: 0.09 }, // very deep crater — near black
  { t: 0.20, r: 0.18, g: 0.17, b: 0.18 }, // mare / lowland
  { t: 0.40, r: 0.30, g: 0.29, b: 0.30 }, // average terrain
  { t: 0.60, r: 0.44, g: 0.43, b: 0.44 }, // mid-highland
  { t: 0.80, r: 0.58, g: 0.57, b: 0.58 }, // highland
  { t: 1.00, r: 0.72, g: 0.71, b: 0.73 }, // mountain peak — silver
];

function samplePalette(t) {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 1; i < LUNAR_PALETTE.length; i++) {
    const lo = LUNAR_PALETTE[i - 1];
    const hi = LUNAR_PALETTE[i];
    if (clamped <= hi.t) {
      const f = (clamped - lo.t) / (hi.t - lo.t);
      return {
        r: lo.r + f * (hi.r - lo.r),
        g: lo.g + f * (hi.g - lo.g),
        b: lo.b + f * (hi.b - lo.b),
      };
    }
  }
  const last = LUNAR_PALETTE[LUNAR_PALETTE.length - 1];
  return { r: last.r, g: last.g, b: last.b };
}

export class Globe {
  /** @param {HTMLElement} container - DOM element to mount the renderer */
  constructor(container) {
    this.container = container;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.moonMesh = null;
    this.orbitLine = null;
    /** @type {THREE.Mesh[]} */
    this.collisionMarkers = [];
    this.activeMarkerIndex = -1;
    this.starfield = null;
    this.refRadiusM = 1737400;
    this.exaggeration = 10;
    this.animationId = null;
    this.clock = new THREE.Clock();

    // Camera focus animation state
    this._focusTarget = null; // { position: Vector3, lookAt: Vector3 }
    this._focusAlpha = 1;    // 0 = animating, 1 = done

    this._init();
  }

  _init() {
    // Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x020208);

    // Camera
    const aspect = this.container.clientWidth / this.container.clientHeight;
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.005, 200);
    this.camera.position.set(0, 0.6, 3.2);

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.shadowMap.enabled = false;
    this.container.appendChild(this.renderer.domElement);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 1.15;
    this.controls.maxDistance = 12;
    this.controls.rotateSpeed = 0.45;
    this.controls.zoomSpeed = 0.8;

    // ── Lighting ──────────────────────────────────────────────────────────────
    // Low ambient so the dark side of the Moon is truly dark
    const ambientLight = new THREE.AmbientLight(0x1a1f2e, 1.0);
    this.scene.add(ambientLight);

    // Primary sun — warm white, angled from upper-left to create good shadow relief
    const sunLight = new THREE.DirectionalLight(0xfff8f0, 3.2);
    sunLight.position.set(-4, 2, 5);
    this.scene.add(sunLight);

    // Earthshine — very faint blue fill from the opposite side
    const earthshine = new THREE.DirectionalLight(0x3355aa, 0.25);
    earthshine.position.set(3, -1, -4);
    this.scene.add(earthshine);

    // Starfield
    this.starfield = new Starfield(this.scene, 4000, 90);

    // Handle resize
    this._onResize = this._onResize.bind(this);
    window.addEventListener('resize', this._onResize);

    // Start render loop
    this._animate();
  }

  // ── Globe Construction ──────────────────────────────────────────────────────

  /**
   * Build the globe mesh from heightmap + elevation data.
   * @param {string} heightmapUrl      - URL to the RG-encoded 16-bit PNG (for displacement)
   * @param {object} metadata          - Terrain metadata JSON
   * @param {number} exaggeration      - Vertical exaggeration factor
   * @param {Float32Array} [elevations] - Pre-decoded elevation array (metres). Used for colour texture.
   */
  createGlobe(heightmapUrl, metadata, exaggeration = 10, elevations = null) {
    this.exaggeration = exaggeration;
    this.refRadiusM = metadata.ref_radius_km * 1000;
    this._metadata = metadata;

    // Tear down old mesh
    if (this.moonMesh) {
      this.scene.remove(this.moonMesh);
      this.moonMesh.geometry.dispose();
      if (Array.isArray(this.moonMesh.material)) {
        this.moonMesh.material.forEach(m => m.dispose());
      } else {
        this.moonMesh.material.dispose();
      }
      this.moonMesh = null;
    }

    // High-res sphere — 512×256 gives crisp terrain at close zoom
    const geometry = new THREE.SphereGeometry(1, 512, 256);

    // ── Displacement texture (RG-encoded 16-bit PNG) ──────────────────────────
    const textureLoader = new THREE.TextureLoader();
    const displacementTexture = textureLoader.load(heightmapUrl);
    displacementTexture.wrapS = THREE.RepeatWrapping;
    displacementTexture.wrapT = THREE.ClampToEdgeWrapping;
    displacementTexture.minFilter = THREE.LinearFilter;
    displacementTexture.magFilter = THREE.LinearFilter;

    // Three.js reads only the R channel [0,1].
    // R_norm = (elev_m + elev_offset_m) / 65280
    // scene_disp = R_norm * (65280 * exag / refR) + (−elev_offset * exag / refR)
    const refRadiusM = this.refRadiusM;
    const displacementScale = (65280 * exaggeration) / refRadiusM;
    const displacementBias  = -(metadata.elev_offset_m * exaggeration) / refRadiusM;

    // ── Colour texture — built from real elevation data ───────────────────────
    // This avoids the ugly banded / contour-map look of the raw R channel.
    const colorTexture = elevations
      ? this._buildMoonTexture(elevations, metadata)
      : this._buildFallbackTexture();

    const material = new THREE.MeshStandardMaterial({
      map: colorTexture,
      roughness: 0.88,
      metalness: 0.0,
      displacementMap: displacementTexture,
      displacementScale,
      displacementBias,
      flatShading: false,
    });

    this.moonMesh = new THREE.Mesh(geometry, material);
    this.scene.add(this.moonMesh);
  }

  /**
   * Build a canvas texture with realistic lunar grey tones derived from elevation.
   * Uses the full-precision Float32Array (not the banded 8-bit R channel), so
   * there are no contour artefacts.
   * @param {Float32Array} elevations
   * @param {object} metadata
   * @returns {THREE.CanvasTexture}
   */
  _buildMoonTexture(elevations, metadata) {
    const w = metadata.width;
    const h = metadata.height;
    const minE = metadata.min_elev_m;
    const maxE = metadata.max_elev_m;
    const range = maxE - minE || 1;

    const canvas = document.createElement('canvas');
    canvas.width  = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const d   = img.data;

    for (let i = 0; i < elevations.length; i++) {
      const t   = (elevations[i] - minE) / range; // [0,1]
      const col = samplePalette(t);

      // Add very subtle high-frequency noise for surface graininess
      const noise = (Math.random() - 0.5) * 0.04;
      const r = Math.round(Math.max(0, Math.min(255, (col.r + noise) * 255)));
      const g = Math.round(Math.max(0, Math.min(255, (col.g + noise) * 255)));
      const b = Math.round(Math.max(0, Math.min(255, (col.b + noise) * 255)));

      const px = i * 4;
      d[px]     = r;
      d[px + 1] = g;
      d[px + 2] = b;
      d[px + 3] = 255;
    }

    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    return tex;
  }

  /** Fallback solid grey texture when no elevation data is available. */
  _buildFallbackTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#555';
    ctx.fillRect(0, 0, 2, 2);
    return new THREE.CanvasTexture(canvas);
  }

  /**
   * Update the vertical exaggeration live (no texture rebuild needed).
   * @param {number} exaggeration
   * @param {object} metadata
   */
  setExaggeration(exaggeration, metadata) {
    if (!this.moonMesh) return;
    this.exaggeration = exaggeration;
    const refRadiusM = this.refRadiusM;
    this.moonMesh.material.displacementScale = (65280 * exaggeration) / refRadiusM;
    this.moonMesh.material.displacementBias  = -(metadata.elev_offset_m * exaggeration) / refRadiusM;
    this.moonMesh.material.needsUpdate = true;
  }

  // ── Orbit Line ──────────────────────────────────────────────────────────────

  /**
   * Draw or update the orbit line with per-segment green/red colouring.
   * @param {Array<{lat:number,lon:number}>} points
   * @param {number} altitudeM
   * @param {boolean} isClear
   * @param {{lat:number,lon:number}|null} worstPoint
   * @param {Float32Array|null} clearances - per-point clearance in metres
   */
  setOrbitLine(points, altitudeM, isClear, worstPoint = null, clearances = null) {
    if (this.orbitLine) {
      this.scene.remove(this.orbitLine);
      this.orbitLine.geometry.dispose();
      this.orbitLine.material.dispose();
      this.orbitLine = null;
    }

    // Orbit sits in the same exaggerated coordinate space as the terrain mesh
    const orbitRadius = 1 + (altitudeM / this.refRadiusM) * this.exaggeration;
    const n = points.length;

    const posArr = new Float32Array(n * 2 * 3);
    const colArr = new Float32Array(n * 2 * 3);

    const GREEN  = [0.10, 1.00, 0.53];
    const RED    = [1.00, 0.22, 0.22];
    const YELLOW = [1.00, 0.85, 0.10]; // near-miss warning

    for (let i = 0; i < n; i++) {
      const a = i, b = (i + 1) % n;
      const latA = points[a].lat * DEG2RAD, lonA = (points[a].lon - 90) * DEG2RAD;
      const latB = points[b].lat * DEG2RAD, lonB = (points[b].lon - 90) * DEG2RAD;
      const base = i * 6;

      posArr[base]     = orbitRadius * Math.cos(latA) * Math.cos(lonA);
      posArr[base + 1] = orbitRadius * Math.sin(latA);
      posArr[base + 2] = orbitRadius * Math.cos(latA) * Math.sin(lonA);
      posArr[base + 3] = orbitRadius * Math.cos(latB) * Math.cos(lonB);
      posArr[base + 4] = orbitRadius * Math.sin(latB);
      posArr[base + 5] = orbitRadius * Math.cos(latB) * Math.sin(lonB);

      let col;
      if (clearances) {
        const cA = clearances[a], cB = clearances[b];
        if (cA <= 0 || cB <= 0)       col = RED;
        else if (cA < 500 || cB < 500) col = YELLOW; // < 500 m clearance = warning
        else                           col = GREEN;
      } else {
        col = isClear ? GREEN : RED;
      }

      colArr[base]     = col[0]; colArr[base + 1] = col[1]; colArr[base + 2] = col[2];
      colArr[base + 3] = col[0]; colArr[base + 4] = col[1]; colArr[base + 5] = col[2];
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geo.setAttribute('color',    new THREE.BufferAttribute(colArr, 3));

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      linewidth: 2,
      transparent: true,
      opacity: 0.97,
    });

    this.orbitLine = new THREE.LineSegments(geo, mat);
    this.scene.add(this.orbitLine);
  }

  // ── Collision Markers ───────────────────────────────────────────────────────

  /**
   * Place pulsing red markers at each collision zone centre.
   * @param {Array<{lat:number, lon:number, depthM:number}>} zones
   */
  setCollisionMarkers(zones) {
    this.clearCollisionMarkers();
    this.activeMarkerIndex = -1;

    for (const zone of zones) {
      const lat = zone.lat * DEG2RAD;
      const lon = (zone.lon - 90) * DEG2RAD;
      // Place slightly above the exaggerated surface
      const r = 1 + Math.abs(zone.depthM / this.refRadiusM) * this.exaggeration + 0.02;

      const geo = new THREE.SphereGeometry(0.018, 16, 16);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff2200,
        transparent: true,
        opacity: 1.0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(
        r * Math.cos(lat) * Math.cos(lon),
        r * Math.sin(lat),
        r * Math.cos(lat) * Math.sin(lon)
      );
      mesh.userData = { zone, baseR: r };
      this.scene.add(mesh);
      this.collisionMarkers.push(mesh);
    }
  }

  /** Remove all collision markers from the scene. */
  clearCollisionMarkers() {
    for (const m of this.collisionMarkers) {
      this.scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    this.collisionMarkers = [];
    this.activeMarkerIndex = -1;
  }

  /**
   * Highlight zone at index and smoothly fly camera to look at it.
   * @param {number} index - index into collisionMarkers array
   */
  focusOnCollision(index) {
    if (index < 0 || index >= this.collisionMarkers.length) return;

    // Reset previous active marker size
    if (this.activeMarkerIndex >= 0 && this.collisionMarkers[this.activeMarkerIndex]) {
      this.collisionMarkers[this.activeMarkerIndex].scale.setScalar(1.0);
    }
    this.activeMarkerIndex = index;

    const marker = this.collisionMarkers[index];
    const targetPos = marker.position.clone();

    // Camera should be 2.8 units from origin, looking at the marker on the surface.
    // We move it to be radially outward from the collision point.
    const dir = targetPos.clone().normalize();
    const camTarget = dir.clone().multiplyScalar(2.8);

    // Animate
    this._focusTarget = {
      camPos: camTarget,
      lookAt: new THREE.Vector3(0, 0, 0),
    };
    this._focusAlpha = 0;
    this.controls.enabled = false; // temporarily suspend user control
  }

  /** Get the camera (for legacy compatibility). */
  getCamera() { return this.camera; }

  /** Get controls. */
  getControls() { return this.controls; }

  /** Reset camera to overview position and re-enable user control. */
  resetCamera() {
    this._focusTarget = null;
    this._focusAlpha = 1;
    this.camera.position.set(0, 0.6, 3.2);
    this.camera.lookAt(0, 0, 0);
    this.controls.target.set(0, 0, 0);
    this.controls.enabled = true;
    this.controls.update();
  }

  // ── Render Loop ─────────────────────────────────────────────────────────────

  _animate() {
    this.animationId = requestAnimationFrame(() => this._animate());
    const elapsed = this.clock.getElapsedTime();

    // Smooth camera focus animation
    if (this._focusTarget && this._focusAlpha < 1) {
      this._focusAlpha = Math.min(1, this._focusAlpha + 0.03); // ~1 second at 60fps
      const ease = 1 - Math.pow(1 - this._focusAlpha, 3); // cubic ease-out

      this.camera.position.lerp(this._focusTarget.camPos, ease * 0.12);
      this.controls.target.lerp(this._focusTarget.lookAt, ease * 0.12);

      if (this._focusAlpha >= 1) {
        this.controls.enabled = true; // let user take over after arrival
      }
    }

    this.controls.update();
    if (this.starfield) this.starfield.update(elapsed);

    // Pulse all collision markers; make the active one bigger and brighter
    for (let i = 0; i < this.collisionMarkers.length; i++) {
      const m = this.collisionMarkers[i];
      const isActive = i === this.activeMarkerIndex;
      const speed = isActive ? 5 : 3;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * speed + i);
      m.material.opacity = isActive ? 0.7 + pulse * 0.3 : 0.4 + pulse * 0.45;
      const baseScale = isActive ? 1.6 : 1.0;
      const s = baseScale * (0.85 + pulse * 0.3);
      m.scale.setScalar(s);
    }

    this.renderer.render(this.scene, this.camera);
  }

  _onResize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    cancelAnimationFrame(this.animationId);
    if (this.starfield) this.starfield.dispose();
    if (this.moonMesh) {
      this.moonMesh.geometry.dispose();
      this.moonMesh.material.dispose();
    }
    if (this.orbitLine) {
      this.orbitLine.geometry.dispose();
      this.orbitLine.material.dispose();
    }
    this.clearCollisionMarkers();
    this.renderer.dispose();
  }
}
