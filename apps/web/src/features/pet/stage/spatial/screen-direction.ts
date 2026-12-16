import * as THREE from 'three';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import type { ScreenDirection } from '@/features/avatar';

export interface AttentionView {
  vrm: { humanoid?: { getNormalizedBoneNode(bone: 'head'): THREE.Object3D | null } | null };
  camera: THREE.PerspectiveCamera;
}

/** 目标矩形/点中心：全局 DIP → 相对窗口左上角的 DIP 偏移；需匹配 display/geometry/scaleFactor。 */
export function targetWindowPoint(target: AttentionTarget, context: PetSpatialContext): {
  x: number; y: number; displayId: string; geometryVersion: number;
} | null {
  if (target.kind === 'yaw') return null;
  const rect = target.kind === 'screen-rect' ? target.rect : target.point;
  if (rect.space !== 'dipGlobal' || rect.displayId !== context.displayId ||
      rect.geometryVersion !== context.geometryVersion || rect.scaleFactor !== context.scaleFactor) return null;
  const width = 'width' in rect && typeof rect.width === 'number' ? rect.width : 0;
  const height = 'height' in rect && typeof rect.height === 'number' ? rect.height : 0;
  return {
    x: rect.x + width / 2 - context.x,
    y: rect.y + height / 2 - context.y,
    displayId: rect.displayId,
    geometryVersion: rect.geometryVersion,
  };
}

function finite(...values: number[]): boolean {
  return values.every(Number.isFinite);
}

function shortestAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/**
 * 严格屏幕标定：目标屏幕像素 → 角色朝向（世界 yaw：0=面向相机，正值=向屏幕右；pitch 正值=低头）。
 * 1) DIP 偏移按 viewport/context 比例换算 CSS 像素（兼容窗口缩放，1:1 时比例 1）；
 * 2) 用相机 projectionMatrixInverse 求目标像素与头部投影的相机空间射线角，不做 FOV/平面近似；
 * 3) 相机空间角差经相机世界四元数转回世界朝向，兼容 close/over-shoulder/wide 机位。
 */
export function resolveScreenAttentionDirection(input: {
  target: AttentionTarget;
  now: number;
  context: PetSpatialContext | null;
  view: AttentionView | null;
  viewport: { width: number; height: number };
}): ScreenDirection | null {
  const { target, context, view, viewport } = input;
  if (!context || !view || !finite(context.width, context.height, viewport.width, viewport.height)) return null;
  if (!(context.width > 0) || !(context.height > 0) || !(viewport.width > 0) || !(viewport.height > 0)) return null;
  if (target.expiresAt !== null && target.expiresAt <= input.now) return null;
  const point = targetWindowPoint(target, context);
  if (!point) return null;
  const head = view.vrm.humanoid?.getNormalizedBoneNode('head');
  const camera = view.camera;
  if (!head || !camera?.projectionMatrixInverse) return null;
  // DIP 偏移 → CSS 像素；窗口缩放或内容区与窗口 bounds 不一致时不能直接当 CSS px。
  const px = point.x * viewport.width / context.width;
  const py = point.y * viewport.height / context.height;
  const nx = (px / viewport.width) * 2 - 1;
  const ny = 1 - (py / viewport.height) * 2;
  const targetRay = new THREE.Vector3(nx, ny, 0.5).applyMatrix4(camera.projectionMatrixInverse);
  if (!finite(targetRay.x, targetRay.y, targetRay.z) || Math.abs(targetRay.z) < 1e-9) return null;
  const targetYaw = Math.atan2(targetRay.x, -targetRay.z);
  const targetPitch = Math.atan2(-targetRay.y, Math.hypot(targetRay.x, targetRay.z));
  camera.updateMatrixWorld();
  const invCamera = new THREE.Matrix4().copy(camera.matrixWorld).invert();
  const headWorld = head.getWorldPosition(new THREE.Vector3());
  const headCam = headWorld.clone().applyMatrix4(invCamera);
  if (!finite(headCam.x, headCam.y, headCam.z) || !(headCam.z < -1e-6)) return null;
  const headYaw = Math.atan2(headCam.x, -headCam.z);
  const headPitch = Math.atan2(-headCam.y, Math.hypot(headCam.x, headCam.z));
  const deltaYaw = shortestAngle(targetYaw - headYaw);
  const deltaPitch = targetPitch - headPitch;
  if (!finite(deltaYaw, deltaPitch)) return null;
  const cosPitch = Math.cos(deltaPitch);
  const facingCam = new THREE.Vector3(
    Math.sin(deltaYaw) * cosPitch, -Math.sin(deltaPitch), Math.cos(deltaYaw) * cosPitch,
  );
  const camQuat = camera.getWorldQuaternion(new THREE.Quaternion());
  const facingWorld = facingCam.applyQuaternion(camQuat);
  const horizontal = Math.hypot(facingWorld.x, facingWorld.z);
  if (!finite(horizontal, facingWorld.y) || horizontal < 1e-9) return null;
  const yaw = Math.atan2(facingWorld.x, facingWorld.z);
  const pitch = Math.atan2(-facingWorld.y, horizontal);
  return finite(yaw, pitch) ? { yaw, pitch } : null;
}
