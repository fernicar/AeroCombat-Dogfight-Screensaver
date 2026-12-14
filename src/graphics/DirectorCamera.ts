import * as THREE from 'three';
import {
  GROUND_BASE_Y,
  WORLD_RADIUS,
  calculateTerrainHeight,
} from '../simulation/constants';
import { BattleEntity, CombatEvent, MissileState } from '../simulation/types';

export type DirectorShotStyle = 'back-chase' | 'reverse-target' | 'wreck-fall';

export interface DirectorFrameResult {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  fov: number;
  style: DirectorShotStyle;
  chaserId: string | null;
  targetId: string | null;
  wreckId: string | null;
  didCut: boolean;
}

interface EngagementCandidate {
  chaser: BattleEntity;
  target: BattleEntity;
  score: number;
  isUrgentEvent: boolean;
  shouldReverse: boolean;
  dist: number;
}

/**
 * Director's View Camera Controller:
 * - Anticipates imminent scripted combat events (gun lineups, missile salvos, flare pops)
 *   and swaps onto the active chaser/target duel.
 * - Uses projective corner-framing geometry to keep the foreground aircraft pushed toward
 *   a lower corner (slightly out of frame) while pinning the opposing aircraft in the
 *   opposite upper quadrant — both from behind the chaser ('back-chase') and from ahead
 *   of the target looking back ('reverse-target').
 * - When a tracked aircraft (or sudden kill) becomes wrecked, follows part of the burning
 *   fall (and terrain impact if imminent) before cutting to the next engagement.
 */
export class DirectorCameraController {
  private style: DirectorShotStyle = 'back-chase';
  private chaserId: string | null = null;
  private targetId: string | null = null;
  private wreckId: string | null = null;
  private cornerSign: -1 | 1 = -1;

  private shotElapsed = 0;
  private shotMinHold = 1.65;
  private shotMaxHold = 4.6;
  private reverseFlipDone = false;

  private wreckFallElapsed = 0;
  private wreckImpacted = false;
  private wreckImpactElapsed = 0;
  private wreckOrbitSign: -1 | 1 = 1;
  private wreckContinuousStart = false;
  private wreckInitialAngle = 0.45;
  private wreckInitialRadius = 17.5;
  private wreckInitialHeight = 5.5;
  private lastKnownWreckPos = new THREE.Vector3();
  private readonly retiredWreckIds = new Set<string>();

  private lastProcessedEvent: CombatEvent | null = null;
  private lastProcessedEventTimestamp = 0;
  private hasInitializedPose = false;
  private prevWorldChaserPos = new THREE.Vector3();
  private hasPrevWorldChaserPos = false;

  private smoothedPos = new THREE.Vector3();
  private smoothedQuat = new THREE.Quaternion();
  private smoothedFov = 58;
  private prevShotRight = new THREE.Vector3(1, 0, 0);
  private hasPrevShotRight = false;

  // Mini explosion camera shake (applied to output only so tracking state stays clean)
  private shakeTimeRemaining = 0;
  private shakeDuration = 0.42;
  private shakeAmplitude = 0;
  private shakePhase = 0;
  private readonly outputPos = new THREE.Vector3();
  private readonly outputQuat = new THREE.Quaternion();

  // Reusable scratch math objects (zero hot-loop heap churn)
  private readonly tmpDiff = new THREE.Vector3();
  private readonly tmpLineDir = new THREE.Vector3();
  private readonly tmpChaserFwd = new THREE.Vector3();
  private readonly tmpTargetFwd = new THREE.Vector3();
  private readonly tmpFgUp = new THREE.Vector3();
  private readonly tmpRefUp = new THREE.Vector3();
  private readonly tmpRw = new THREE.Vector3();
  private readonly tmpUw = new THREE.Vector3();
  private readonly tmpBw = new THREE.Vector3();
  private readonly tmpU1 = new THREE.Vector3();
  private readonly tmpU2 = new THREE.Vector3();
  private readonly tmpVCam = new THREE.Vector3();
  private readonly tmpFc = new THREE.Vector3();
  private readonly tmpRc = new THREE.Vector3();
  private readonly tmpUc = new THREE.Vector3();
  private readonly tmpBc = new THREE.Vector3();
  private readonly tmpCamRight = new THREE.Vector3();
  private readonly tmpCamUp = new THREE.Vector3();
  private readonly tmpCamFwd = new THREE.Vector3();
  private readonly tmpCamBack = new THREE.Vector3();
  private readonly tmpPFg = new THREE.Vector3();
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpLookAt = new THREE.Vector3();
  private readonly tmpTargetQuat = new THREE.Quaternion();
  private readonly tmpBasisMat = new THREE.Matrix4();
  private readonly tmpLookMat = new THREE.Matrix4();
  private readonly tmpCurFwd = new THREE.Vector3();
  private readonly tmpCurUp = new THREE.Vector3();
  private readonly tmpTgtFwd = new THREE.Vector3();
  private readonly tmpTgtUp = new THREE.Vector3();
  private readonly tmpAimedFwd = new THREE.Vector3();
  private readonly tmpAlignRight = new THREE.Vector3();
  private readonly tmpAlignUp = new THREE.Vector3();
  private readonly tmpAlignBack = new THREE.Vector3();
  private readonly tmpSwingQuat = new THREE.Quaternion();
  private readonly tmpPartialSwing = new THREE.Quaternion();
  private readonly tmpAimedQuat = new THREE.Quaternion();
  private readonly tmpRollTargetQuat = new THREE.Quaternion();
  private readonly tmpShakeEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpShakeQuat = new THREE.Quaternion();
  private readonly tmpShakeRight = new THREE.Vector3();
  private readonly tmpShakeUp = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly fallbackUp = new THREE.Vector3(1, 0, 0);
  private readonly zFwd = new THREE.Vector3(0, 0, 1);
  private readonly yUp = new THREE.Vector3(0, 1, 0);

