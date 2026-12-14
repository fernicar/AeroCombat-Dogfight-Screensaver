import * as THREE from 'three';
import {
  BURST_COUNT,
  CAMERA_TARGET_LERP_SPEED,
  DISENGAGE_ALTITUDE_RANGE,
  FIRING_CONE_DOT_PRODUCT,
  FIRING_COOLDOWN,
  FLARE_DRAG,
  FLARE_EJECTION_SPEED,
  FLARE_LIFESPAN,
  FLARE_WING_OFFSET,
  FLARES_TO_DEPLOY,
  ORANGE_AVOIDANCE_RADIUS,
  ORANGE_AVOIDANCE_STRENGTH,
  ORANGE_COHESION_RADIUS,
  ORANGE_COHESION_STRENGTH,
  ORANGE_TARGET_SWAP_TIME,
  JET_SPEED,
  LEAD_TARGET_DISTANCE,
  MISSILE_LIFESPAN,
  MISSILE_PROXIMITY_DETONATION_RANGE,
  MISSILE_SPEED,
  MISSILE_TURN_SPEED,
  MISSILES_PER_SALVO,
  RESPAWN_TIME,
  ROLE_SWAP_BASE_TIME,
  ROLE_SWAP_RANDOMNESS,
  TIME_BETWEEN_BURSTS,
  TIME_BETWEEN_FLARE_PAIRS,
  TIME_BETWEEN_SALVO_MISSILES,
  TIME_BETWEEN_TRACERS,
  TRACER_LIFESPAN,
  TRACER_SPEED,
  TRACERS_PER_BURST,
  TURN_SPEED,
  WEAPON_RANGE_THRESHOLD,
  WORLD_RADIUS,
  calculateTerrainHeight,
  GROUND_BASE_Y,
  GROUND_COLLISION_OFFSET,
} from './constants';
import {
  BattleEntity,
  CombatEvent,
  ExplosionParticle,
  FlareState,
  MissileState,
  Shockwave,
  SoundEffectEvent,
  Team,
  TracerState,
} from './types';

export function createInitialSimulationState(): {
  jets: BattleEntity[];
  tracers: TracerState[];
  missiles: MissileState[];
  flares: FlareState[];
} {
  const jets: BattleEntity[] = [];

  const createJet = (
    id: string,
    callsign: string,
    team: Team,
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    quaternion: THREE.Quaternion,
    aiState: 'attacking' | 'following',
    targetId: string | null,
    partnerId: string | null
  ): BattleEntity => ({
    id,
    callsign,
    team,
    position,
    velocity,
    quaternion,
    isDestroyed: false,
    isWrecked: false,
    destroyedAt: null,
    bankAngle: 0,
    targetBankAngle: 0,
    previousPosition: position.clone(),
    aiState,
    targetId,
    partnerId,
    roleChangeTimer:
      aiState === 'attacking'
        ? ROLE_SWAP_BASE_TIME + (Math.random() - 0.5) * 2 * ROLE_SWAP_RANDOMNESS
        : 0,
    fireCooldown: Math.random() * FIRING_COOLDOWN,
    burstState: {
      active: false,
      burstsLeft: 0,
      tracersLeftInBurst: 0,
      nextShotTimer: 0,
      isKillShot: false,
    },
    flareState: { deploying: false, flaresLeft: 0, nextFlareTimer: 0 },
    missileSalvoState: {
      active: false,
      missilesLeft: 0,
      salvoIndex: 0,
      nextMissileTimer: 0,
      targetId: null,
      salvoWillHit: false,
    },
    disengagementAltitude: null,
    wreckageAngularVelocity: null,
    modelCycleIndex: 0,
  });

  // Orange jets (2)
  jets.push(
    createJet(
      'orange_0',
      'Eagle 1',
      'orange',
      new THREE.Vector3(0, 0, -20),
      new THREE.Vector3(0, 0, JET_SPEED),
      new THREE.Quaternion(),
      'attacking',
      'purple_0',
      null
    )
  );
  jets.push(
    createJet(
      'orange_1',
      'Eagle 2',
      'orange',
      new THREE.Vector3(0, 0, 20),
      new THREE.Vector3(0, 0, -JET_SPEED),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
      'attacking',
      'purple_2',
      null
    )
  );

  // Purple jets (4)
  const purpleJetVelocity = new THREE.Vector3(0, 0, -JET_SPEED);
  const purpleJetQuaternion = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI
  );

  jets.push(
    createJet(
      'purple_0',
      'Viper 1',
      'purple',
      new THREE.Vector3(80, 5, -20),
      purpleJetVelocity.clone(),
      purpleJetQuaternion.clone(),
      'attacking',
      'orange_0',
      'purple_1'
    )
  );
  jets.push(
    createJet(
      'purple_1',
      'Viper 2',
      'purple',
      new THREE.Vector3(95, 5, -20),
      purpleJetVelocity.clone(),
      purpleJetQuaternion.clone(),
      'following',
      'purple_0',
      'purple_0'
    )
  );
  jets.push(
    createJet(
      'purple_2',
      'Viper 3',
      'purple',
      new THREE.Vector3(-80, -5, 20),
      purpleJetVelocity.clone(),
      purpleJetQuaternion.clone(),
      'attacking',
      'orange_1',
      'purple_3'
    )
  );
  jets.push(
    createJet(
      'purple_3',
      'Viper 4',
      'purple',
      new THREE.Vector3(-95, -5, 20),
      purpleJetVelocity.clone(),
      purpleJetQuaternion.clone(),
      'following',
      'purple_2',
      'purple_2'
    )
  );

  return { jets, tracers: [], missiles: [], flares: [] };
}

export class SimulationEngine {
  public jets: BattleEntity[] = [];
  public tracers: TracerState[] = [];
  public missiles: MissileState[] = [];
  public flares: FlareState[] = [];
  public explosions: ExplosionParticle[] = [];
  public shockwaves: Shockwave[] = [];
  public events: CombatEvent[] = [];

  private orangeSwapTimer: number = ORANGE_TARGET_SWAP_TIME;
  private simTimeMs: number = 0;
  private nextSeq: number = 1;
  private tempMatrix: THREE.Matrix4 = new THREE.Matrix4();
  private targetQuaternion: THREE.Quaternion = new THREE.Quaternion();
  public orangeBarycenter: THREE.Vector3 = new THREE.Vector3();

  // Event callbacks
  public onCombatEvent?: (event: CombatEvent) => void;
  public onSoundEffect?: (fx: SoundEffectEvent) => void;

  constructor() {
    this.reset();
  }

