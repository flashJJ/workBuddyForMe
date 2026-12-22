/** VrmController 构造期协作者装配（从 vrm-controller.ts 外提，守 260 行预警） */
import type * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { MotionPoolEntry } from '../../motion/motion-segments';
import type { MotionContent } from '../../animation';
import { prepareVrmModel, VrmTailLayer } from '../asset';
import { collectNormalizedBones } from '../norm-bones';
import { VrmPoseLayer } from '../vrm-pose-layer';
import { VrmFaceLayer } from '../vrm-face-layer';
import { MotionMixer, type MotionRotationConfig } from '../vrm-motion-mixer';
import { VrmDirectivePlayer } from '../runtime/vrm-directive-player';
import { VrmFrameLedger } from '../overlay/vrm-frame-ledger';
import { VrmPropLayer } from '../props/vrm-prop-layer';
import type { PropRegistry } from '../props/prop-manifest';
import { VrmSeatControls } from '../overlay/seating/vrm-seat-controls';
import { RoamingGaitLayer } from '../../animation/locomotion/roaming/roaming-gait-layer';
import type { VrmPoseTrace } from '../vrm-pose-trace';

export interface VrmRuntimeParts {
  pose: VrmPoseLayer;
  roaming: RoamingGaitLayer;
  frames: VrmFrameLedger;
  face: VrmFaceLayer;
  tail: VrmTailLayer;
  mixer: MotionMixer;
  directivePlayer: VrmDirectivePlayer;
  props: VrmPropLayer;
  seats: VrmSeatControls;
}

export function createVrmRuntimeParts(params: {
  vrm: VRM;
  gltfAnimations: THREE.AnimationClip[] | undefined;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  motionPool?: MotionPoolEntry[] | null;
  rotationConfig?: MotionRotationConfig | null;
  motionContent?: MotionContent;
  propRegistry?: () => PropRegistry;
  poseTrace: VrmPoseTrace;
  isDisposed: () => boolean;
}): VrmRuntimeParts {
  const { vrm, gltfAnimations, renderer, scene, camera, motionPool, rotationConfig, motionContent, propRegistry, poseTrace, isDisposed } = params;
  // 资产兜底：布料双面 + 重复弹簧冻结（必须在首次 update 之前）
  prepareVrmModel(vrm);
  // 初始化 normalized bone（只读，供 gaze/wiggle 叠加用）
  vrm.update(0.016);
  const normBones = collectNormalizedBones(vrm);
  const pose = new VrmPoseLayer(vrm, normBones, motionContent);
  const roaming = new RoamingGaitLayer(vrm, camera, renderer.domElement?.clientHeight ?? 481);
  roaming.recapture();
  pose.attachPoseTrace(poseTrace);
  const frames = new VrmFrameLedger(pose);
  const face = new VrmFaceLayer(vrm);
  const tail = new VrmTailLayer(vrm);
  const mixer = new MotionMixer(vrm, gltfAnimations, motionPool, rotationConfig);
  const directivePlayer = new VrmDirectivePlayer(
    mixer,
    () => isDisposed() ? null : vrm,
    () => vrm.meta.metaVersion === '0' ? 'vrm0' : 'vrm1',
  );
  const props = new VrmPropLayer(vrm, scene, (poseItem, hand) => pose.applyPropHold(poseItem, hand), undefined, propRegistry);
  const seats = new VrmSeatControls(vrm, props, pose);
  props.onTrace = (kind, detail) => poseTrace.event(kind, detail);
  props.onSeatReleased = (id) => seats.onPropReleased(id);
  return { pose, roaming, frames, face, tail, mixer, directivePlayer, props, seats };
}
