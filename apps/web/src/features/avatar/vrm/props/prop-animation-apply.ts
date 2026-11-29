import * as THREE from 'three';
import { samplePropAnimation, type PropAnimationId } from './prop-animation';

const ANIM_QUAT = new THREE.Quaternion();
const ANIM_EULER = new THREE.Euler();

/** 倒水视觉：给茶杯补一根可透明淡入的水柱 */
export function ensurePourStream(object: THREE.Object3D): void {
  if (object.getObjectByName('wbfm-pour-stream')) return;
  const material = new THREE.MeshBasicMaterial({
    color: 0x7fc8ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const stream = new THREE.Mesh(
    new THREE.CylinderGeometry(0.004, 0.0015, 0.16, 8, 1, true),
    material,
  );
  stream.name = 'wbfm-pour-stream';
  stream.position.set(-0.04, -0.04, 0);
  stream.visible = false;
  object.add(stream);
}

/** 把动画采样结果写到道具对象；由 VrmPropLayer 每帧调用 */
export function applyPropAnimation(
  object: THREE.Object3D,
  base: THREE.Quaternion,
  id: PropAnimationId,
  elapsedMs: number,
): void {
  const frame = samplePropAnimation(id, elapsedMs);
  ANIM_EULER.set(frame.rootX, 0, frame.rootZ);
  ANIM_QUAT.setFromEuler(ANIM_EULER);
  object.quaternion.copy(base).multiply(ANIM_QUAT);

  const cover = object.getObjectByName('book-cover');
  if (cover) cover.rotation.y = frame.coverY;
  const stream = object.getObjectByName('wbfm-pour-stream') as THREE.Mesh | undefined;
  if (stream) {
    stream.visible = frame.streamOpacity > 0.02;
    (stream.material as THREE.MeshBasicMaterial).opacity = frame.streamOpacity;
  }
}