  public reset(): void {
    this.style = 'back-chase';
    this.chaserId = null;
    this.targetId = null;
    this.wreckId = null;
    this.shotElapsed = 0;
    this.reverseFlipDone = false;
    this.wreckFallElapsed = 0;
    this.wreckImpacted = false;
    this.wreckImpactElapsed = 0;
    this.wreckContinuousStart = false;
    this.lastKnownWreckPos.set(0, 0, 0);
    this.retiredWreckIds.clear();
    this.lastProcessedEvent = null;
    this.lastProcessedEventTimestamp = 0;
    this.hasInitializedPose = false;
    this.hasPrevWorldChaserPos = false;
    this.hasPrevShotRight = false;
    this.shakeTimeRemaining = 0;
    this.shakeAmplitude = 0;
    this.smoothedFov = 58;
  }

  public update(
    jets: BattleEntity[],
    missiles: MissileState[],
    events: CombatEvent[],
    dt: number,
    aspect: number,
    zoom: number,
    forceSnap: boolean = false
  ): DirectorFrameResult | null {
    const safeDt = Math.max(0.001, Math.min(dt, 0.1));
    const safeAspect = Math.max(0.5, Math.min(aspect || 16 / 9, 3.0));
    const safeZoom = Math.max(0.35, Math.min(zoom || 1.0, 2.8));

    if (forceSnap) {
      this.hasInitializedPose = false;
    }

    const jetById = new Map<string, BattleEntity>();
    for (const j of jets) jetById.set(j.id, j);

    // Collect brand-new combat events emitted since the previous update
    const freshEvents: CombatEvent[] = [];
    for (const ev of events) {
      if (
        ev === this.lastProcessedEvent ||
        ev.timestamp < this.lastProcessedEventTimestamp
      ) {
        break;
      }
      freshEvents.push(ev);
    }
    if (events.length > 0) {
      this.lastProcessedEvent = events[0];
      this.lastProcessedEventTimestamp = Math.max(
        this.lastProcessedEventTimestamp,
        events[0].timestamp
      );
    }

    // Clear retired status once a jet has respawned cleanly into active flight
    for (const j of jets) {
      if (!j.isWrecked && !j.isDestroyed) {
        this.retiredWreckIds.delete(j.id);
      }
    }
    for (const ev of freshEvents) {
      if (ev.type === 'respawn' && ev.sourceId) {
        this.retiredWreckIds.delete(ev.sourceId);
      }
    }

    let didCut = false;

    // 1. Check for kill / wreckage triggers!
    if (this.style !== 'wreck-fall') {
      // Did our currently watched target (or chaser) just get wrecked?
      // Continue seamlessly from the active chase into the explosion and fall (no sudden cut!).
      const trackedTarget = this.targetId ? jetById.get(this.targetId) : undefined;
      const trackedChaser = this.chaserId ? jetById.get(this.chaserId) : undefined;

      if (
        trackedTarget &&
        trackedTarget.isWrecked &&
        !this.retiredWreckIds.has(trackedTarget.id)
      ) {
        this.enterWreckFall(trackedTarget, false);
      } else if (
        trackedChaser &&
        trackedChaser.isWrecked &&
        !this.retiredWreckIds.has(trackedChaser.id)
      ) {
        this.enterWreckFall(trackedChaser, false);
      } else {
        // Only cut to brand-new airborne kills (never post-fall terrain impact events)
        const killEv = freshEvents.find(
          (e) =>
            (e.type === 'kill_shot' || e.type === 'destroyed') &&
            Boolean(e.targetId)
        );
        if (killEv && killEv.targetId) {
          const killedJet = jetById.get(killEv.targetId);
          if (
            killedJet &&
            killedJet.isWrecked &&
            !killedJet.isDestroyed &&
            !this.retiredWreckIds.has(killedJet.id)
          ) {
            this.enterWreckFall(killedJet, true);
            didCut = true;
          }
        }
      }
    }

    // 2. Wreck-fall shot progression & release after seeing part of the fall
    if (this.style === 'wreck-fall') {
      const wreck = this.wreckId ? jetById.get(this.wreckId) : undefined;
      if (!wreck || (!wreck.isWrecked && !wreck.isDestroyed)) {
        // Respawned or missing -> cut straight to next engagement
        if (this.wreckId) {
          this.retiredWreckIds.add(this.wreckId);
        }
        this.wreckId = null;
        this.style = 'back-chase';
        this.chaserId = null;
        this.targetId = null;
        didCut = true;
      } else {
        this.wreckFallElapsed += safeDt;
        if (!wreck.isDestroyed) {
          this.lastKnownWreckPos.copy(wreck.position);
        } else {
          if (!this.wreckImpacted) {
            this.wreckImpacted = true;
            this.wreckImpactElapsed = 0;
            this.lastKnownWreckPos.copy(wreck.position);
          }
          this.wreckImpactElapsed += safeDt;
        }

        // Determine if we've shown enough of the fall / impact aftermath to transition
        let readyToTransition = false;
        const hasUrgentNextAction = freshEvents.some(
          (e) =>
            (e.type === 'kill_shot' ||
              e.type === 'missile_launch' ||
              e.type === 'gun_burst') &&
            e.sourceId !== wreck.id &&
            e.targetId !== wreck.id
        );

        if (this.wreckImpacted) {
          const minAftermath = hasUrgentNextAction ? 0.55 : 0.95;
          if (this.wreckImpactElapsed >= minAftermath) {
            readyToTransition = true;
          }
        } else {
          const groundY =
            GROUND_BASE_Y +
            calculateTerrainHeight(wreck.position.x, wreck.position.z);
          const heightAboveGround = wreck.position.y - groundY;
          const imminentImpact = heightAboveGround < 34 && wreck.velocity.y < -20;

          if (
            this.wreckFallElapsed >= 1.65 &&
            heightAboveGround > 42 &&
            hasUrgentNextAction
          ) {
            readyToTransition = true;
          } else if (this.wreckFallElapsed >= 2.65) {
            if (!imminentImpact || this.wreckFallElapsed >= 4.4) {
              readyToTransition = true;
            }
          }
        }

        if (readyToTransition) {
          // Retire this wreck so its eventual terrain impact never cuts the camera back
          this.retiredWreckIds.add(wreck.id);
          this.wreckId = null;
          this.style = 'back-chase';
          this.chaserId = null;
          this.targetId = null;
          // Fall through to engagement selection with a crisp cut
          didCut = true;
        }
      }
    }

    // 3. Active duel selection & anticipation cuts
    if (this.style !== 'wreck-fall') {
      this.shotElapsed += safeDt;

      const curChaser = this.chaserId ? jetById.get(this.chaserId) : undefined;
      const curTarget = this.targetId ? jetById.get(this.targetId) : undefined;
      const currentPairValid =
        !!curChaser &&
        !!curTarget &&
        !curChaser.isDestroyed &&
        !curChaser.isWrecked &&
        !curTarget.isDestroyed &&
        !curTarget.isWrecked;

      const best = this.pickBestEngagement(jets, missiles, freshEvents);

      if (!currentPairValid) {
        if (best) {
          this.switchToEngagement(best, true);
          didCut = true;
        }
      } else if (best) {
        const samePair =
          best.chaser.id === this.chaserId && best.target.id === this.targetId;

        // Mid-shot reverse-angle cut when flares pop or missile closes on target!
        if (
          samePair &&
          !this.reverseFlipDone &&
          this.style === 'back-chase' &&
          this.shotElapsed >= 1.15 &&
          best.shouldReverse
        ) {
          this.style = 'reverse-target';
          this.cornerSign = this.cornerSign === -1 ? 1 : -1;
          this.reverseFlipDone = true;
          this.hasInitializedPose = false;
          didCut = true;
        } else if (!samePair) {
          const urgentPreempt =
            best.isUrgentEvent && this.shotElapsed >= 1.05 && best.score > 110;
          const expiredShot = this.shotElapsed >= this.shotMaxHold;
          const staleLongShot =
            this.shotElapsed >= this.shotMinHold && best.score > 95;

          if (urgentPreempt || expiredShot || staleLongShot) {
            this.switchToEngagement(best, true);
            didCut = true;
          }
        } else if (this.shotElapsed >= this.shotMaxHold + 1.2) {
          // Rotate to another active duel if one is underway, otherwise flip camera angle on the current pair
          const alternate = this.pickBestEngagement(
            jets,
            missiles,
            freshEvents,
            `${this.chaserId}->${this.targetId}`
          );
          if (alternate && alternate.score > 55) {
            this.switchToEngagement(alternate, true);
          } else {
            this.style =
              this.style === 'back-chase' ? 'reverse-target' : 'back-chase';
            this.cornerSign = this.cornerSign === -1 ? 1 : -1;
            this.shotElapsed = 0;
            this.reverseFlipDone = true;
            this.hasInitializedPose = false;
          }
          didCut = true;
        }
      }
    }

    // 4. Compute desired camera pose for active shot style
    let desiredFov = 58;
    let poseValid = false;

    if (didCut || !this.hasInitializedPose) {
      this.hasPrevShotRight = false;
    }

    if (this.style === 'wreck-fall') {
      this.hasPrevShotRight = false;
      const wreck = this.wreckId ? jetById.get(this.wreckId) : undefined;
      if (wreck) {
        desiredFov = 60;
        poseValid = this.computeWreckFallPose(
          wreck,
          safeZoom,
          this.tmpTargetPos,
          this.tmpTargetQuat
        );
      }
    } else {
      const chaser = this.chaserId ? jetById.get(this.chaserId) : undefined;
      const target = this.targetId ? jetById.get(this.targetId) : undefined;
      if (chaser && target) {
        const fgJet = this.style === 'back-chase' ? chaser : target;
        const bgJet = this.style === 'back-chase' ? target : chaser;
        const sep = chaser.position.distanceTo(target.position);
        // Gently tighten FOV on long-range missile chases so distant target remains legible
        desiredFov = THREE.MathUtils.clamp(
          59 - THREE.MathUtils.clamp((sep - 45) / 65, 0, 1) * 7.5,
          50,
          60
        );
        poseValid = this.computeCornerFramedPose(
          fgJet,
          bgJet,
          this.style,
          this.cornerSign,
          desiredFov,
          safeAspect,
          safeZoom,
          this.tmpTargetPos,
          this.tmpTargetQuat
        );
      }
    }

    if (!poseValid) {
      // Fallback gracefully onto any active jet if all jets happen to be respawning
      const fallbackJet =
        jets.find((j) => !j.isDestroyed && !j.isWrecked) || jets[0];
      if (!fallbackJet) return null;

      this.tmpChaserFwd.copy(this.zFwd).applyQuaternion(fallbackJet.quaternion);
      this.tmpTargetPos
        .copy(fallbackJet.position)
        .addScaledVector(this.tmpChaserFwd, -15 * safeZoom)
        .addScaledVector(this.worldUp, 4.5 * safeZoom);
      this.clampCameraAboveTerrain(this.tmpTargetPos);
      this.tmpLookAt
        .copy(fallbackJet.position)
        .addScaledVector(this.tmpChaserFwd, 20);
      this.tmpLookMat.lookAt(this.tmpTargetPos, this.tmpLookAt, this.worldUp);
      this.tmpTargetQuat.setFromRotationMatrix(this.tmpLookMat);
      desiredFov = 60;
    }

    // 5. Smooth motion within a shot, crisp cut on shot transitions or world jumps
    const jumpDist = this.hasInitializedPose
      ? this.smoothedPos.distanceTo(this.tmpTargetPos)
      : Infinity;
    const fgRefPos =
      this.style === 'wreck-fall'
        ? this.lastKnownWreckPos
        : (this.chaserId ? jetById.get(this.chaserId)?.position : undefined) ||
          this.tmpTargetPos;
    const subjectJumped =
      this.hasPrevWorldChaserPos &&
      fgRefPos.distanceTo(this.prevWorldChaserPos) > WORLD_RADIUS * 0.6;
    this.prevWorldChaserPos.copy(fgRefPos);
    this.hasPrevWorldChaserPos = true;

    if (!this.hasInitializedPose || didCut || subjectJumped || jumpDist > WORLD_RADIUS * 0.7) {
      this.smoothedPos.copy(this.tmpTargetPos);
      this.smoothedQuat.copy(this.tmpTargetQuat);
      this.smoothedFov = desiredFov;
      this.hasInitializedPose = true;
    } else {
      const posRate =
        this.style === 'wreck-fall'
          ? this.wreckContinuousStart && this.wreckFallElapsed < 1.1
            ? 8.5
            : 6.0
          : 9.5;
      // Keep side-to-side (yaw) and up/down (pitch) responsive while damping roll/tilt strongly
      const aimRate =
        this.style === 'wreck-fall'
          ? this.wreckContinuousStart && this.wreckFallElapsed < 1.1
            ? 7.2
            : 6.2
          : 9.5;
      const tiltRate = this.style === 'wreck-fall' ? 2.4 : 1.65;

      const posAlpha = 1 - Math.exp(-posRate * safeDt);
      const aimAlpha = 1 - Math.exp(-aimRate * safeDt);
      const tiltAlpha = 1 - Math.exp(-tiltRate * safeDt);
      const fovAlpha = 1 - Math.exp(-4.5 * safeDt);

      this.smoothedPos.lerp(this.tmpTargetPos, posAlpha);
      this.smoothedFov = THREE.MathUtils.lerp(this.smoothedFov, desiredFov, fovAlpha);

      // Step A: Aim swing (pure shortest-arc yaw/pitch toward target forward, zero sudden roll)
      this.tmpCurFwd.set(0, 0, -1).applyQuaternion(this.smoothedQuat).normalize();
      this.tmpTgtFwd.set(0, 0, -1).applyQuaternion(this.tmpTargetQuat).normalize();
      this.tmpTgtUp.set(0, 1, 0).applyQuaternion(this.tmpTargetQuat).normalize();

      const fwdDot = THREE.MathUtils.clamp(this.tmpCurFwd.dot(this.tmpTgtFwd), -1, 1);
      if (fwdDot > 0.999999) {
        this.tmpAimedQuat.copy(this.smoothedQuat);
        this.tmpAimedFwd.copy(this.tmpCurFwd);
      } else if (fwdDot < -0.99999) {
        this.tmpCurUp.set(0, 1, 0).applyQuaternion(this.smoothedQuat).normalize();
        this.tmpSwingQuat.setFromAxisAngle(this.tmpCurUp, Math.PI * aimAlpha);
        this.tmpAimedQuat.copy(this.tmpSwingQuat).multiply(this.smoothedQuat).normalize();
        this.tmpAimedFwd.set(0, 0, -1).applyQuaternion(this.tmpAimedQuat).normalize();
      } else {
        this.tmpSwingQuat.setFromUnitVectors(this.tmpCurFwd, this.tmpTgtFwd);
        this.tmpPartialSwing.identity().slerp(this.tmpSwingQuat, aimAlpha);
        this.tmpAimedQuat.copy(this.tmpPartialSwing).multiply(this.smoothedQuat).normalize();
        this.tmpAimedFwd.set(0, 0, -1).applyQuaternion(this.tmpAimedQuat).normalize();
      }

      // Step B: Damped + rate-limited roll/tilt around the aimed forward axis
      // (caps roll speed so zenith pass-throughs or sharp target banks never whip the horizon)
      this.tmpAlignRight.crossVectors(this.tmpAimedFwd, this.tmpTgtUp);
      if (this.tmpAlignRight.lengthSq() < 0.0005) {
        this.tmpCurUp.set(0, 1, 0).applyQuaternion(this.tmpAimedQuat);
        this.tmpAlignRight.crossVectors(this.tmpAimedFwd, this.tmpCurUp);
        if (this.tmpAlignRight.lengthSq() < 0.0005) {
          this.tmpAlignRight.crossVectors(this.tmpAimedFwd, this.fallbackUp);
        }
      }
      this.tmpAlignRight.normalize();
      this.tmpAlignUp.crossVectors(this.tmpAlignRight, this.tmpAimedFwd).normalize();
      this.tmpAlignBack.copy(this.tmpAimedFwd).negate();
      this.tmpBasisMat.makeBasis(
        this.tmpAlignRight,
        this.tmpAlignUp,
        this.tmpAlignBack
      );
      this.tmpRollTargetQuat.setFromRotationMatrix(this.tmpBasisMat);

      this.tmpCurUp.set(0, 1, 0).applyQuaternion(this.tmpAimedQuat).normalize();
      const rollAngle = Math.acos(
        THREE.MathUtils.clamp(this.tmpCurUp.dot(this.tmpAlignUp), -1, 1)
      );
      const maxRollStep =
        THREE.MathUtils.degToRad(this.style === 'wreck-fall' ? 55 : 28) * safeDt;
      const clampedTiltAlpha =
        rollAngle > 1e-4
          ? Math.min(tiltAlpha, maxRollStep / rollAngle)
          : tiltAlpha;

      this.smoothedQuat
        .copy(this.tmpAimedQuat)
        .slerp(this.tmpRollTargetQuat, clampedTiltAlpha)
        .normalize();
    }

    // Final terrain safety floor on clean smoothed pose
    this.clampCameraAboveTerrain(this.smoothedPos);

    // 6. Trigger mini camera shake on explosions in or near the active shot
    if (!forceSnap) {
      for (const ev of freshEvents) {
        if (ev.type === 'destroyed' || ev.type === 'kill_shot') {
          const isTrackedSubject =
            (ev.targetId &&
              (ev.targetId === this.wreckId ||
                ev.targetId === this.targetId ||
                ev.targetId === this.chaserId)) ||
            (ev.sourceId && ev.sourceId === this.wreckId);
          const dist = ev.position.distanceTo(this.smoothedPos);
          if (isTrackedSubject || dist < 115) {
            const distGain =
              dist < 40 ? 1.0 : THREE.MathUtils.clamp(1 - (dist - 40) / 110, 0.28, 1.0);
            const baseGain = ev.type === 'kill_shot' ? 0.85 : 1.0;
            this.triggerExplosionShake(baseGain * distGain);
          }
        }
      }
    }

    this.outputPos.copy(this.smoothedPos);
    this.outputQuat.copy(this.smoothedQuat);

    if (this.shakeTimeRemaining > 0) {
      this.shakeTimeRemaining = Math.max(0, this.shakeTimeRemaining - safeDt);
      const progress = 1 - this.shakeTimeRemaining / this.shakeDuration;
      const env = Math.pow(1 - progress, 2.2) * this.shakeAmplitude;
      const t = progress * this.shakeDuration;

      const s1 = Math.sin(t * 43 + this.shakePhase);
      const s2 = Math.cos(t * 67 + this.shakePhase * 1.7);
      const s3 = Math.sin(t * 54 + this.shakePhase * 2.3);

      this.tmpShakeRight.set(1, 0, 0).applyQuaternion(this.smoothedQuat);
      this.tmpShakeUp.set(0, 1, 0).applyQuaternion(this.smoothedQuat);

      this.outputPos
        .addScaledVector(this.tmpShakeRight, (s1 * 0.65 + s2 * 0.35) * 0.24 * env)
        .addScaledVector(this.tmpShakeUp, (s2 * 0.6 + s3 * 0.4) * 0.2 * env);
      this.clampCameraAboveTerrain(this.outputPos);

      this.tmpShakeEuler.set(
        (s2 * 0.6 + s3 * 0.4) * 0.0082 * env,
        (s1 * 0.65 + s3 * 0.35) * 0.0072 * env,
        s3 * 0.005 * env
      );
      this.tmpShakeQuat.setFromEuler(this.tmpShakeEuler);
      this.outputQuat.multiply(this.tmpShakeQuat).normalize();
      if (this.shakeTimeRemaining <= 0) {
        this.shakeAmplitude = 0;
      }
    }

    return {
      position: this.outputPos,
      quaternion: this.outputQuat,
      fov: this.smoothedFov,
      style: this.style,
      chaserId: this.chaserId,
      targetId: this.targetId,
      wreckId: this.wreckId,
      didCut,
    };
  }

