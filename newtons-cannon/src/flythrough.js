/**
 * POV Flythrough camera controller.
 * 
 * Animates the Three.js camera along an orbital path, looking down/forward
 * at the terrain. Supports play/pause, speed control, and collision visualization.
 */
import * as THREE from 'three';

export class FlythroughController {
  /**
   * @param {THREE.Camera} camera
   * @param {import('./globe.js').Globe} globe
   */
  constructor(camera, globe) {
    this.camera = camera;
    this.globe = globe;
    this.positions = []; // Array of THREE.Vector3
    this.isPlaying = false;
    this.speed = 1.0;
    this.currentIndex = 0;
    this.progress = 0; // 0-1 fractional position between indices
    this.worstPointIndex = -1;
    this.isClear = true;
    this.onUpdate = null; // callback(progress, index, total)
    this.onCollisionApproach = null; // callback when nearing collision
    this._savedCameraPos = null;
    this._savedCameraTarget = null;
    this._animId = null;
    this._lastTime = 0;
  }

  /**
   * Set the orbit path for flythrough.
   * @param {Array<THREE.Vector3>} positions - 3D positions along the orbit
   * @param {boolean} isClear - Whether orbit is collision-free
   * @param {number} worstPointIndex - Index of worst collision point (-1 if clear)
   */
  setPath(positions, isClear = true, worstPointIndex = -1) {
    this.positions = positions;
    this.isClear = isClear;
    this.worstPointIndex = worstPointIndex;
    this.currentIndex = 0;
    this.progress = 0;
  }

  /**
   * Start or resume the flythrough.
   */
  play() {
    if (this.positions.length < 2) return;
    
    if (!this.isPlaying) {
      // Save camera state on first play
      if (!this._savedCameraPos) {
        this._savedCameraPos = this.camera.position.clone();
        this._savedCameraTarget = this.globe.getControls().target.clone();
      }
      
      // Disable orbit controls during flythrough
      this.globe.getControls().enabled = false;
      this.isPlaying = true;
      this._lastTime = performance.now();
      this._tick();
    }
  }

  /**
   * Pause the flythrough.
   */
  pause() {
    this.isPlaying = false;
    if (this._animId) {
      cancelAnimationFrame(this._animId);
      this._animId = null;
    }
  }

  /**
   * Stop and reset the flythrough, restoring original camera.
   */
  stop() {
    this.pause();
    this.currentIndex = 0;
    this.progress = 0;

    // Restore camera
    if (this._savedCameraPos) {
      this.camera.position.copy(this._savedCameraPos);
      this.globe.getControls().target.copy(this._savedCameraTarget);
      this._savedCameraPos = null;
      this._savedCameraTarget = null;
    }
    this.globe.getControls().enabled = true;
    this.globe.getControls().update();
  }

  /**
   * Set playback speed multiplier.
   * @param {number} speed - 0.25x to 4x
   */
  setSpeed(speed) {
    this.speed = Math.max(0.25, Math.min(4, speed));
  }

  _tick() {
    if (!this.isPlaying) return;
    this._animId = requestAnimationFrame(() => this._tick());

    const now = performance.now();
    const dt = (now - this._lastTime) / 1000;
    this._lastTime = now;

    // Advance position: base speed = ~2 points per second per speed unit
    const pointsPerSec = 30 * this.speed;
    this.progress += dt * pointsPerSec;

    while (this.progress >= 1) {
      this.progress -= 1;
      this.currentIndex = (this.currentIndex + 1) % this.positions.length;
    }

    const idx = this.currentIndex;
    const nextIdx = (idx + 1) % this.positions.length;
    const lookAheadIdx = (idx + 10) % this.positions.length;

    // Interpolate camera position
    const pos = new THREE.Vector3().lerpVectors(
      this.positions[idx],
      this.positions[nextIdx],
      this.progress
    );

    this.camera.position.copy(pos);

    // Look forward along the path and slightly toward center (terrain)
    const lookTarget = new THREE.Vector3().lerpVectors(
      this.positions[lookAheadIdx],
      new THREE.Vector3(0, 0, 0), // Center of the globe
      0.3 // 30% toward center = looking partially down at terrain
    );
    this.camera.lookAt(lookTarget);

    // Check if approaching collision point
    if (!this.isClear && this.worstPointIndex >= 0) {
      const distToCollision = Math.abs(idx - this.worstPointIndex);
      const wrapDist = Math.min(distToCollision, this.positions.length - distToCollision);
      
      if (wrapDist < 20 && this.onCollisionApproach) {
        this.onCollisionApproach(wrapDist / 20); // 1 = far, 0 = at collision
      }
    }

    // Progress callback
    if (this.onUpdate) {
      this.onUpdate(idx / this.positions.length, idx, this.positions.length);
    }
  }

  /**
   * Get current playback state.
   */
  getState() {
    return {
      isPlaying: this.isPlaying,
      speed: this.speed,
      progress: this.currentIndex / Math.max(1, this.positions.length),
      currentIndex: this.currentIndex,
      totalPoints: this.positions.length,
    };
  }
}
