import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { PropSpec } from './prop-manifest';
import type { PropHold } from './prop-asset';

const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

/** 按持物手取 raw hand / 中指根骨骼名（both 走主手右手） */
function handBones(hand: PropHold['hand']): {
  hand: 'leftHand' | 'rightHand';
  middle: 'leftMiddleProximal' | 'rightMiddleProximal';
} {
  return hand === 'left'
    ? { hand: 'leftHand', middle: 'leftMiddleProximal' }
    : { hand: 'rightHand', middle: 'rightMiddleProximal' };
}

/**
 * v6.2 M3：把 GLB 挂到持物手（掌心锚点 + 法线/侧向让位）。
 *
 * 左右手共用一套掌心取点：左手把侧向偏移取反，避免道具穿进手心。
 * 返回 false 表示骨骼缺失（调用方回滚请求）。
 */
export function mountHandProp(args: {
  vrm: VRM;
  object: THREE.Object3D;
  spec: PropSpec;
  hold: PropHold;
  prepare?: () => void;
}): boolean {
  const { vrm, object, spec, hold } = args;
  const humanoid = vrm.humanoid;
  const names = handBones(hold.hand);
  const hand = humanoid?.getRawBoneNode(names.hand);
  const middle = humanoid?.getRawBoneNode(names.middle);
  if (!hand || !middle) return false;

  args.prepare?.();
  humanoid?.update();
  vrm.scene.updateMatrixWorld(true);

  // 掌心取「腕 → 中指根」的中点偏指根；再沿掌心法线与掌侧向让出道具原点。
  const handPos = hand.getWorldPosition(new THREE.Vector3());
  const middlePos = middle.getWorldPosition(new THREE.Vector3());
  const palm = handPos.lerp(middlePos, 0.55);
  const normHand = humanoid?.getNormalizedBoneNode(names.hand);
  const palmNormal = new THREE.Vector3(0, 0, 1);
  if (normHand) {
    palmNormal
      .set(0, -1, 0)
      .applyQuaternion(normHand.getWorldQuaternion(new THREE.Quaternion()));
  }
  palm.addScaledVector(palmNormal.normalize(), spec.contact ?? 0.03);
  // v6.6：细杆类道具沿世界 Y 抬升，让拳心落在茎中段
  if (spec.alongY) palm.y += spec.alongY;
  const lateral = new THREE.Vector3().crossVectors(palmNormal, UP);
  if (lateral.lengthSq() > 1e-6) {
    const sign = hold.hand === 'left' ? -1 : 1;
    palm.addScaledVector(lateral.normalize(), (spec.lateral ?? 0) * sign);
  }

  object.position.copy(hand.worldToLocal(palm.clone()));
  // v6.6：朝向锚定在模型空间而不是世界空间。背对/转身时挂载若把「世界竖直」
  // 烘进手局部，转回正面后花就会横倒；模型空间锚定让道具随身体转、身体内保持竖直。
  const sceneWorld = vrm.scene.getWorldQuaternion(new THREE.Quaternion());
  const handWorld = hand.getWorldQuaternion(new THREE.Quaternion());
  const handModel = sceneWorld.invert().multiply(handWorld);
  const worldQuat = new THREE.Quaternion().setFromAxisAngle(UP, spec.yaw ?? 0);
  if (spec.pitch) {
    worldQuat.multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, spec.pitch));
  }
  object.quaternion.copy(handModel.invert().multiply(worldQuat));
  // v6.18 B-123：沿道具自身杆轴滑动，把拳心送到真正的握把段（伞的 J 弯把在原点上方）
  if (spec.slide) {
    const shaft = new THREE.Vector3(0, 1, 0).applyQuaternion(object.quaternion);
    object.position.addScaledVector(shaft, spec.slide);
  }
  object.scale.setScalar(spec.scale ?? 1);
  object.name = `wbfm-prop-${spec.id}`;
  hand.add(object);
  return true;
}