  private triggerExplosionShake(strength: number): void {
    const activeRemainingAmp =
      this.shakeTimeRemaining > 0
        ? this.shakeAmplitude *
          Math.pow(this.shakeTimeRemaining / this.shakeDuration, 2.2)
        : 0;
    this.shakeAmplitude = Math.min(1.15, Math.max(activeRemainingAmp, strength));
    this.shakeDuration = 0.42;
    this.shakeTimeRemaining = 0.42;
    this.shakePhase = Math.random() * Math.PI * 2;
  }

  private enterWreckFall(wreckedJet: BattleEntity, cutCamera: boolean): void {
    this.style = 'wreck-fall';
    this.wreckId = wreckedJet.id;
    this.wreckFallElapsed = 0;
    this.wreckImpacted = wreckedJet.isDestroyed;
    this.wreckImpactElapsed = 0;
    this.lastKnownWreckPos.copy(wreckedJet.position);
    this.retiredWreckIds.add(wreckedJet.id);

    if (!cutCamera && this.hasInitializedPose) {
      const dx = this.smoothedPos.x - wreckedJet.position.x;
      const dz = this.smoothedPos.z - wreckedJet.position.z;
      const dy = this.smoothedPos.y - wreckedJet.position.y;
      const horizDist = Math.hypot(dx, dz);
      this.wreckContinuousStart = true;
      this.wreckInitialAngle = horizDist > 0.5 ? Math.atan2(dx, dz) : 0.45;
      this.wreckInitialRadius = THREE.MathUtils.clamp(horizDist, 6.0, 115.0);
      this.wreckInitialHeight = THREE.MathUtils.clamp(dy, -22.0, 65.0);
      const crossY = dx * wreckedJet.velocity.z - dz * wreckedJet.velocity.x;
      this.wreckOrbitSign =
        Math.abs(crossY) > 0.5
          ? crossY >= 0
            ? 1
            : -1
          : Math.random() < 0.5
            ? -1
            : 1;
      // Sync subject reference to the wreck so large chaser->target missile ranges don't trigger subjectJumped
      this.prevWorldChaserPos.copy(wreckedJet.position);
      this.hasPrevWorldChaserPos = true;
    } else {
      this.wreckContinuousStart = false;
      this.wreckOrbitSign = Math.random() < 0.5 ? -1 : 1;
      this.wreckInitialAngle = this.wreckOrbitSign * 0.45;
      this.wreckInitialRadius = 17.5;
      this.wreckInitialHeight = 5.5;
      this.hasInitializedPose = false;
    }
  }

