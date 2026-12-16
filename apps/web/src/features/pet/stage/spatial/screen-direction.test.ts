import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import { resolveScreenAttentionDirection, targetWindowPoint } from './screen-direction';

const mainContext: PetSpatialContext = {
  windowGeneration: 2, x: 100, y: 80, width: 271, height: 481,
  displayId: 'main', geometryVersion: 3, scaleFactor: 1.5, observedAt: 1000,
};
const leftContext: PetSpatialContext = {
  windowGeneration: 2, x: -1707, y: 6, width: 271, height: 481,
  displayId: 'left', geometryVersion: 9, scaleFactor: 1.5, observedAt: 1000,
};
function makeTarget(context: PetSpatialContext, px: number, py: number, overrides: Record<string, unknown> = {}): AttentionTarget {
  const at = 1000;
  return {
    kind: 'screen-point', source: 'debug', attentionId: 'a1', generation: 1,
    observedAt: at, expiresAt: 5000,
    point: {
      space: 'dipGlobal', x: context.x + px, y: context.y + py,
      displayId: context.displayId, scaleFactor: context.scaleFactor,
      geometryVersion: context.geometryVersion, observedAt: at, ...overrides,
    },
  } as AttentionTarget;
}
function makeView(input: {
  fov?: number; position?: [number, number, number]; lookAt?: [number, number, number];
  zoom?: number; headAt?: [number, number, number]; head?: boolean; aspect?: number;
} = {}) {
  const width = 271; const height = 481;
  const camera = new THREE.PerspectiveCamera(input.fov ?? 35, input.aspect ?? width / height, 0.1, 100);
  camera.position.set(...(input.position ?? [0, 1, 5]));
  camera.lookAt(...(input.lookAt ?? [0, 1, 0]));
  if (input.zoom) camera.zoom = input.zoom;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const bone = new THREE.Object3D();
  bone.position.set(...(input.headAt ?? [0, 1, 0]));
  bone.updateWorldMatrix(true, false);
  return {
    camera, headWorld: bone.position.clone(),
    vrm: { humanoid: { getNormalizedBoneNode: () => (input.head === false ? null : bone) } },
  };
}
const viewport = { width: 271, height: 481 };

/** 独立反算：由角色朝向与头部位置重建相机射线并投回像素。 */
function projectDirection(
  camera: THREE.PerspectiveCamera, headWorld: THREE.Vector3, vp: { width: number; height: number },
  direction: { yaw: number; pitch?: number },
): { x: number; y: number } | null {
  camera.updateMatrixWorld();
  const yaw = direction.yaw; const pitch = direction.pitch ?? 0;
  const qCam = camera.getWorldQuaternion(new THREE.Quaternion()).invert();
  const facingCam = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
    .applyQuaternion(qCam);
  const deltaYaw = Math.atan2(facingCam.x, facingCam.z);
  const deltaPitch = Math.atan2(-facingCam.y, Math.hypot(facingCam.x, facingCam.z));
  const invCam = new THREE.Matrix4().copy(camera.matrixWorld).invert();
  const headCam = headWorld.clone().applyMatrix4(invCam);
  const yawT = Math.atan2(headCam.x, -headCam.z) + deltaYaw;
  const pitchT = Math.atan2(-headCam.y, -headCam.z) + deltaPitch;
  const dir = new THREE.Vector3(
    Math.sin(yawT) * Math.cos(pitchT), -Math.sin(pitchT), -Math.cos(yawT) * Math.cos(pitchT),
  ).normalize();
  if (!(dir.z < 0)) return null;
  const ndc = dir.applyMatrix4(camera.projectionMatrix);
  return { x: (ndc.x + 1) / 2 * vp.width, y: (1 - ndc.y) / 2 * vp.height };
}

