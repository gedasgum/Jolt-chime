import * as THREE from 'three';

interface ActiveRipple {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
}

export class RippleSystem {
  private readonly scene: THREE.Scene;
  private readonly geometry: THREE.RingGeometry;
  private readonly ripples: ActiveRipple[] = [];
  private reducedMotion = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.geometry = new THREE.RingGeometry(0.28, 0.42, 28);
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  spawn(x: number, y: number, z: number, colorHex: string, strength = 1): void {
    if (this.ripples.length >= 36) {
      const oldest = this.ripples.shift();
      if (oldest) {
        this.scene.remove(oldest.mesh);
        oldest.material.dispose();
      }
    }

    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: this.reducedMotion ? 0.5 : 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.position.set(x, y, z + 0.08);
    const baseScale = 0.45 + Math.min(0.8, strength * 0.45);
    mesh.scale.setScalar(baseScale);

    this.scene.add(mesh);
    this.ripples.push({
      mesh,
      material,
      age: 0,
      duration: this.reducedMotion ? 0.18 : 0.42,
    });
  }

  update(dt: number): void {
    for (let i = this.ripples.length - 1; i >= 0; i -= 1) {
      const r = this.ripples[i];
      r.age += dt;
      const t = Math.min(1, r.age / r.duration);

      if (t >= 1) {
        this.scene.remove(r.mesh);
        r.material.dispose();
        this.ripples.splice(i, 1);
        continue;
      }

      if (!this.reducedMotion) {
        const scale = 0.55 + t * 1.95;
        r.mesh.scale.setScalar(scale);
      }
      r.material.opacity = (1 - t) * (this.reducedMotion ? 0.45 : 0.85);
    }
  }

  dispose(): void {
    for (const r of this.ripples) {
      this.scene.remove(r.mesh);
      r.material.dispose();
    }
    this.ripples.length = 0;
    this.geometry.dispose();
  }
}