  private switchToEngagement(
    candidate: EngagementCandidate,
    cutCamera: boolean
  ): void {
    this.chaserId = candidate.chaser.id;
    this.targetId = candidate.target.id;
    this.cornerSign = this.cornerSign === -1 ? 1 : -1;
    this.shotElapsed = 0;
    this.reverseFlipDone = false;
    this.shotMinHold = 1.6;
    this.shotMaxHold = candidate.isUrgentEvent ? 4.8 : 4.1;

    if (candidate.shouldReverse) {
      this.style = 'reverse-target';
    } else if (this.style === 'wreck-fall') {
      this.style = Math.random() < 0.65 ? 'back-chase' : 'reverse-target';
    } else {
      // Alternate shots naturally with slight preference toward over-the-shoulder chase
      this.style =
        this.style === 'back-chase' && Math.random() < 0.55
          ? 'reverse-target'
          : 'back-chase';
    }

    if (cutCamera) {
      this.hasInitializedPose = false;
    }
  }

  private pickBestEngagement(
    jets: BattleEntity[],
    missiles: MissileState[],
    freshEvents: CombatEvent[],
    excludePairKey?: string
  ): EngagementCandidate | null {
    const jetById = new Map<string, BattleEntity>();
    for (const j of jets) jetById.set(j.id, j);

    // Map active missiles by attacker->target
    const missileThreatMap = new Map<
      string,
      { count: number; hasKiller: boolean; minDistToTarget: number }
    >();
    for (const m of missiles) {
      if (!m.targetId || m.lostLock) continue;
      const target = jetById.get(m.targetId);
      if (!target || target.isDestroyed || target.isWrecked) continue;
      const key = `${m.sourceId}->${m.targetId}`;
      const d = m.position.distanceTo(target.position);
      const entry = missileThreatMap.get(key) ?? {
        count: 0,
        hasKiller: false,
        minDistToTarget: Infinity,
      };
      entry.count++;
      if (m.willDetonate) entry.hasKiller = true;
      if (d < entry.minDistToTarget) entry.minDistToTarget = d;
      missileThreatMap.set(key, entry);
    }

    let best: EngagementCandidate | null = null;

    for (const chaser of jets) {
      if (chaser.isDestroyed || chaser.isWrecked) continue;
      if (!chaser.targetId) continue;

      const target = jetById.get(chaser.targetId);
      if (!target || target.isDestroyed || target.isWrecked) continue;
      if (chaser.team === target.team) continue;
      if (excludePairKey && `${chaser.id}->${target.id}` === excludePairKey) continue;

      this.tmpDiff.subVectors(target.position, chaser.position);
      const dist = this.tmpDiff.length();
      if (dist < 4 || dist > 220) continue;

      this.tmpChaserFwd.copy(this.zFwd).applyQuaternion(chaser.quaternion);
      this.tmpLineDir.copy(this.tmpDiff).divideScalar(dist);
      const aimDot = this.tmpChaserFwd.dot(this.tmpLineDir);

      // Score proximity + forward pursuit alignment
      let score = 0;
      const idealRangeFactor = 1.0 - Math.min(1.0, Math.abs(dist - 52) / 95);
      score += idealRangeFactor * 30;
      score += Math.max(0, aimDot) * 28;
      if (chaser.aiState === 'attacking') score += 18;

      // Slight continuity preference
      if (chaser.id === this.chaserId && target.id === this.targetId) {
        score += 12;
      }

      let isUrgentEvent = false;
      let shouldReverse = false;

      // Imminent attack anticipation ("near scripted event")
      if (aimDot > 0.9 && chaser.fireCooldown <= 1.25 && dist < 120) {
        score += 48 + (1.25 - Math.max(0, chaser.fireCooldown)) * 24;
        if (aimDot > 0.95 && chaser.fireCooldown <= 0.45) {
          isUrgentEvent = true;
        }
      }

      // Active gun burst / kill shot
      if (chaser.burstState.active) {
        score += 78;
        isUrgentEvent = true;
        if (chaser.burstState.isKillShot) {
          score += 65;
        }
      }

      // Active Macross missile salvo ripple launch
      if (chaser.missileSalvoState.active) {
        score += 82;
        isUrgentEvent = true;
        if (chaser.missileSalvoState.salvoWillHit) score += 26;
      }

      // Active missiles closing on target
      const mThreat = missileThreatMap.get(`${chaser.id}->${target.id}`);
      if (mThreat) {
        score += 42 + mThreat.count * 10;
        isUrgentEvent = true;
        if (mThreat.hasKiller && mThreat.minDistToTarget < 65) {
          score += 54;
          if (mThreat.minDistToTarget < 44) shouldReverse = true;
        }
      }

      // Target deploying countermeasures -> dramatic reverse view looking past flares at chaser
      if (target.flareState.deploying) {
        score += 44;
        isUrgentEvent = true;
        shouldReverse = true;
      }

      // Fresh discrete combat event emitted this tick
      for (const ev of freshEvents) {
        if (
          (ev.type === 'missile_launch' || ev.type === 'gun_burst') &&
          ev.sourceId === chaser.id &&
          ev.targetId === target.id
        ) {
          score += 75;
          isUrgentEvent = true;
        } else if (ev.type === 'flare_deployed' && ev.sourceId === target.id) {
          score += 45;
          isUrgentEvent = true;
          shouldReverse = true;
        }
      }

      if (!best || score > best.score) {
        best = { chaser, target, score, isUrgentEvent, shouldReverse, dist };
      }
    }

    return best;
  }

