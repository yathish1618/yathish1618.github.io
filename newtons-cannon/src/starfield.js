/**
 * Starfield background for space scene.
 * Creates a particle system of random stars with subtle twinkle animation.
 */
import * as THREE from 'three';

export class Starfield {
  /**
   * @param {THREE.Scene} scene
   * @param {number} count - Number of stars
   * @param {number} radius - Radius of the star sphere
   */
  constructor(scene, count = 3000, radius = 50) {
    this.scene = scene;
    this.count = count;
    this.radius = radius;
    this.particles = null;
    this.originalOpacities = null;
    this.twinkleSpeed = null;
    this.twinkleOffset = null;
    this._create();
  }

  _create() {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(this.count * 3);
    const colors = new Float32Array(this.count * 3);
    const sizes = new Float32Array(this.count);
    this.originalOpacities = new Float32Array(this.count);
    this.twinkleSpeed = new Float32Array(this.count);
    this.twinkleOffset = new Float32Array(this.count);

    for (let i = 0; i < this.count; i++) {
      // Random position on a sphere shell
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = this.radius * (0.8 + Math.random() * 0.2);

      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = r * Math.cos(phi);

      // Slight color variation: bluish-white to warm-white
      const warmth = Math.random();
      colors[i * 3] = 0.8 + warmth * 0.2;
      colors[i * 3 + 1] = 0.85 + warmth * 0.15;
      colors[i * 3 + 2] = 0.95 + (1 - warmth) * 0.05;

      sizes[i] = 0.02 + Math.random() * 0.06;
      this.originalOpacities[i] = 0.4 + Math.random() * 0.6;
      this.twinkleSpeed[i] = 0.5 + Math.random() * 2.0;
      this.twinkleOffset[i] = Math.random() * Math.PI * 2;
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

    const material = new THREE.PointsMaterial({
      size: 0.05,
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      sizeAttenuation: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.particles = new THREE.Points(geometry, material);
    this.scene.add(this.particles);
  }

  /**
   * Update twinkle animation.
   * @param {number} time - Current time in seconds
   */
  update(time) {
    // Subtle slow rotation for parallax feel
    if (this.particles) {
      this.particles.rotation.y = time * 0.002;
      this.particles.rotation.x = Math.sin(time * 0.001) * 0.01;
    }
  }

  dispose() {
    if (this.particles) {
      this.particles.geometry.dispose();
      this.particles.material.dispose();
      this.scene.remove(this.particles);
    }
  }
}