  public reset() {
    const initial = createInitialSimulationState();
    this.jets = initial.jets;
    this.tracers = [];
    this.missiles = [];
    this.flares = [];
    this.explosions = [];
    this.shockwaves = [];
    this.events = [];
    this.orangeSwapTimer = ORANGE_TARGET_SWAP_TIME;
    this.simTimeMs = 0;
    this.nextSeq = 1;
  }

  private emitEvent(event: CombatEvent) {
    this.events.unshift(event);
    if (this.events.length > 20) this.events.pop();
    if (this.onCombatEvent) {
      this.onCombatEvent(event);
    }
  }

  private emitSound(fx: SoundEffectEvent) {
    if (this.onSoundEffect) {
      this.onSoundEffect(fx);
    }
  }

  public spawnExplosion(position: THREE.Vector3, colorHex: number = 0xff6600, count: number = 28) {
    if (this.shockwaves.length >= 6) {
      this.shockwaves.shift();
    }

    this.shockwaves.push({
      id: `sw_${this.nextSeq++}`,
      position: position.clone(),
      radius: 0.6,
      maxRadius: 24,
      opacity: 1.0,
      color: new THREE.Color(colorHex),
    });

    const totalCount = Math.max(count, 42);
    const seqBase = this.nextSeq++;

    for (let i = 0; i < totalCount; i++) {
      const dir = new THREE.Vector3(
        (Math.random() - 0.5) * 2,
        (Math.random() - 0.5) * 2,
        (Math.random() - 0.5) * 2
      ).normalize();

      const roll = i / totalCount;
      let kind: 'core' | 'fire' | 'spark' | 'smoke';
      let speed: number;
      let life: number;
      let size: number;
      const pColor = new THREE.Color();

      if (roll < 0.16) {
        // White-hot expanding detonation core
        kind = 'core';
        speed = 2.5 + Math.random() * 6.5;
        life = 0.42 + Math.random() * 0.34;
        size = 5.0 + Math.random() * 3.4;
        pColor.setHex(0xfff6d0);
      } else if (roll < 0.48) {
        // Blazing turbulent fireball billows
        kind = 'fire';
        speed = 6.5 + Math.random() * 14.0;
        life = 0.65 + Math.random() * 0.65;
        size = 3.4 + Math.random() * 2.8;
        pColor.setHex(Math.random() < 0.45 ? 0xffbb33 : 0xff5508);
      } else if (roll < 0.74) {
        // Fast incandescent starburst sparks (flare-like streaks)
        kind = 'spark';
        speed = 18.0 + Math.random() * 26.0;
        life = 0.75 + Math.random() * 0.85;
        size = 1.9 + Math.random() * 1.9;
        pColor.setHex(Math.random() < 0.55 ? 0xfff2b0 : 0xff9922);
      } else {
        // Billowing dark soot & smoke clouds lingering after the fireball
        kind = 'smoke';
        speed = 4.0 + Math.random() * 11.5;
        life = 1.45 + Math.random() * 1.15;
        size = 4.4 + Math.random() * 3.6;
        pColor.setHex(0x28282c);
      }

      this.explosions.push({
        id: `exp_${seqBase}_${i}`,
        position: position.clone().addScaledVector(dir, kind === 'core' ? Math.random() * 0.8 : Math.random() * 1.4),
        velocity: dir.multiplyScalar(speed),
        color: pColor,
        size,
        maxLife: life,
        life,
        kind,
        seed: Math.random(),
      });
    }

    if (this.explosions.length > 260) {
      this.explosions.splice(0, this.explosions.length - 260);
    }
  }

  public update(delta: number): {
    jets: BattleEntity[];
    tracers: TracerState[];
    missiles: MissileState[];
    flares: FlareState[];
    barycenter: THREE.Vector3;
  } {
    // 4. Delta clamping: capped at 0.1s
    if (delta > 0.1) delta = 0.1;
    this.simTimeMs += delta * 1000;

    // --- Missile Detonation & Wreckage Creation ---
    const destroyedJetIds = new Set<string>();
    const remainingMissiles: MissileState[] = [];

    for (const missile of this.missiles) {
      let keepMissile = true;
      const targetJet = this.jets.find(
        (j) => j.id === missile.targetId && !j.isWrecked && !j.isDestroyed
      );

      if (
        targetJet &&
        missile.position.distanceTo(targetJet.position) < MISSILE_PROXIMITY_DETONATION_RANGE
      ) {
        if (missile.willDetonate) {
          destroyedJetIds.add(targetJet.id);
          this.spawnExplosion(missile.position, 0xff7711, 35);
          this.emitSound({
            kind: 'explosion',
            position: targetJet.position.clone(),
            variant: 'air_kill',
          });
          this.emitEvent({
            type: 'destroyed',
            sourceId: missile.sourceId,
            targetId: targetJet.id,
            position: targetJet.position.clone(),
            team: targetJet.team,
            message: `${targetJet.callsign} destroyed by missile`,
            timestamp: Date.now(),
          });
          keepMissile = false; // Missile consumed
        } else {
          // Dud missile breaks lock and streaks away cleanly
          missile.targetId = null;
          missile.lostLock = true;
        }
      }

      if (keepMissile) {
        remainingMissiles.push(missile);
      }
    }
    this.missiles = remainingMissiles;

    // Apply wreckage state from missile hits
    if (destroyedJetIds.size > 0) {
      for (const jet of this.jets) {
        if (destroyedJetIds.has(jet.id) && !jet.isWrecked) {
          jet.isWrecked = true;
          jet.destroyedAt = this.simTimeMs;
          // Add explosion impulse
          jet.velocity.add(
            new THREE.Vector3(
              (Math.random() - 0.5) * 20,
              (Math.random() - 0.5) * 20,
              (Math.random() - 0.5) * 20
            )
          );
          // Add initial angular velocity for spinning tumble
          jet.wreckageAngularVelocity = new THREE.Vector3(
            (Math.random() - 0.5) * 10,
            (Math.random() - 0.5) * 5,
            (Math.random() - 0.5) * 10
          );
        }
      }
    }

    // --- 13. Orange Team Target Swapping ---
    this.orangeSwapTimer -= delta;
    if (this.orangeSwapTimer <= 0) {
      this.orangeSwapTimer = ORANGE_TARGET_SWAP_TIME;
      const orangeJetsToSwap = this.jets.filter(
        (j) => j.team === 'orange' && !j.isDestroyed && !j.isWrecked
      );
      if (orangeJetsToSwap.length === 2) {
        const tempTarget = orangeJetsToSwap[0].targetId;
        orangeJetsToSwap[0].targetId = orangeJetsToSwap[1].targetId;
        orangeJetsToSwap[1].targetId = tempTarget;
      }
    }

    // --- 28. Handle Respawns ---
    // Destroyed fighters that are still falling above the ground finish their fall and impact first;
    // once ground impact marks isDestroyed = true, respawn promptly after a brief post-impact pause.
    const now = this.simTimeMs;
    const postImpactRespawnMs = Math.min(RESPAWN_TIME, 2800);
    const maxFallSafetyMs = 18000;
    for (const jet of this.jets) {
      const readyAfterImpact =
        jet.isDestroyed && jet.destroyedAt !== null && now - jet.destroyedAt > postImpactRespawnMs;
      const timedOutFalling =
        jet.isWrecked &&
        !jet.isDestroyed &&
        jet.destroyedAt !== null &&
        now - jet.destroyedAt > maxFallSafetyMs;

      if (readyAfterImpact || timedOutFalling) {
        jet.isDestroyed = false;
        jet.isWrecked = false;
        jet.destroyedAt = null;
        jet.wreckageAngularVelocity = null;
        jet.modelCycleIndex = (jet.modelCycleIndex ?? 0) + 1;
        const respawnAngle = Math.random() * Math.PI * 2;
        const respawnRadius = (0.2 + Math.random() * 0.45) * WORLD_RADIUS;
        const respawnX = Math.cos(respawnAngle) * respawnRadius;
        const respawnZ = Math.sin(respawnAngle) * respawnRadius;
        const respawnGroundY = GROUND_BASE_Y + calculateTerrainHeight(respawnX, respawnZ);
        const minRespawnY = Math.max(-40, respawnGroundY + 30);
        const maxRespawnY = Math.min(72, WORLD_RADIUS * 0.6);
        const respawnY = minRespawnY + Math.random() * Math.max(10, maxRespawnY - minRespawnY);

        jet.position.set(respawnX, respawnY, respawnZ);
        jet.previousPosition.copy(jet.position);
        jet.velocity.randomDirection().multiplyScalar(JET_SPEED);
        // Bias initial respawn heading gently inward/level so jets don't spawn diving straight into the ground
        if (jet.velocity.y < -JET_SPEED * 0.45) {
          jet.velocity.y = Math.abs(jet.velocity.y) * 0.5;
          jet.velocity.normalize().multiplyScalar(JET_SPEED);
        }
        jet.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          jet.velocity.clone().normalize()
        );
        jet.fireCooldown = Math.random() * FIRING_COOLDOWN;
        jet.burstState.active = false;
        jet.burstState.isKillShot = false;
        jet.flareState.deploying = false;
        jet.missileSalvoState.active = false;
        jet.missileSalvoState.missilesLeft = 0;
        jet.missileSalvoState.salvoIndex = 0;
        jet.missileSalvoState.nextMissileTimer = 0;
        jet.missileSalvoState.targetId = null;
        jet.missileSalvoState.salvoWillHit = false;

        this.emitEvent({
          type: 'respawn',
          sourceId: jet.id,
          position: jet.position.clone(),
          team: jet.team,
          message: `${jet.callsign} re-entered airspace`,
          timestamp: Date.now(),
        });
      }
    }