  /**
   * Computes an exact projective corner-framed camera pose keeping the foreground jet
   * near the lower corner (slightly out of frame) and the background jet in the
   * opposite upper quadrant.
   */
  private computeCornerFramedPose(
    fgJet: BattleEntity,
    bgJet: BattleEntity,
    style: 'back-chase' | 'reverse-target',
    cornerSign: -1 | 1,
    fovDeg: number,
    aspect: number,
    zoom: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion
  ): boolean {
    this.tmpDiff.subVectors(bgJet.position, fgJet.position);
    let D = this.tmpDiff.length();
    if (D < 1.5) {
      this.tmpLineDir.copy(this.zFwd).applyQuaternion(fgJet.quaternion);
      D = 20;
    } else {
      this.tmpLineDir.copy(this.tmpDiff).divideScalar(D);
    }

    // Smoothly fade subtle aircraft bank hint to 0 before knife-edge/inverted flight
    // so rolling past 90 degrees never causes a 180-degree horizon flip.
    this.tmpFgUp.copy(this.yUp).applyQuaternion(fgJet.quaternion);
    const upDot = this.tmpFgUp.dot(this.worldUp);
    const bankFollow =
      upDot > 0.12 ? 0.14 * THREE.MathUtils.smoothstep(upDot, 0.12, 0.65) : 0;
    this.tmpRefUp.copy(this.worldUp).lerp(this.tmpFgUp, bankFollow);
    if (this.tmpRefUp.lengthSq() < 0.01) {
      this.tmpRefUp.copy(this.worldUp);
    } else {
      this.tmpRefUp.normalize();
    }

    // World basis aligned with FG -> BG line of sight: [Rw | Uw | Bw] (right-handed, det=+1)
    this.tmpRw.crossVectors(this.tmpLineDir, this.tmpRefUp);
    if (this.tmpRw.lengthSq() < 0.0008) {
      if (this.hasPrevShotRight) {
        this.tmpRw
          .copy(this.prevShotRight)
          .addScaledVector(
            this.tmpLineDir,
            -this.prevShotRight.dot(this.tmpLineDir)
          );
      }
      if (this.tmpRw.lengthSq() < 0.0005) {
        this.tmpRw.crossVectors(this.tmpLineDir, this.fallbackUp);
      }
    }
    this.tmpRw.normalize();
    this.prevShotRight.copy(this.tmpRw);
    this.hasPrevShotRight = true;
    this.tmpUw.crossVectors(this.tmpRw, this.tmpLineDir).normalize();
    this.tmpBw.copy(this.tmpLineDir).negate();

    // Frustum half-tangents
    const tanY = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const tanX = tanY * aspect;

    // Target NDC placement: FG in bottom corner (clipped slightly past edge), BG in opposite upper quadrant
    const narrowScale = THREE.MathUtils.clamp((aspect - 0.55) / 0.85, 0.0, 1.0);
    const fgX = cornerSign * THREE.MathUtils.lerp(0.56, 0.78, narrowScale);
    const fgY = -0.64;
    let bgX = -cornerSign * THREE.MathUtils.lerp(0.32, 0.48, narrowScale);
    let bgY = 0.34;

    // Close-range tightening if aircraft are practically passing wing-to-wing
    if (D < 24) {
      const tight = THREE.MathUtils.clamp((D - 6) / 18, 0.25, 1.0);
      bgX = THREE.MathUtils.lerp(fgX * 0.25, bgX, tight);
      bgY = THREE.MathUtils.lerp(-0.1, bgY, tight);
    }

    // Camera depth to foreground jet
    const baseD1 = style === 'back-chase' ? 8.4 : 9.8;
    let d1 = THREE.MathUtils.clamp(baseD1 * zoom, 5.2, 22.0);
    d1 = Math.min(d1, Math.max(4.5, D * 0.58));

    // Standard Three.js camera space rays (looking down -Z)
    this.tmpU1.set(fgX * tanX, fgY * tanY, -1);
    this.tmpU2.set(bgX * tanX, bgY * tanY, -1);

    // Solve |d2 * u2 - d1 * u1|^2 = D^2 for d2 > d1 * 0.25
    const a = this.tmpU2.lengthSq();
    const u1DotU2 = this.tmpU1.dot(this.tmpU2);
    const u1Sq = this.tmpU1.lengthSq();
    const b = -2 * d1 * u1DotU2;
    let c = d1 * d1 * u1Sq - D * D;
    let disc = b * b - 4 * a * c;

    // If jets are extremely close, pull d1 in slightly so the exact projective solution remains valid
    if (disc < 0.01) {
      const maxMinDistSq = Math.max(0.05, u1Sq - (u1DotU2 * u1DotU2) / a);
      const maxSafeD1 = (D * 0.88) / Math.sqrt(maxMinDistSq);
      d1 = Math.max(2.5, Math.min(d1, maxSafeD1));
      const b2 = -2 * d1 * u1DotU2;
      c = d1 * d1 * u1Sq - D * D;
      disc = Math.max(0.01, b2 * b2 - 4 * a * c);
      const d2 = (-b2 + Math.sqrt(disc)) / (2 * a);
      this.tmpVCam
        .copy(this.tmpU2)
        .multiplyScalar(d2)
        .addScaledVector(this.tmpU1, -d1);
    } else {
      const d2 = (-b + Math.sqrt(disc)) / (2 * a);
      this.tmpVCam
        .copy(this.tmpU2)
        .multiplyScalar(d2)
        .addScaledVector(this.tmpU1, -d1);
    }

    const vLen = this.tmpVCam.length();
    if (vLen < 0.001) return false;
    this.tmpFc.copy(this.tmpVCam).divideScalar(vLen);

    // Camera-space basis aligned with Fc: [Rc | Uc | Bc] (right-handed, det=+1)
    this.tmpRc.crossVectors(this.tmpFc, this.worldUp);
    if (this.tmpRc.lengthSq() < 0.0005) {
      this.tmpRc.crossVectors(this.tmpFc, this.fallbackUp);
    }
    this.tmpRc.normalize();
    this.tmpUc.crossVectors(this.tmpRc, this.tmpFc).normalize();
    this.tmpBc.copy(this.tmpFc).negate();

    // Rotate camera axes: M_world_cam = M_w * M_c^T
    this.tmpCamRight
      .copy(this.tmpRw)
      .multiplyScalar(this.tmpRc.x)
      .addScaledVector(this.tmpUw, this.tmpUc.x)
      .addScaledVector(this.tmpBw, this.tmpBc.x)
      .normalize();

    this.tmpCamUp
      .copy(this.tmpRw)
      .multiplyScalar(this.tmpRc.y)
      .addScaledVector(this.tmpUw, this.tmpUc.y)
      .addScaledVector(this.tmpBw, this.tmpBc.y)
      .normalize();

    this.tmpCamBack
      .copy(this.tmpRw)
      .multiplyScalar(this.tmpRc.z)
      .addScaledVector(this.tmpUw, this.tmpUc.z)
      .addScaledVector(this.tmpBw, this.tmpBc.z)
      .normalize();

    this.tmpCamFwd.copy(this.tmpCamBack).negate();

    // Camera position C = FG - P_fg_cam
    this.tmpPFg
      .copy(this.tmpCamRight)
      .multiplyScalar(this.tmpU1.x * d1)
      .addScaledVector(this.tmpCamUp, this.tmpU1.y * d1)
      .addScaledVector(this.tmpCamFwd, d1);

    outPos.copy(fgJet.position).sub(this.tmpPFg);

    // Prevent camera from clipping below terrain or ocean surface
    const groundY = GROUND_BASE_Y + calculateTerrainHeight(outPos.x, outPos.z);
    if (outPos.y < groundY + 4.0) {
      outPos.y = groundY + 4.0;
      this.tmpLookAt.copy(fgJet.position).lerp(bgJet.position, 0.35);
      this.tmpLookMat.lookAt(outPos, this.tmpLookAt, this.tmpCamUp);
      outQuat.setFromRotationMatrix(this.tmpLookMat);
      return true;
    }

    this.tmpBasisMat.makeBasis(this.tmpCamRight, this.tmpCamUp, this.tmpCamBack);
    outQuat.setFromRotationMatrix(this.tmpBasisMat);
    return true;
  }

