import * as THREE from 'three';
import { WORLD_RADIUS } from '../../simulation/constants';
import { Team } from '../../simulation/types';

/**
 * High-performance dynamic line trail using pre-allocated Float32Array buffers.
 * Eliminates Three.js "Buffer size too small for points data" warnings and garbage collection spikes.
 */
export class DynamicLineTrail {
  public line: THREE.Line;
  public geometry: THREE.BufferGeometry;
  private positions: Float32Array;
  private colors?: Float32Array;
  private maxPoints: number;

  constructor(
    maxPoints: number,
    material: THREE.Material,
    withColors: boolean = false
  ) {
    this.maxPoints = maxPoints;
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(maxPoints * 3);
    const positionAttr = new THREE.BufferAttribute(this.positions, 3);
    positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', positionAttr);
    if (withColors) {
      this.colors = new Float32Array(maxPoints * 3);
      const colorAttr = new THREE.BufferAttribute(this.colors, 3);
      colorAttr.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute('color', colorAttr);
    }
    this.geometry.setDrawRange(0, 0);
    this.line = new THREE.Line(this.geometry, material);
    this.line.frustumCulled = false;
  }

  public update(
    points: THREE.Vector3[],
    colorFn?: (index: number, total: number) => THREE.Color
  ) {
    const count = points.length;
    if (count < 2) {
      this.geometry.setDrawRange(0, 0);
      return;
    }
    const n = Math.min(count, this.maxPoints);
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const idx = i * 3;
      this.positions[idx] = p.x;
      this.positions[idx + 1] = p.y;
      this.positions[idx + 2] = p.z;

      if (this.colors && colorFn) {
        const c = colorFn(i, n);
        this.colors[idx] = c.r;
        this.colors[idx + 1] = c.g;
        this.colors[idx + 2] = c.b;
      }
    }

    this.geometry.attributes.position.needsUpdate = true;
    if (this.colors && this.geometry.attributes.color) {
      this.geometry.attributes.color.needsUpdate = true;
    }
    this.geometry.setDrawRange(0, n);
  }

  public clear() {
    this.geometry.setDrawRange(0, 0);
  }

  public dispose() {
    this.geometry.dispose();
  }
}

/**
 * Manages the flight contrails and wreckage smoke trails for jets.
 * Follows Rule 31 (Orange #FB923C trail, Purple #C084FC trail) and
 * Rule 27 (400 points smoke trail gradient from fiery yellow near jet to orange to dark gray).
 * Implements Rule 2 (teleport clears trail).
 */
export class JetTrailManager {
  public group: THREE.Group = new THREE.Group();
  public team: Team;

  // Normal Contrail (60 points)
  private trailPoints: THREE.Vector3[] = [];
  private maxTrailPoints: number = 60;
  private centerTrail: DynamicLineTrail;

  // Wingtip Contrails (gives dual-wingtip aerodynamic ribbon look!)
  private wingtipLeftPoints: THREE.Vector3[] = [];
  private wingtipRightPoints: THREE.Vector3[] = [];
  private wingtipLeftTrail: DynamicLineTrail;
  private wingtipRightTrail: DynamicLineTrail;

  constructor(team: Team) {
    this.team = team;
    const trailHex = team === 'orange' ? 0xfb923c : 0xc084fc;

    // Normal centerline trail
    const centerMat = new THREE.LineBasicMaterial({
      color: trailHex,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
    });
    this.centerTrail = new DynamicLineTrail(this.maxTrailPoints, centerMat, false);
    this.group.add(this.centerTrail.line);

    // Left & Right wingtip vapor lines
    const wingtipMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
    });
    this.wingtipLeftTrail = new DynamicLineTrail(35, wingtipMat, false);
    this.wingtipRightTrail = new DynamicLineTrail(35, wingtipMat.clone(), false);
    this.group.add(this.wingtipLeftTrail.line);
    this.group.add(this.wingtipRightTrail.line);
  }

  public update(
    position: THREE.Vector3,
    quaternion: THREE.Quaternion,
    isWrecked: boolean
  ) {
    if (isWrecked) {
      // Clear normal contrails (3D volumetric SDF fire & soot smoke trail is rendered by VolumetricMissileTrails)
      if (this.trailPoints.length > 0) {
        this.clearNormalTrail();
      }
      this.centerTrail.line.visible = false;
      this.wingtipLeftTrail.line.visible = false;
      this.wingtipRightTrail.line.visible = false;
    } else {
      // Normal flight
      this.centerTrail.line.visible = true;
      this.wingtipLeftTrail.line.visible = true;
      this.wingtipRightTrail.line.visible = true;

      // Rule 2: Wrap-around teleport detection (clears contrail)
      if (this.trailPoints.length > 0) {
        const last = this.trailPoints[this.trailPoints.length - 1];
        if (position.distanceTo(last) > WORLD_RADIUS) {
          this.clearNormalTrail();
        }
      }

      // Add center trail point
      const exhaustPos = position.clone().add(
        new THREE.Vector3(0, 0, -1.2).applyQuaternion(quaternion)
      );
      this.trailPoints.push(exhaustPos);
      if (this.trailPoints.length > this.maxTrailPoints) {
        this.trailPoints.shift();
      }

      this.centerTrail.update(this.trailPoints);

      // Dual wingtip contrails
      const leftTipPos = position.clone().add(
        new THREE.Vector3(-2.1, 0, -0.6).applyQuaternion(quaternion)
      );
      const rightTipPos = position.clone().add(
        new THREE.Vector3(2.1, 0, -0.6).applyQuaternion(quaternion)
      );

      this.wingtipLeftPoints.push(leftTipPos);
      if (this.wingtipLeftPoints.length > 35) this.wingtipLeftPoints.shift();

      this.wingtipRightPoints.push(rightTipPos);
      if (this.wingtipRightPoints.length > 35) this.wingtipRightPoints.shift();

      this.wingtipLeftTrail.update(this.wingtipLeftPoints);
      this.wingtipRightTrail.update(this.wingtipRightPoints);
    }
  }

  public clearNormalTrail() {
    this.trailPoints = [];
    this.wingtipLeftPoints = [];
    this.wingtipRightPoints = [];
    this.centerTrail.clear();
    this.wingtipLeftTrail.clear();
    this.wingtipRightTrail.clear();
  }

  public dispose() {
    this.centerTrail.dispose();
    (this.centerTrail.line.material as THREE.Material).dispose();
    this.wingtipLeftTrail.dispose();
    (this.wingtipLeftTrail.line.material as THREE.Material).dispose();
    this.wingtipRightTrail.dispose();
    (this.wingtipRightTrail.line.material as THREE.Material).dispose();
  }
}
