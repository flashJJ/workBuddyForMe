'use client';

import * as React from 'react';
import type {
  AttentionTarget,
  CameraRigView,
  MotionMood,
  StageLightingRig,
} from '@wbfm/shared/schemas';
import type { ExpressionTag } from '../expression/expression-parser';
import type { FrameMode } from '../performance/frame-governor';
import type { ScreenDirection } from '../performance/attention/director';
import type { AvatarScreenRect } from '../performance/screen-rect';
import type { VrmOutfitId } from '../vrm/session/vrm-outfit';
import type { VrmControllerLike } from '../vrm/vrm-controller';

/** v2026-12-30 工程卫生：VrmCanvasProps 从 vrm-canvas.tsx 外迁，守 300 行门禁（行为不变） */
export interface VrmCanvasProps {
  modelId: string;
  speaking?: boolean;
  /** 本轮其他成员发言时的倾听态（仅 VRM；桌宠/单聊缺省 false） */
  listening?: boolean;
  getLevel?: () => number;
  expression?: ExpressionTag | null;
  /** 表情强度（1 轻 / 2 中 / 3 强）；缺省 2 */
  expressionIntensity?: 1 | 2 | 3;
  /** Live2D 已有：传入 TouchControllerLike 实例，PetStage 的 useHeadTouch 会调用它 */
  controllerRef?: React.MutableRefObject<VrmControllerLike | null>;
  /** 舞台相对位置朝向：左右角色向内微转（弧度；Live2D 忽略） */
  stageFacing?: number;
  /** 是否需要接收鼠标事件（默认 false → 穿透不挡点击）；传 onHeadTouch 同样启用主窗 VRM 点击交互 */
  interactive?: boolean;
  onHeadTouch?: () => void;
  /** v2.2：情绪档位 / 关系等级（待机动作按档位挑选；缺省 normal / 0） */
  mood?: MotionMood;
  relationshipLevel?: number;
  /** v3.0 P0：帧率档位（桌宠交互 60 / 待机 30 / 隐藏 0） */
  frameMode?: FrameMode;
  /** v3.0 P1：睡眠（闭眼/低头/动作减速） */
  sleeping?: boolean;
  faceAway?: boolean;
  attentionTarget?: AttentionTarget | null;
  attentionEnabled?: boolean;
  resolveAttentionScreen?: (target: AttentionTarget, now: number) => ScreenDirection | null;
  /** v3.5：桌宠大小（只影响取景比例；主窗形象栏忽略） */
  petSize?: 'xxs' | 'xs' | 'sm' | 'md' | 'lg';
  /** v6.2 M1：舞台运镜 rig（脚本模式下发；变化时重新取景） */
  cameraRig?: CameraRigView | null;
  /** v6.2 M2：场景灯光 rig（脚本模式下发；变化时只改灯，不重建场景） */
  lightingRig?: StageLightingRig | null;
  /** v6.2 M4：衣橱试点贴图（仅内置雪团；null = 默认服装） */
  outfit?: VrmOutfitId | null;
  /** v3.0 P4：Q 版比例（仅 VRM；切换后自动重新取景） */
  chibi?: boolean;
  /** v3.0 M4：stage 只用内置待机，避免导入动作在展示面轮播 */
  motionProfile?: 'default' | 'stage';
  /** v6.9.2：场景道具开关（伏案自动带桌；关闭后只保留动作） */
  scenePropsEnabled?: boolean;
  /** v3.0 P0：模型屏幕包围盒（桌宠命中轮廓） */
  onModelRect?: (rect: AvatarScreenRect | null) => void;
  onFrame?: (dtMs: number) => void;
  /** 模型就绪（舞台加载幕布用） */
  onReady?: () => void;
  /** 模型加载失败（舞台允许降级放行） */
  onError?: (message: string) => void;
  className?: string;
  style?: React.CSSProperties;
  'data-testid'?: string;
}

/** 真机修复：主窗内嵌 VRM 点击分区（与 Live2D 摸头交互一致） */
export type VrmClickKind = 'none' | 'head' | 'body';

export function classifyVrmClick(
  point: { x: number; y: number },
  box: { width: number; height: number },
  modelRect: { x: number; y: number; width: number; height: number } | null | undefined,
): VrmClickKind {
  if (!(box.width > 0) || !(box.height > 0)) return 'none';
  if (modelRect && modelRect.width > 0 && modelRect.height > 0) {
    const inside = point.x >= modelRect.x - 8 && point.x <= modelRect.x + modelRect.width + 8 &&
      point.y >= modelRect.y - 8 && point.y <= modelRect.y + modelRect.height + 8;
    if (!inside) return 'none';
    return point.y <= modelRect.y + modelRect.height * 0.34 ? 'head' : 'body';
  }
  // 包围盒尚未上报时按高度上 45% 视作头部
  return point.y <= box.height * 0.45 ? 'head' : 'body';
}

export function handleVrmCanvasClick(
  event: React.MouseEvent<HTMLDivElement>,
  options: {
    modelRect: AvatarScreenRect | null;
    controller: { tap?: () => void } | null;
    onHeadTouch?: () => void;
  },
): void {
  if (event.defaultPrevented) return;
  const host = event.currentTarget;
  const box = host.getBoundingClientRect();
  if (!(box.width > 0) || !(box.height > 0)) return;
  const kind = classifyVrmClick(
    { x: event.clientX - box.left, y: event.clientY - box.top },
    { width: box.width, height: box.height },
    options.modelRect,
  );
  if (kind === 'none') return;
  if (kind === 'head') {
    options.onHeadTouch?.();
    return;
  }
  options.controller?.tap?.();
}

/** 画布加载/错误提示层（从 vrm-canvas 外提，守 300 行门禁） */
export function VrmCanvasStatusOverlay({
  ready,
  error,
  loadingText,
}: {
  ready: boolean;
  error: string | null;
  loadingText: string;
}) {
  if (error) {
    return (
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/5 text-xs text-destructive">
        {error}
      </div>
    );
  }
  if (ready) return null;
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/5 text-xs text-muted-foreground">
      {loadingText}
    </div>
  );
}