describe('screen attention strict calibration', () => {
  it('pixel roundtrip ≤0.01px across viewport corners and off-window targets', () => {
    const view = makeView();
    for (const [px, py] of [[135.5, 240.5], [10, 10], [260, 470], [300, -40], [420, 430], [-80, 120]] as const) {
      const result = resolveScreenAttentionDirection({
        target: makeTarget(mainContext, px, py), now: 1200, context: mainContext, view, viewport,
      });
      expect(result).not.toBeNull();
      const projected = projectDirection(view.camera, view.headWorld, viewport, result!);
      expect(projected).not.toBeNull();
      expect(Math.hypot(projected!.x - px, projected!.y - py)).toBeLessThan(0.01);
    }
  });

  it('screen signs: right yaw>0, left yaw<0, below pitch>0, above pitch<0, center≈0', () => {
    const view = makeView();
    const dir = (px: number, py: number) => resolveScreenAttentionDirection({
      target: makeTarget(mainContext, px, py), now: 1200, context: mainContext, view, viewport,
    })!;
    expect(Math.abs(dir(135.5, 240.5).yaw)).toBeLessThan(1e-6);
    expect(Math.abs(dir(135.5, 240.5).pitch!)).toBeLessThan(1e-6);
    expect(dir(220, 240.5).yaw).toBeGreaterThan(0.1);
    expect(dir(40, 240.5).yaw).toBeLessThan(-0.1);
    expect(dir(135.5, 380).pitch!).toBeGreaterThan(0.15);
    expect(dir(135.5, 100).pitch!).toBeLessThan(-0.15);
  });

  it('negative-origin display: same relative pixel equals main display; display/geometry/scale mismatch rejected', () => {
    const view = makeView();
    const main = resolveScreenAttentionDirection({
      target: makeTarget(mainContext, 60, 120), now: 1200, context: mainContext, view, viewport,
    })!;
    const left = resolveScreenAttentionDirection({
      target: makeTarget(leftContext, 60, 120), now: 1200, context: leftContext, view, viewport,
    })!;
    expect(left.yaw).toBeCloseTo(main.yaw, 9);
    expect(left.pitch).toBeCloseTo(main.pitch!, 9);
    expect(targetWindowPoint(makeTarget(leftContext, 60, 120), leftContext)).toMatchObject({ x: 60, y: 120 });
    expect(resolveScreenAttentionDirection({
      target: makeTarget(leftContext, 60, 120, { displayId: 'main' }), now: 1200, context: leftContext, view, viewport,
    })).toBeNull();
    expect(resolveScreenAttentionDirection({
      target: makeTarget(leftContext, 60, 120, { geometryVersion: 8 }), now: 1200, context: leftContext, view, viewport,
    })).toBeNull();
    expect(resolveScreenAttentionDirection({
      target: makeTarget(leftContext, 60, 120, { scaleFactor: 1.75 }), now: 1200, context: leftContext, view, viewport,
    })).toBeNull();
  });

  it('DIP→CSS scaling handles zoomed viewport; screen-rect uses rect center', () => {
    const view = makeView();
    const scaledViewport = { width: 271 * 1.25, height: 481 * 1.25 };
    const centered = resolveScreenAttentionDirection({
      target: makeTarget(mainContext, 135.5, 240.5), now: 1200, context: mainContext, view, viewport: scaledViewport,
    })!;
    expect(Math.abs(centered.yaw)).toBeLessThan(1e-6);
    const rectTarget = {
      ...makeTarget(mainContext, 0, 0),
      kind: 'screen-rect',
      rect: {
        space: 'dipGlobal', x: mainContext.x + 100, y: mainContext.y + 180, width: 71, height: 121,
        displayId: mainContext.displayId, scaleFactor: mainContext.scaleFactor,
        geometryVersion: mainContext.geometryVersion, observedAt: 1000,
      },
    } as AttentionTarget;
    const rectDir = resolveScreenAttentionDirection({
      target: rectTarget, now: 1200, context: mainContext, view, viewport,
    })!;
    const pointDir = resolveScreenAttentionDirection({
      target: makeTarget(mainContext, 135.5, 240.5), now: 1200, context: mainContext, view, viewport,
    })!;
    expect(rectDir.yaw).toBeCloseTo(pointDir.yaw, 9);
    expect(rectDir.pitch).toBeCloseTo(pointDir.pitch!, 9);
  });

  it('camera rigs (FOV/zoom/over-shoulder position) stay pixel-exact and rightwards yaw positive', () => {
    for (const rig of [
      { fov: 32, position: [0, 1.1, 3.4] as [number, number, number] },
      { fov: 33, position: [0.0978, 1.2, 3.5] as [number, number, number] },
      { fov: 35, position: [0, 1.2, 3.2] as [number, number, number], zoom: 1.1 },
    ]) {
      const view = makeView({ ...rig, lookAt: [0, 1.05, 0], headAt: [0, 1.15, 0] });
      const px = 230; const py = 180;
      const result = resolveScreenAttentionDirection({
        target: makeTarget(mainContext, px, py), now: 1200, context: mainContext, view, viewport,
      })!;
      expect(result).not.toBeNull();
      const projected = projectDirection(view.camera, view.headWorld, viewport, result)!;
      expect(Math.hypot(projected.x - px, projected.y - py)).toBeLessThan(0.01);
      expect(result.yaw).toBeGreaterThan(0);
    }
  });

  it('rejects expired/yaw target, missing head, invalid viewport, and head behind camera', () => {
    const view = makeView();
    expect(resolveScreenAttentionDirection({
      target: makeTarget(mainContext, 200, 200), now: 5000, context: mainContext, view, viewport,
    })).toBeNull();
    expect(resolveScreenAttentionDirection({
      target: { kind: 'yaw', yaw: 1, source: 'debug', attentionId: 'y', generation: 1, observedAt: 1000, expiresAt: 5000 },
      now: 1200, context: mainContext, view, viewport,
    })).toBeNull();
    const noHead = makeView({ head: false });
    expect(resolveScreenAttentionDirection({
      target: makeTarget(mainContext, 200, 200), now: 1200, context: mainContext, view: noHead, viewport,
    })).toBeNull();
    expect(resolveScreenAttentionDirection({
      target: makeTarget(mainContext, 200, 200), now: 1200, context: mainContext, view, viewport: { width: 0, height: 481 },
    })).toBeNull();
    expect(resolveScreenAttentionDirection({
      target: makeTarget(mainContext, 200, 200), now: 1200, context: null, view, viewport,
    })).toBeNull();
    const behind = makeView({ position: [0, 1, -5], lookAt: [0, 1, -10] });
    expect(resolveScreenAttentionDirection({
      target: makeTarget(mainContext, 200, 200), now: 1200, context: mainContext, view: behind, viewport,
    })).toBeNull();
  });
});