  /**
   * Computes a dramatic falling-wreckage follow angle that keeps the burning wreck
   * descending through the frame toward the terrain/ocean below.
   */
  private computeWreckFallPose(
    wreck: BattleEntity,
    zoom: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion
  ): boolean {
    const focus = this.wreckImpacted ? this.lastKnownWreckPos : wreck.position;
    const targetRadius = (this.wreckImpacted ? 22 : 17.5) * zoom;
    const targetHeight = this.wreckImpacted
      ? 9.5 * zoom
      : THREE.MathUtils.lerp(5.5, 11.5, Math.min(1, this.wreckFallElapsed / 2.2)) *
        zoom;

    let sweepAngle: number;
    let radius: number;
    let heightOffset: number;

    if (this.wreckContinuousStart) {
      const easeT = THREE.MathUtils.smoothstep(this.wreckFallElapsed, 0, 1.55);
      sweepAngle =
        this.wreckInitialAngle +
        this.wreckOrbitSign * this.wreckFallElapsed * 0.36;
      radius = THREE.MathUtils.lerp(this.wreckInitialRadius, targetRadius, easeT);
      heightOffset = THREE.MathUtils.lerp(
        this.wreckInitialHeight,
        targetHeight,
        easeT
      );
    } else {
      sweepAngle = this.wreckOrbitSign * (0.45 + this.wreckFallElapsed * 0.42);
      radius = targetRadius;
      heightOffset = targetHeight;
    }

    outPos.set(
      focus.x + Math.sin(sweepAngle) * radius,
      focus.y + heightOffset,
      focus.z + Math.cos(sweepAngle) * radius
    );

    this.clampCameraAboveTerrain(outPos);

    // Aim slightly ahead/below the wreck center along its fall path so we feel the descent
    this.tmpLookAt.copy(focus);
    if (!this.wreckImpacted) {
      this.tmpLookAt.addScaledVector(wreck.velocity, 0.12);
    }

    this.tmpLookMat.lookAt(outPos, this.tmpLookAt, this.worldUp);
    outQuat.setFromRotationMatrix(this.tmpLookMat);
    return true;
  }

  private clampCameraAboveTerrain(pos: THREE.Vector3): void {
    const groundY = GROUND_BASE_Y + calculateTerrainHeight(pos.x, pos.z);
    const minY = groundY + 4.0;
    if (pos.y < minY) {
      pos.y = minY;
    }
  }
}
