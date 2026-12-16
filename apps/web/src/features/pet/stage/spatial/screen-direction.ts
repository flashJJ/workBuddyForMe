import * as THREE from 'three';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import type { ScreenDirection } from '@/features/avatar';

export interface AttentionView {
  vrm: { humanoid?: { getNormalizedBoneNode(bone: 'head'): THREE.Object3D | null } | null };
  camera: THREE.PerspectiveCamera;
}

/** 目标 DIP → 宠物窗 CSS 像素；缩放只影响窗口客户区与 DIP 的比例。 */
export function targetWindowPoint(target: AttentionTarget, context: PetSpatialContext): {
  x: number; y: number; displayId: string; geometryVersion: number;
} | null {
  if (target.kind === 'yaw') return null;
  const rect = target.kind === 'screen-rect' ? target.rect : target.point;
  if (rect.space !== 'dipGlobal' || rect.displayId !== context.displayId ||
      rect.geometryVersion !== context.geometryVersion) return null;
  const width = 'width' in rect && typeof rect.width === 'number' ? rect.width : 0;
  const height = 'height' in rect && typeof rect.height === 'number' ? rect.height : 0;
  return {
    x: rect.x + width / 2 - context.x,
    y: rect.y + height / 2 - context.y,
    displayId: rect.displayId,
    geometryVersion: rect.geometryVersion,
  };
}

/**
 * 用头部实际投影作为局部原点；只做相机方向近似，不宣称完成空间标定。
 * 屏幕 DIP 与渲染 CSS 在当前 Electron 窗口按 1:1 处理，scaleFactor 不用于乘窗口坐标。
 */
export function resolveScreenAttentionDirection(input: {
  target: AttentionTarget;
  now: number;
  context: PetSpatialContext | null;
  view: AttentionView | null;
  viewport: { width: number; height: number };
}): ScreenDirection | null {
  const { target, context, view, viewport } = input;
  if (!context || !view || !(viewport.width > 0) || !(viewport.height > 0)) return null;
  if (target.expiresAt !== null && target.expiresAt <= input.now) return null;
  const point = targetWindowPoint(target, context);
  if (!point) return null;
  const head = view.vrm.humanoid?.getNormalizedBoneNode('head');
  if (!head) return null;
  const position = new THREE.Vector3();
  head.getWorldPosition(position);
  position.project(view.camera);
  if (![position.x, position.y].every(Number.isFinite)) return null;
  const headX = (position.x + 1) * viewport.width / 2;
  const headY = (1 - position.y) * viewport.height / 2;
  const fov = THREE.MathUtils.degToRad(view.camera.fov);
  const focal = viewport.height / (2 * Math.tan(fov / 2));
  if (!(focal > 0)) return null;
  return {
    yaw: Math.atan2(point.x - headX, focal),
    pitch: Math.atan2(point.y - headY, focal),
  };
}