    // --- 30. Pre-computation for AI: Orange Barycenter ---
    const activeOrangeJets = this.jets.filter(
      (j) => j.team === 'orange' && !j.isDestroyed && !j.isWrecked
    );
    this.orangeBarycenter.set(0, 0, 0);
    if (activeOrangeJets.length > 0) {
      for (const j of activeOrangeJets) {
        this.orangeBarycenter.add(j.position);
      }
      this.orangeBarycenter.divideScalar(activeOrangeJets.length);
    }

    // --- Jet Physics and AI Loop (with Rule 35 per-jet fault isolation) ---
    for (const jet of this.jets) {
      try {
        if (jet.isDestroyed) continue;

        if (jet.isWrecked) {
          // 26. Falling wreckage physics: plummet all the way to terrain/ocean surface and explode on impact
          const horizDrag = Math.max(0, 1 - delta * 0.42);
          jet.velocity.x *= horizDrag;
          jet.velocity.z *= horizDrag;
          jet.velocity.y = Math.max(jet.velocity.y * Math.max(0, 1 - delta * 0.25) - 24.0 * delta, -68.0);
          jet.position.addScaledVector(jet.velocity, delta);

          // Uncontrollable tumbling spin
          if (jet.wreckageAngularVelocity) {
            const deltaRotation = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(
                jet.wreckageAngularVelocity.x * delta,
                jet.wreckageAngularVelocity.y * delta,
                jet.wreckageAngularVelocity.z * delta
              )
            );
            jet.quaternion.multiply(deltaRotation).normalize();
          }

          // Check terrain/ocean surface impact -> explode and finish the fall!
          const groundY = GROUND_BASE_Y + calculateTerrainHeight(jet.position.x, jet.position.z);
          const impactThreshold = groundY + GROUND_COLLISION_OFFSET;

          if (jet.position.y <= impactThreshold) {
            jet.position.y = groundY + 0.6;
            jet.velocity.set(0, 0, 0);
            jet.wreckageAngularVelocity = null;
            jet.isDestroyed = true;
            jet.destroyedAt = this.simTimeMs;
            this.spawnExplosion(jet.position, 0xff5500, 38);
            this.emitSound({
              kind: 'explosion',
              position: jet.position.clone(),
              variant: 'ground_impact',
            });
            this.emitEvent({
              type: 'destroyed',
              sourceId: jet.id,
              position: jet.position.clone(),
              team: jet.team,
              message: `${jet.callsign} impacted terrain`,
              timestamp: Date.now(),
            });
          } else if (jet.position.length() > WORLD_RADIUS * 6) {
            // Far out-of-bounds safety fallback
            jet.isDestroyed = true;
            jet.destroyedAt = this.simTimeMs;
          }
          continue;
        }

        // Ground proximity check for living jets (explodes immediately at terrain/ocean surface)
        const groundY = GROUND_BASE_Y + calculateTerrainHeight(jet.position.x, jet.position.z);
        const crashThreshold = groundY + GROUND_COLLISION_OFFSET;

        if (jet.position.y <= crashThreshold) {
          jet.position.y = groundY + 0.6;
          jet.isWrecked = true;
          jet.isDestroyed = true;
          jet.destroyedAt = this.simTimeMs;
          jet.velocity.set(0, 0, 0);
          jet.wreckageAngularVelocity = null;
          this.spawnExplosion(jet.position, 0xff5500, 38);
          this.emitSound({
            kind: 'explosion',
            position: jet.position.clone(),
            variant: 'ground_impact',
          });
          this.emitEvent({
            type: 'destroyed',
            sourceId: jet.id,
            position: jet.position.clone(),
            team: jet.team,
            message: `${jet.callsign} crashed into the terrain`,
            timestamp: Date.now(),
          });
          continue;
        }

        // --- AI LOGIC ---
        let target = this.jets.find(
          (j) => j.id === jet.targetId && !j.isDestroyed && !j.isWrecked
        );

        // 10. Purple Team Role Swapping
        if (jet.team === 'purple' && jet.aiState === 'attacking') {
          jet.roleChangeTimer -= delta;
          if (jet.roleChangeTimer <= 0) {
            const partner = this.jets.find((j) => j.id === jet.partnerId);
            if (partner) {
              const oldTargetId = jet.targetId;
              jet.aiState = 'following';
              jet.targetId = partner.id;
              jet.disengagementAltitude = THREE.MathUtils.clamp(
                jet.position.y + (Math.random() > 0.5 ? 1 : -1) * DISENGAGE_ALTITUDE_RANGE,
                GROUND_BASE_Y + 35,
                WORLD_RADIUS - 28
              );

              partner.aiState = 'attacking';
              partner.targetId = oldTargetId;
              partner.roleChangeTimer =
                ROLE_SWAP_BASE_TIME + (Math.random() - 0.5) * 2 * ROLE_SWAP_RANDOMNESS;
              partner.disengagementAltitude = null;
            }
            jet.roleChangeTimer = 999; // Wait for partner to assign new time
          }
        }

        // 14. Orange Team Retargeting
        if (jet.team === 'orange') {
          if (!target) {
            const attackers = this.jets.filter(
              (j) =>
                j.team === 'purple' && j.targetId === jet.id && !j.isDestroyed && !j.isWrecked
            );
            if (attackers.length > 0) {
              jet.targetId = attackers[0].id;
            } else {
              const closestEnemy = this.jets
                .filter((j) => j.team === 'purple' && !j.isDestroyed && !j.isWrecked)
                .sort(
                  (a, b) =>
                    a.position.distanceTo(jet.position) - b.position.distanceTo(jet.position)
                );
              jet.targetId = closestEnemy.length > 0 ? closestEnemy[0].id : null;
            }
            target = this.jets.find((j) => j.id === jet.targetId);
          }
        }

        // --- 8. STEERING & PHYSICS ---
        const arenaCenter = new THREE.Vector3(0, 10, 0);
        let pointToLookAt: THREE.Vector3;

        if (target) {
          if (jet.aiState === 'following') {
            const leader = this.jets.find((j) => j.id === jet.targetId);
            if (leader) {
              const leaderForward = new THREE.Vector3(0, 0, 1).applyQuaternion(leader.quaternion);
              pointToLookAt = leader.position
                .clone()
                .sub(leaderForward.multiplyScalar(15));
              if (jet.team === 'purple' && jet.disengagementAltitude !== null) {
                pointToLookAt.y = jet.disengagementAltitude;
              }
            } else {
              pointToLookAt = arenaCenter.clone();
            }
          } else {
            pointToLookAt = target.position.clone();

            // 20. Lead Shot Prediction (for Kill Shot aiming)
            if (jet.burstState.isKillShot && target) {
              const distance = jet.position.distanceTo(target.position);
              const timeToTarget = distance / TRACER_SPEED;
              const leadPoint = target.position
                .clone()
                .add(target.velocity.clone().multiplyScalar(timeToTarget));
              pointToLookAt = leadPoint;
            }

            if (jet.team === 'orange' && activeOrangeJets.length > 1) {
              // 11. Cohesion
              const distToBarycenter = jet.position.distanceTo(this.orangeBarycenter);
              if (distToBarycenter > ORANGE_COHESION_RADIUS) {
                const pullFactor = Math.min(
                  1,
                  (distToBarycenter - ORANGE_COHESION_RADIUS) / ORANGE_COHESION_RADIUS
                );
                pointToLookAt.lerp(this.orangeBarycenter, pullFactor * ORANGE_COHESION_STRENGTH);
              }

              // 12. Avoidance (Quadratic)
              for (const otherJet of activeOrangeJets) {
                if (jet.id === otherJet.id) continue;
                const distanceToOther = jet.position.distanceTo(otherJet.position);
                if (distanceToOther < ORANGE_AVOIDANCE_RADIUS) {
                  const repulsionVector = new THREE.Vector3()
                    .subVectors(jet.position, otherJet.position)
                    .normalize();
                  const avoidanceStrength =
                    Math.pow(1 - distanceToOther / ORANGE_AVOIDANCE_RADIUS, 2) *
                    ORANGE_AVOIDANCE_STRENGTH;
                  const avoidancePoint = jet.position
                    .clone()
                    .add(repulsionVector.multiplyScalar(WORLD_RADIUS));
                  pointToLookAt.lerp(avoidancePoint, avoidanceStrength);
                }
              }
            }
          }
        } else {
          // Patrol smoothly back toward the central dogfight airspace when no enemy is active
          pointToLookAt = arenaCenter.clone();
        }

        // Smooth aerodynamic airspace containment: bank back into combat sphere, pitch over at ceiling, pull up above terrain
        const distFromOrigin = jet.position.length();
        const softBoundaryStart = WORLD_RADIUS * 0.80;
        const maxSafeAltitude = WORLD_RADIUS - 14; // +106
        const ceilingTurnStart = maxSafeAltitude - 20; // +86
        const floorPullUpStart = groundY + 28;

        let boundaryUrgency = 0;

        if (distFromOrigin > softBoundaryStart) {
          const radialT = THREE.MathUtils.clamp(
            (distFromOrigin - softBoundaryStart) / (WORLD_RADIUS - softBoundaryStart),
            0,
            1
          );
          const returnTarget = arenaCenter.clone();
          // Avoid 180° lookAt singularity if directly above/below arena center
          if (Math.hypot(jet.position.x, jet.position.z) < 8) {
            const jetRight = new THREE.Vector3(1, 0, 0).applyQuaternion(jet.quaternion);
            returnTarget.addScaledVector(jetRight, 28);
          }
          pointToLookAt.lerp(returnTarget, radialT * radialT * 0.92 + radialT * 0.08);
          boundaryUrgency = Math.max(boundaryUrgency, radialT);
        }

        if (jet.position.y > ceilingTurnStart) {
          const ceilT = THREE.MathUtils.clamp(
            (jet.position.y - ceilingTurnStart) / (maxSafeAltitude - ceilingTurnStart),
            0,
            1
          );
          const jetRight = new THREE.Vector3(1, 0, 0).applyQuaternion(jet.quaternion);
          const pitchOverTarget = new THREE.Vector3(
            jet.position.x * 0.4 + jetRight.x * 32,
            20,
            jet.position.z * 0.4 + jetRight.z * 32
          );
          pointToLookAt.lerp(pitchOverTarget, ceilT);
          boundaryUrgency = Math.max(boundaryUrgency, ceilT);
        }

        if (jet.position.y < floorPullUpStart) {
          const floorT = THREE.MathUtils.clamp(
            (floorPullUpStart - jet.position.y) / 24,
            0,
            1
          );
          const pullUpTarget = new THREE.Vector3(
            pointToLookAt.x,
            Math.max(pointToLookAt.y, groundY + 55),
            pointToLookAt.z
          );
          pointToLookAt.lerp(pullUpTarget, floorT * 0.9);
          boundaryUrgency = Math.max(boundaryUrgency, floorT);
        }

        const directionToTarget = pointToLookAt.clone().sub(jet.position);
        if (directionToTarget.lengthSq() > 0.0001) {
          directionToTarget.normalize();
          const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(jet.quaternion);
          const rotationAxis = forward.clone().cross(directionToTarget);

          if (rotationAxis.lengthSq() > 0.001) {
            rotationAxis.normalize();
            const targetUp = directionToTarget.clone().cross(rotationAxis).normalize().negate();
            this.tempMatrix.lookAt(pointToLookAt, jet.position, targetUp);
          } else {
            const safeUp =
              Math.abs(directionToTarget.y) > 0.95
                ? new THREE.Vector3(1, 0, 0)
                : new THREE.Vector3(0, 1, 0);
            this.tempMatrix.lookAt(pointToLookAt, jet.position, safeUp);
          }

          this.targetQuaternion.setFromRotationMatrix(this.tempMatrix);

          // 20. Kill-shot hard turn (3x faster) or high-G boundary turnback
          let currentTurnSpeed = TURN_SPEED * (1 + boundaryUrgency * 1.4);
          if (jet.burstState.isKillShot) {
            currentTurnSpeed = Math.max(currentTurnSpeed, TURN_SPEED * 3.0);
          }

          jet.quaternion.slerp(this.targetQuaternion, Math.min(1, delta * currentTurnSpeed));

          // Calculate visual bank angle for realistic fighter jet banking into turns
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(jet.quaternion);
          const turnAngle = right.dot(directionToTarget);
          jet.targetBankAngle = -turnAngle * (jet.burstState.isKillShot ? 1.4 : 0.9);
          jet.bankAngle = THREE.MathUtils.lerp(jet.bankAngle, jet.targetBankAngle, delta * 4.0);
        }

        // 6 & 7. Constant-ish forward flight
        const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(jet.quaternion);
        jet.velocity.lerp(forward.clone().multiplyScalar(JET_SPEED), delta * 2.0);
        jet.previousPosition.copy(jet.position);
        jet.position.add(jet.velocity.clone().multiplyScalar(delta));

        // --- 16-20. FIRING LOGIC ---
        if (jet.aiState === 'attacking' && target) {
          const forwardDir = new THREE.Vector3(0, 0, 1).applyQuaternion(jet.quaternion);
          const dirToTarget = target.position.clone().sub(jet.position).normalize();
          const dotProduct = forwardDir.dot(dirToTarget);
          const isTargetInFront = dotProduct > FIRING_CONE_DOT_PRODUCT;
          const distanceToTarget = jet.position.distanceTo(target.position);

          jet.fireCooldown -= delta;
          if (
            jet.fireCooldown <= 0 &&
            !jet.burstState.active &&
            !jet.missileSalvoState.active &&
            isTargetInFront
          ) {
            if (distanceToTarget > WEAPON_RANGE_THRESHOLD) {
              // 17 & 21-23. Long range: Initiate staggered 3-missile Macross salvo (0.2s separation;
              // preserves single RPG hit roll per salvo and assigns the hit exclusively to the 3rd missile)
              jet.missileSalvoState.active = true;
              jet.missileSalvoState.missilesLeft = MISSILES_PER_SALVO;
              jet.missileSalvoState.salvoIndex = 0;
              jet.missileSalvoState.nextMissileTimer = 0;
              jet.missileSalvoState.targetId = jet.targetId;
              jet.missileSalvoState.salvoWillHit = Math.random() < 0.8;

              this.emitEvent({
                type: 'missile_launch',
                sourceId: jet.id,
                targetId: target.id,
                position: jet.position.clone(),
                team: jet.team,
                message: `${jet.callsign} Fox 2 salvo away on ${target.callsign}`,
                timestamp: Date.now(),
              });

              // 24. TRIGGER FLARES on target
              const targetJet = this.jets.find(
                (j) => j.id === jet.targetId && !j.isDestroyed && !j.isWrecked
              );
              if (targetJet && !targetJet.flareState.deploying) {
                targetJet.flareState.deploying = true;
                targetJet.flareState.flaresLeft = FLARES_TO_DEPLOY;
                targetJet.flareState.nextFlareTimer = 0;
                this.emitEvent({
                  type: 'flare_deployed',
                  sourceId: targetJet.id,
                  position: targetJet.position.clone(),
                  team: targetJet.team,
                  message: `${targetJet.callsign} deployed countermeasures`,
                  timestamp: Date.now(),
                });
              }

              jet.fireCooldown = FIRING_COOLDOWN + (Math.random() - 0.5);
            } else {
              // 17 & 18. Close range: Fire tracers
              jet.burstState.active = true;
              jet.burstState.burstsLeft = BURST_COUNT;
              jet.burstState.tracersLeftInBurst = TRACERS_PER_BURST;
              jet.burstState.nextShotTimer = 0;
              jet.fireCooldown = FIRING_COOLDOWN + (Math.random() - 0.5);

              this.emitEvent({
                type: 'gun_burst',
                sourceId: jet.id,
                targetId: target.id,
                position: jet.position.clone(),
                team: jet.team,
                message: `${jet.callsign} guns firing on ${target.callsign}`,
                timestamp: Date.now(),
              });
            }
          }
        }

        // Burst Tracers Update
        if (jet.burstState.active && target) {
          jet.burstState.nextShotTimer -= delta;
          if (jet.burstState.nextShotTimer <= 0) {
            // Trigger 5-round rotary Vulcan sound at the start of each volley
            if (jet.burstState.tracersLeftInBurst === TRACERS_PER_BURST) {
              this.emitSound({
                kind: 'gun_burst',
                position: jet.position.clone(),
              });
            }

            const fireDirection = new THREE.Vector3(0, 0, 1).applyQuaternion(jet.quaternion);
            fireDirection
              .add(
                new THREE.Vector3(
                  Math.random() - 0.5,
                  Math.random() - 0.5,
                  Math.random() - 0.5
                ).multiplyScalar(0.02)
              )
              .normalize();

            const tracerVelocity = jet.velocity
              .clone()
              .add(fireDirection.multiplyScalar(TRACER_SPEED));
            const tracerQuaternion = new THREE.Quaternion();
            tracerQuaternion.setFromUnitVectors(
              new THREE.Vector3(0, 0, 1),
              tracerVelocity.clone().normalize()
            );

            this.tracers.push({
              id: `t_${jet.id}_${this.nextSeq++}`,
              position: jet.position.clone(),
              velocity: tracerVelocity,
              quaternion: tracerQuaternion,
              life: TRACER_LIFESPAN,
              sourceTeam: jet.team,
            });

            // 20. Kill Shot Execution
            if (jet.burstState.isKillShot) {
              const targetJet = this.jets.find(
                (j) => j.id === jet.targetId && !j.isDestroyed && !j.isWrecked
              );
              if (targetJet) {
                targetJet.isWrecked = true;
                targetJet.destroyedAt = this.simTimeMs;
                targetJet.wreckageAngularVelocity = new THREE.Vector3(
                  (Math.random() - 0.5) * 10,
                  (Math.random() - 0.5) * 5,
                  (Math.random() - 0.5) * 10
                );
                this.spawnExplosion(targetJet.position, 0xff4400, 30);
                this.emitSound({
                  kind: 'explosion',
                  position: targetJet.position.clone(),
                  variant: 'air_kill',
                });
                this.emitEvent({
                  type: 'kill_shot',
                  sourceId: jet.id,
                  targetId: targetJet.id,
                  position: targetJet.position.clone(),
                  team: targetJet.team,
                  message: `${jet.callsign} scored guns kill on ${targetJet.callsign}!`,
                  timestamp: Date.now(),
                });
              }
              jet.burstState.active = false;
              jet.burstState.isKillShot = false;
            }

            if (jet.burstState.active) {
              jet.burstState.tracersLeftInBurst--;
              if (jet.burstState.tracersLeftInBurst <= 0) {
                jet.burstState.burstsLeft--;
                if (jet.burstState.burstsLeft <= 0) {
                  jet.burstState.active = false;
                  jet.burstState.isKillShot = false;
                } else {
                  jet.burstState.tracersLeftInBurst = TRACERS_PER_BURST;
                  jet.burstState.nextShotTimer = TIME_BETWEEN_BURSTS;
                  // 20. Last burst kill shot chance (50%)
                  if (jet.burstState.burstsLeft === 1 && Math.random() < 0.5) {
                    jet.burstState.isKillShot = true;
                  } else {
                    jet.burstState.isKillShot = false;
                  }
                }
              } else {
                jet.burstState.nextShotTimer = TIME_BETWEEN_TRACERS;
              }
            }
          }
        }

        // Staggered Macross Missile Salvo Ripple-Fire (0.2s separation; only 3rd missile hits if rolled)
        if (jet.missileSalvoState.active) {
          jet.missileSalvoState.nextMissileTimer -= delta;
          if (
            jet.missileSalvoState.nextMissileTimer <= 0 &&
            jet.missileSalvoState.missilesLeft > 0
          ) {
            const s = jet.missileSalvoState.salvoIndex;
            const fireForward = new THREE.Vector3(0, 0, 1).applyQuaternion(jet.quaternion);
            const jetRight = new THREE.Vector3(1, 0, 0).applyQuaternion(jet.quaternion);
            const jetUp = new THREE.Vector3(0, 1, 0).applyQuaternion(jet.quaternion);

            // 4 underwing pylon ejection stations: left-inboard (#1), right-inboard (#2), left-outboard (#3), right-outboard (#4)
            const podConfigs: Array<{
              side: number;
              vert: number;
              kickSide: number;
              kickUp: number;
            }> = [
              { side: -1.0, vert: -0.22, kickSide: -0.75, kickUp: -0.45 },
              { side: 1.0, vert: -0.22, kickSide: 0.75, kickUp: -0.45 },
              { side: -1.48, vert: -0.24, kickSide: -1.05, kickUp: 0.25 },
              { side: 1.48, vert: -0.24, kickSide: 1.05, kickUp: 0.25 },
            ];
            const pod = podConfigs[s % podConfigs.length];
            const jitterSide = (Math.random() - 0.5) * 0.35;
            const jitterUp = (Math.random() - 0.5) * 0.35;

            const launchKick = jetRight
              .clone()
              .multiplyScalar(pod.kickSide + jitterSide)
              .addScaledVector(jetUp, pod.kickUp + jitterUp)
              .normalize();

            const initialDir = fireForward
              .clone()
              .multiplyScalar(0.56)
              .addScaledVector(launchKick, 0.83)
              .normalize();

            const finalVelocity = initialDir.clone().multiplyScalar(MISSILE_SPEED);
            const missileQuaternion = new THREE.Quaternion().setFromUnitVectors(
              new THREE.Vector3(0, 0, 1),
              initialDir
            );

            const spawnPos = jet.position
              .clone()
              .addScaledVector(jetRight, pod.side)
              .addScaledVector(jetUp, pod.vert)
              .addScaledVector(fireForward, 0.65);

            const breakSign = s % 2 === 0 ? -1 : 1;
            const breakOffDir = fireForward
              .clone()
              .multiplyScalar(0.42)
              .addScaledVector(jetRight, breakSign * (0.65 + Math.random() * 0.45))
              .addScaledVector(jetUp, (s >= 2 ? -0.35 : 0.45) + (Math.random() - 0.5) * 0.4)
              .normalize();

            // If the RPG salvo rolled a hit, ONLY the final (4th) missile detonates on target
            const isKiller =
              jet.missileSalvoState.salvoWillHit && s === MISSILES_PER_SALVO - 1;

            this.missiles.push({
              id: `m_${jet.id}_${s}_${this.nextSeq++}`,
              position: spawnPos,
              velocity: finalVelocity,
              quaternion: missileQuaternion,
              life: MISSILE_LIFESPAN + (isKiller ? 0.55 : 0.0),
              maxLife: MISSILE_LIFESPAN + (isKiller ? 0.55 : 0.0),
              age: 0,
              targetId: jet.missileSalvoState.targetId,
              sourceId: jet.id,
              sourceTeam: jet.team,
              willDetonate: isKiller,
              launchKick,
              weavePhase: Math.random() * Math.PI * 2 + s * 2.1,
              weaveFreq: 5.8 + Math.random() * 3.4,
              weaveAmp: isKiller ? 0.72 + Math.random() * 0.24 : 0.92 + Math.random() * 0.34,
              breakOffDir,
              lostLock: false,
            });

            this.emitSound({
              kind: 'missile_launch',
              position: spawnPos.clone(),
              salvoSlot: s,
            });

            jet.missileSalvoState.missilesLeft--;
            jet.missileSalvoState.salvoIndex++;
            if (jet.missileSalvoState.missilesLeft <= 0) {
              jet.missileSalvoState.active = false;
            } else {
              jet.missileSalvoState.nextMissileTimer = TIME_BETWEEN_SALVO_MISSILES;
            }
          }
        }

        // --- 24-25. FLARE DEPLOYMENT ---
        if (jet.flareState.deploying) {
          jet.flareState.nextFlareTimer -= delta;
          if (jet.flareState.nextFlareTimer <= 0 && jet.flareState.flaresLeft > 0) {
            const right = new THREE.Vector3(1, 0, 0).applyQuaternion(jet.quaternion);
            const back = new THREE.Vector3(0, 0, -1).applyQuaternion(jet.quaternion);

            // Left flare
            const leftVel = right
              .clone()
              .negate()
              .add(back.clone().multiplyScalar(0.5))
              .normalize()
              .multiplyScalar(FLARE_EJECTION_SPEED);
            const leftPos = jet.position
              .clone()
              .add(right.clone().negate().multiplyScalar(FLARE_WING_OFFSET));
            this.flares.push({
              id: `f_${jet.id}_${this.nextSeq++}_l`,
              position: leftPos,
              velocity: leftVel,
              life: FLARE_LIFESPAN,
            });

            // Right flare
            const rightVel = right
              .clone()
              .add(back.clone().multiplyScalar(0.5))
              .normalize()
              .multiplyScalar(FLARE_EJECTION_SPEED);
            const rightPos = jet.position
              .clone()
              .add(right.clone().multiplyScalar(FLARE_WING_OFFSET));
            this.flares.push({
              id: `f_${jet.id}_${this.nextSeq++}_r`,
              position: rightPos,
              velocity: rightVel,
              life: FLARE_LIFESPAN,
            });

            this.emitSound({
              kind: 'flare_pop',
              position: jet.position.clone(),
            });

            jet.flareState.flaresLeft -= 2;
            if (jet.flareState.flaresLeft <= 0) {
              jet.flareState.deploying = false;
            } else {
              jet.flareState.nextFlareTimer = TIME_BETWEEN_FLARE_PAIRS;
            }
          }
        }

        // 2. Continuous airspace envelope guard (no teleportation, no ping-ponging, never underground)
        const maxEnvelopeRadius = WORLD_RADIUS;
        const postMoveDist = jet.position.length();
        const postGroundY = GROUND_BASE_Y + calculateTerrainHeight(jet.position.x, jet.position.z);

        if (postMoveDist > maxEnvelopeRadius) {
          const radialOut = jet.position.clone().divideScalar(postMoveDist);
          jet.position.copy(radialOut).multiplyScalar(maxEnvelopeRadius - 0.25);

          // Ensure radial clamping can never push a living jet below the terrain floor
          if (jet.position.y < postGroundY + GROUND_COLLISION_OFFSET + 4.0) {
            jet.position.y = postGroundY + GROUND_COLLISION_OFFSET + 4.0;
          }

          // Smoothly redirect any remaining outward radial velocity component back inside the sphere
          const outwardSpeed = jet.velocity.dot(radialOut);
          if (outwardSpeed > 0) {
            jet.velocity.addScaledVector(radialOut, -outwardSpeed * 1.25);
            if (jet.velocity.lengthSq() > 0.01) {
              jet.velocity.normalize().multiplyScalar(JET_SPEED);
            }
          }
        }

        // Hard upper ceiling clamp (prevents vertical climb punch-through without ever wrapping under floor)
        const hardCeilingY = WORLD_RADIUS - 4;
        if (jet.position.y > hardCeilingY) {
          jet.position.y = hardCeilingY;
          if (jet.velocity.y > 0) {
            jet.velocity.y = -Math.abs(jet.velocity.y) * 0.25;
            if (jet.velocity.lengthSq() < 1.0) {
              jet.velocity.set(JET_SPEED, -4, 0);
            }
            jet.velocity.normalize().multiplyScalar(JET_SPEED);
          }
        }
      } catch (e) {
        // 35. Per-jet fault isolation
        console.error(`--- JET UPDATE ERROR [${jet.id}] ---`, e);
        jet.isDestroyed = true;
        jet.destroyedAt = this.simTimeMs;
      }
    }

    // --- 19. Update Tracers ---
    this.tracers = this.tracers
      .map((t) => ({
        ...t,
        position: t.position.clone().add(t.velocity.clone().multiplyScalar(delta)),
        life: t.life - delta,
      }))
      .filter((t) => t.life > 0);

    // --- 25. Update Flares ---
    this.flares = this.flares
      .map((f) => {
        const newVelocity = f.velocity.clone();
        newVelocity.y -= 9.8 * delta; // Gravity
        newVelocity.multiplyScalar(1 - delta * FLARE_DRAG); // Drag
        return {
          ...f,
          position: f.position.clone().add(newVelocity.clone().multiplyScalar(delta)),
          velocity: newVelocity,
          life: f.life - delta,
        };
      })
      .filter((f) => f.life > 0);

    // --- 21. Update Missiles (Macross "Itano Circus" Disturbed Guidance + RPG Hit/Miss Paradigm) ---
    const worldUpRef = new THREE.Vector3(0, 1, 0);
    const altUpRef = new THREE.Vector3(1, 0, 0);

    this.missiles = this.missiles
      .map((m) => {
        const nextAge = m.age + delta;
        const nextLife = m.life - delta;
        let targetId = m.targetId;
        let lostLock = m.lostLock;

        const currentDir = m.velocity.clone().normalize();
        const currentTarget =
          !lostLock && targetId
            ? this.jets.find((j) => j.id === targetId && !j.isWrecked && !j.isDestroyed)
            : undefined;

        // If target was already destroyed by another missile in the salvo, break off smoothly
        if (!currentTarget && targetId) {
          targetId = null;
          lostLock = true;
        }

        let desiredDirection = currentDir.clone();
        let effectiveTurnSpeed = MISSILE_TURN_SPEED;
        let effectiveSpeed = MISSILE_SPEED;

        if (currentTarget) {
          const toTarget = currentTarget.position.clone().sub(m.position);
          const distToTarget = Math.max(0.001, toTarget.length());
          const losDir = toTarget.clone().divideScalar(distToTarget);

          // Non-detonating RPG misses break lock near the target/flares and peel away dramatically
          if (!m.willDetonate && (distToTarget < 21.0 || (nextAge > 2.25 && distToTarget < 34.0))) {
            lostLock = true;
            targetId = null;
            // Lock a sweeping escape vector perpendicular/past current heading so it whips past the target
            const escapeVel = currentDir
              .clone()
              .multiplyScalar(0.65)
              .addScaledVector(m.breakOffDir, 0.55)
              .normalize();
            m.breakOffDir.copy(escapeVel);
          } else {
            // Smooth lead taper: full lead at long range, dead-center lock in terminal phase
            const leadFactor = m.willDetonate
              ? THREE.MathUtils.clamp((distToTarget - 10.0) / 36.0, 0.0, 1.0)
              : 0.75;
            const targetForward = new THREE.Vector3(0, 0, 1).applyQuaternion(
              currentTarget.quaternion
            );
            const aimPoint = currentTarget.position
              .clone()
              .addScaledVector(targetForward, LEAD_TARGET_DISTANCE * leadFactor);

            const aimDir = aimPoint.sub(m.position).normalize();

            // Stable orthonormal basis perpendicular to the missile-to-target line of sight
            const refAxis = Math.abs(losDir.y) > 0.9 ? altUpRef : worldUpRef;
            const perpA = new THREE.Vector3().crossVectors(losDir, refAxis).normalize();
            const perpB = new THREE.Vector3().crossVectors(losDir, perpA).normalize();

            // Asymmetric dual-harmonic Macross corkscrew / whip weave
            const phase = nextAge * m.weaveFreq + m.weavePhase;
            const wx = Math.cos(phase) + 0.45 * Math.sin(phase * 2.13 + m.weavePhase);
            const wy = Math.sin(phase * 1.29 + 0.7) + 0.4 * Math.cos(phase * 1.87 - m.weavePhase);

            // Launch flare-out envelope (0..0.34s lets the missile arc dramatically off the wing pod)
            const launchRamp = THREE.MathUtils.smoothstep(nextAge, 0.04, 0.34);

            // Distance & life convergence envelope:
            // - RPG hits (willDetonate=true) carve wild loops at range, then tighten cleanly into impact
            // - RPG misses (willDetonate=false) stay wild and aim slightly off-center before breaking lock
            let weaveEnv: number;
            if (m.willDetonate) {
              const distEnv = THREE.MathUtils.clamp((distToTarget - 14.0) / 48.0, 0.0, 1.0);
              const timeSafetyEnv = THREE.MathUtils.clamp((nextLife - 0.85) / 1.1, 0.0, 1.0);
              weaveEnv = distEnv * timeSafetyEnv * launchRamp;
            } else {
              weaveEnv = (0.55 + 0.45 * THREE.MathUtils.clamp(distToTarget / 50.0, 0.0, 1.0)) * launchRamp;
            }

            // Combine homing vector + early pod kick + dramatic 3D corkscrew perturbation
            const kickCarry = (1.0 - launchRamp) * 0.72;
            desiredDirection
              .copy(aimDir)
              .addScaledVector(m.launchKick, kickCarry)
              .addScaledVector(perpA, wx * m.weaveAmp * weaveEnv * 0.62)
              .addScaledVector(perpB, wy * m.weaveAmp * weaveEnv * 0.62);

            if (!m.willDetonate) {
              // Subtle near-miss bias so decoy missiles scream close past the target's wings
              desiredDirection.addScaledVector(m.breakOffDir, 0.24 * launchRamp);
            }
            desiredDirection.normalize();

            if (m.willDetonate) {
              // Ramp agility & speed in terminal phase so RPG hits reliably close distance after weaving
              const terminalFactor = 1.0 - THREE.MathUtils.clamp((distToTarget - 10.0) / 52.0, 0.0, 1.0);
              const urgencyFactor = 1.0 - THREE.MathUtils.clamp((nextLife - 0.8) / 1.4, 0.0, 1.0);
              const boost = Math.max(terminalFactor, urgencyFactor);
              effectiveTurnSpeed = THREE.MathUtils.lerp(5.8, 15.0, boost);
              effectiveSpeed = THREE.MathUtils.lerp(MISSILE_SPEED, MISSILE_SPEED * 1.24, boost);
            } else {
              effectiveTurnSpeed = 5.4;
              effectiveSpeed = MISSILE_SPEED * 1.04;
            }
          }
        }

        if (lostLock || !currentTarget) {
          // Missed / decoy missile curves gently into its break-off trajectory then streaks straight
          const breakCurve = THREE.MathUtils.clamp(nextLife / Math.max(0.1, m.maxLife), 0.0, 1.0);
          desiredDirection
            .copy(currentDir)
            .lerp(m.breakOffDir, 0.45 * breakCurve)
            .normalize();
          effectiveTurnSpeed = 2.6;
          effectiveSpeed = MISSILE_SPEED * 1.06;
        }

        const steerAlpha = Math.min(1.0, delta * effectiveTurnSpeed);
        const newDir = currentDir.lerp(desiredDirection, steerAlpha).normalize();
        const newVelocity = newDir.clone().multiplyScalar(effectiveSpeed);
        const newPosition = m.position.clone().addScaledVector(newVelocity, delta);

        // End missile path cleanly on terrain/ocean impact instead of bouncing
        const surfaceY = GROUND_BASE_Y + calculateTerrainHeight(newPosition.x, newPosition.z);
        if (newPosition.y <= surfaceY + 0.8) {
          const impactPos = newPosition.clone();
          impactPos.y = surfaceY + 0.5;
          this.spawnExplosion(impactPos, 0xff6611, 22);
          this.emitSound({
            kind: 'explosion',
            position: impactPos.clone(),
            variant: 'missile_impact',
          });
          return {
            ...m,
            position: impactPos,
            velocity: newVelocity,
            quaternion: m.quaternion,
            life: 0,
            age: nextAge,
            targetId: null,
            lostLock: true,
          };
        }

        const newQuaternion = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          newVelocity.clone().normalize()
        );

        return {
          ...m,
          position: newPosition,
          velocity: newVelocity,
          quaternion: newQuaternion,
          life: nextLife,
          age: nextAge,
          targetId,
          lostLock,
        };
      })
      .filter((m) => m.life > 0);

    // Update Explosions & Shockwaves
    this.explosions = this.explosions
      .map((p) => {
        p.position.addScaledVector(p.velocity, delta);
        if (p.kind === 'smoke') {
          p.velocity.multiplyScalar(Math.max(0, 1 - delta * 2.1));
          p.velocity.y += 1.6 * delta; // Thermal buoyancy lifts billowing smoke
        } else if (p.kind === 'spark') {
          p.velocity.multiplyScalar(Math.max(0, 1 - delta * 0.85));
          p.velocity.y -= 6.5 * delta; // Glowing sparks arc downward
        } else {
          // Core & fire plumes expand explosively then brake into a tight glowing fireball
          p.velocity.multiplyScalar(Math.max(0, 1 - delta * 2.7));
          p.velocity.y += 0.6 * delta;
        }
        p.life -= delta;
        return p;
      })
      .filter((p) => p.life > 0);

    this.shockwaves = this.shockwaves
      .map((sw) => {
        sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, delta * 5.8);
        sw.opacity -= delta * 1.25;
        return sw;
      })
      .filter((sw) => sw.opacity > 0 && sw.radius < sw.maxRadius);

    return {
      jets: this.jets,
      tracers: this.tracers,
      missiles: this.missiles,
      flares: this.flares,
      barycenter: this.orangeBarycenter,
    };
  }
}
