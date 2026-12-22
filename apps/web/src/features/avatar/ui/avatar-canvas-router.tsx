'use client';

import dynamic from 'next/dynamic';
import {
  isVrmAvatarId,
  type AttentionTarget,
  type CameraRigView,
  type MotionMood,
  type StageLightingRig,
} from '@wbfm/shared/schemas';
import type { Live2dCanvasProps } from '../live2d/live2d-canvas';
import type { VrmOutfitId } from '../vrm/session/vrm-outfit';
import type { ScreenDirection } from '../performance/attention/director';

const Live2dCanvas = dynamic(() => import('../live2d/live2d-canvas').then((m) => m.Live2dCanvas), {
  ssr: false,
});

const VrmCanvas = dynamic(() => import('../vrm/vrm-canvas').then((m) => m.VrmCanvas), {
  ssr: false,
});

/**
 * v2.2：状态驱动挑选的输入（仅 VRM 用；Live2D 忽略——其动作由 Cubism motion group 决定）。
 * 作为可选字段挂在路由 props 上，Live2D 侧行为零变化。
 */
export type AvatarCanvasRouterProps = Live2dCanvasProps & {
  /** 倾听态（仅 VRM；Live2D 忽略） */
  listening?: boolean;
  /** 表情强度（1 轻 / 2 中 / 3 强）；仅 VRM 的 KK morph 组合生效，Live2D 忽略 */
  expressionIntensity?: 1 | 2 | 3;
  /** 舞台相对位置朝向（弧度；仅 VRM 生效，Live2D 忽略） */
  stageFacing?: number;
  mood?: MotionMood;
  relationshipLevel?: number;
  /** v3.5：久无交互背对 / 被交互转回（仅 VRM；Live2D 忽略） */
  faceAway?: boolean;
  attentionTarget?: AttentionTarget | null;
  /** 仅 pet 显式开启；舞台保持 false，即使误传目标也不启用 Director。 */
  attentionEnabled?: boolean;
  resolveAttentionScreen?: (target: AttentionTarget, now: number) => ScreenDirection | null;
  /** v3.0 T0.7：VRM 帧循环回调（仅 VRM；Live2D 忽略） */
  onFrame?: (dtMs: number) => void;
  /** v3.5：桌宠大小（仅 VRM 取景生效；Live2D 忽略） */
  petSize?: 'xxs' | 'xs' | 'sm' | 'md' | 'lg';
  /** v6.2 M1：舞台运镜 rig（仅 VRM 生效；Live2D 忽略） */
  cameraRig?: CameraRigView | null;
  /** v6.2 M2：场景灯光 rig（仅 VRM 生效；Live2D 忽略） */
  lightingRig?: StageLightingRig | null;
  /** v6.2 M4：衣橱贴图（仅 VRM 生效；Live2D 忽略） */
  outfit?: VrmOutfitId | null;
  /** v3.0 P4：Q 版比例（仅 VRM 生效；Live2D 忽略） */
  chibi?: boolean;
  /** v3.0 M4：舞台/展示面只用内置待机（VRM 生效；Live2D 忽略） */
  motionProfile?: 'default' | 'stage';
  /** v6.9.2：场景道具开关（仅 VRM 桌宠；Live2D 忽略） */
  scenePropsEnabled?: boolean;
  /** 模型就绪/失败回调（舞台加载幕布；Live2D 忽略） */
  onReady?: () => void;
  onError?: (message: string) => void;
};

/**
 * 形象渲染路由：avatarModelId 以 vrm: 为前缀走 VrmCanvas（three.js），否则 Live2dCanvas（PIXI）。
 * 外部（avatar-host / stage-actor / pet-stage）无感知。
 */
export function AvatarCanvasRouter(props: AvatarCanvasRouterProps) {
  if (isVrmAvatarId(props.modelId)) {
    return <VrmCanvas {...props} />;
  }
  return <Live2dCanvas {...props} />;
}
