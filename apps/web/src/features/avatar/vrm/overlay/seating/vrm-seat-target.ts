import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { SeatTarget } from '../../../animation/seating';
import type { PropSpec } from '../../props/prop-spec';

export interface SeatPropView {
  id: string;
  object: THREE.Object3D;
}

export interface SeatPropLookup {
  seatProp(idOrInstance: string): SeatPropView | undefined;
  seatSpec(idOrInstance: string): Pick<PropSpec, 'seat'> | undefined;
}

export interface ResolvedSeatDebug {
  target: SeatTarget | null;
  propId: string | null;
  objectName: string | null;
  worldSeat: [number, number, number] | null;
  reasons: string[];
}

/**
 * 从实际道具实例解析座面。
 * seat.height 是原始局部座面上表面；对象世界矩阵已含实例 scale/position 与 propRoot。
 * 必须在人物下沉前采样，或将当前 root 位移补回，避免自补偿漂移。
 */
export function resolvePropSeatTarget(
  vrm: VRM,
  prop: SeatPropView | undefined,
  height: number,
  options: { z?: number; yaw?: number; maxHorizontalGap?: number } = {},
): ResolvedSeatDebug {
  if (!prop) return { target: null, propId: null, objectName: null, worldSeat: null, reasons: ['prop-not-mounted'] };
  const object = prop.object;
  object.updateWorldMatrix(true, false);
  const world = object.localToWorld(new THREE.Vector3(0, height, options.z ?? 0));
  vrm.scene.updateWorldMatrix(true, false);
  const inverse = vrm.scene.matrixWorld.clone().invert();
  const seat = world.clone().applyMatrix4(inverse);
  // matrixWorld 逆变换已抵消 root 下沉；seat/floor 都是演员静止局部坐标。
  const floor = new THREE.Vector3(0, 0, 0).applyMatrix4(inverse);
  const horizontalGap = Math.hypot(seat.x, seat.z);
  const maxGap = options.maxHorizontalGap ?? 0.32;
  const reasons = horizontalGap > maxGap ? ['seat-horizontal-gap'] : [];
  const yaw = options.yaw ?? object.rotation.y;
  return {
    target: reasons.length === 0
      ? { mode: 'chair', source: 'prop', seat: { x: seat.x, y: seat.y, z: seat.z }, floorY: floor.y, yaw }
      : null,
    propId: prop.id,
    objectName: object.name,
    worldSeat: world.toArray() as [number, number, number],
    reasons,
  };
}

/** 从道具层解析资产规格；失败原因可供控制器直接展示。 */
export function sitOnProp(
  vrm: VRM,
  props: SeatPropLookup,
  idOrInstance: string,
): ResolvedSeatDebug {
  const prop = props.seatProp(idOrInstance);
  const spec = props.seatSpec(prop?.id ?? idOrInstance);
  if (!spec?.seat) {
    return { target: null, propId: prop?.id ?? null, objectName: null, worldSeat: null, reasons: ['seat-anchor-missing'] };
  }
  return resolvePropSeatTarget(vrm, prop, spec.seat.height, {
    z: spec.seat.z,
    yaw: spec.seat.yaw,
  });
}

/** 调试目标：直接指定演员局部座高与前后位置，不依赖已注册道具。 */
export function debugSeatTarget(seatY: number, floorY: number, z = 0): SeatTarget {
  return { mode: 'chair', source: 'debug', seat: { x: 0, y: seatY, z }, floorY };
}
