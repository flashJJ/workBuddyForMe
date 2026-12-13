'use client';

import * as React from 'react';
import { AvatarCanvasRouter } from '@/features/avatar';
import type { Live2dController, ExpressionTag, VrmOutfitId } from '@/features/avatar';
import { isVrmAvatarId } from '@wbfm/shared/schemas';
import type {
  CameraRigView,
  StageCastMember,
  StageExpressionIntensity,
  StageLightingRig,
  StageSlot,
  StageSlotPlacement,
} from '@wbfm/shared/schemas';
import { clampActorScale, clampRatio, slotScaleFromLayout, type ActorLayout } from './stage-layout';
import { useSharedStageProps, type StagePropPlanItem } from './props';
import { useActorSceneCue, useStopMovementOnGeneration } from './props/use-actor-scene-cue';
import type { StageMotionCue } from './theater/stage-motion-cue';
import type { StagePropCue, StageSceneCue } from './script/script-prop';
import { STAGE_PREVIEW_EVENT, type StagePreviewDetail } from './motion/stage-motion-menu';
import { StageActorNameplate } from './overlays/stage-actor-nameplate';

interface StageActorProps {
  slot: StageSlot;
  member: StageCastMember;
  layout: ActorLayout;
  /** 是否处于活跃更新（省电档下仅聚焦槽为 true）；Live2D 画布由共享层负责 */
  live: boolean;
  expression: ExpressionTag;
  /** 表情强度（1 轻 / 2 中 / 3 强）；Live2D 忽略 */
  expressionIntensity?: StageExpressionIntensity;
  /** 舞台相对位置朝向（弧度；仅 VRM 执行整体微转） */
  stageFacing?: number;
  /** v6.2 M1：剧本镜头 rig（仅 VRM 生效；Live2D 忽略） */
  cameraRig?: CameraRigView | null;
  /** v6.2 M2：剧本灯光 rig（仅 VRM 生效；Live2D 忽略） */
  lightingRig?: StageLightingRig | null;
  /** v6.2 M4：衣橱贴图（仅 VRM 生效） */
  outfit?: VrmOutfitId | null;
  actionLabelKey?: string;
  speaking: boolean;
  /** 其他成员发言：仅 VRM 倾听，不是当前发言者 */
  listening?: boolean; showNameplate: boolean;
  /** 会议底部有转录/控制区时，姓名牌上移避免与输入框重叠。 */
  compactNameplate?: boolean;
  /** 窄屏只保留名字，减少与会议控制区的重叠面积。 */
  narrowNameplate?: boolean;
  getLevel: () => number;
  onPlacementChange: (slot: StageSlot, placement: StageSlotPlacement) => void;
  onActorScale: (slot: StageSlot, scale: number) => void;
  /** 轻点（未发生拖拽）时回调：mock 演示里用于让该角色说一句 */
  onTap?: (slot: StageSlot) => void;
  /** 剧场动作 cue（仅 VRM 执行；Live2D 保持共享层行为） */
  motionCue?: StageMotionCue | null;
  /** cue 触发序号（台词 index）；变化时才重放 */
  motionCueKey?: number;
  /** 剧本道具 cue（仅 VRM 执行；Live2D 只更新 HUD 文本） */
  propCue?: StagePropCue | null;
  /** 道具 cue 触发序号；变化时才执行 */
  propCueKey?: number;
  /** v6.10：场景组 cue（null=收起；key 变化才执行） */
  sceneCue?: StageSceneCue | null;
  /** v6.2 M3：舞台共享道具计划（只传给负责渲染的席位） */
  sharedProps?: readonly StagePropPlanItem[];
  /** 模型就绪/失败：剧场加载幕布据此放行 */
  onActorReady?: (slot: StageSlot) => void;
  onActorError?: (slot: StageSlot) => void;
  movementGeneration?: string | null;
}

/**
 * 单槽角色的 DOM 命中盒与名字牌：
 * - Live2D 由舞台共享层统一渲染（单 WebGL 上下文），本组件只保留拖拽/缩放与压暗遮罩；
 * - VRM 始终保留画布：省电档只暂停渲染，不卸载模型，避免换发言者时重复加载；
 * - 名字牌：名字（强）/表情+动作（弱色）一行分层。
 */
export function StageActor(props: StageActorProps) {
  const isVrm = isVrmAvatarId(props.member.avatarModelId);
  const controllerRef = React.useRef<Live2dController | null>(null);
  const dragRef = React.useRef<{ pointerId: number; startX: number; startY: number; moved: boolean; base: StageSlotPlacement } | null>(null);
  useStopMovementOnGeneration(isVrm, props.movementGeneration, controllerRef);

  // 剧场 cue：只走剧本动作槽，不碰待机余兴；模型异步就绪后补播
  React.useEffect(() => {
    const cue = props.motionCue;
    if (!isVrm || !cue || props.motionCueKey === undefined) return;
    let cancelled = false;
    let attempts = 0;
    const play = (): boolean => {
      const controller = controllerRef.current as unknown as {
        playScriptMotion?(id: string, options?: { fadeMs?: number }): boolean;
        playBehaviorNow?(id: string): boolean;
      } | null;
      if (!controller) return false;
      if (cue.kind === 'behavior') return controller.playBehaviorNow?.(cue.id) ?? false;
      return controller.playScriptMotion?.(cue.id, { fadeMs: cue.fadeMs }) ?? false;
    };
    if (play()) return;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (cancelled || play() || attempts >= 20) window.clearInterval(timer);
    }, 400);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // cue 对象每次渲染重建，触发只看序号；动作 id 在 effect 首帧固化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.motionCueKey, isVrm]);

  // v6.1 L1：剧本道具——加载/挂接是异步的，每个 cue 只触发一次；
  // use 需要等手持件挂好，未成功才小步重试（不会重复挂接）
  React.useEffect(() => {
    const cue = props.propCue;
    if (!isVrm || !cue || props.propCueKey === undefined) return;
    let cancelled = false;
    let attempts = 0;
    const apply = (): boolean => {
      const controller = controllerRef.current as unknown as {
        attachProp?(id: string, on?: boolean): Promise<boolean>;
        showProp?(id: string, on?: boolean): Promise<boolean>;
        useProp?(id: string): boolean;
        sitAtProp?(id: string): { ok: boolean; reasons: string[] }; standUp?(): void;
      } | null;
      if (!controller) return false;
      // sit：座椅可能仍在异步加载，返回 false 让现有重试循环等待；stand 幂等
      if (cue.action === 'sit') return controller.sitAtProp?.(cue.prop).ok ?? false;
      if (cue.action === 'stand') { controller.standUp?.(); return true; }
      // use：等手持件就绪再播放自身动画
      if (cue.action === 'use') return controller.useProp?.(cue.prop) ?? false;
      if (cue.action === 'show') void controller.showProp?.(cue.prop, true);
      else if (cue.action === 'hide') void controller.showProp?.(cue.prop, false);
      else if (cue.action === 'attach') {
        // 承托件（桌/凳/垫）由舞台共享计划渲染，这里只挂手持件
        void controller.attachProp?.(cue.prop, true);
      } else void controller.attachProp?.(cue.prop, false);
      return true;
    };
    if (apply()) return;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (cancelled || apply() || attempts >= 20) window.clearInterval(timer);
    }, 200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // cue 对象每次渲染重建，触发只看序号
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.propCueKey, isVrm]);

  // v6.2 M3：舞台共享道具（桌/落点件）只由负责席位同步，模型异步就绪后补偿
  useSharedStageProps({ enabled: isVrm && props.sharedProps !== undefined, placements: props.sharedProps, getController: () => controllerRef.current });

  // v6.10：剧本 scene cue → 本席道具层（scene=null 收起；菜单/换场都走这条）
  useActorSceneCue({
    enabled: isVrm,
    cue: props.sceneCue,
    getController: () => controllerRef.current,
  });
  // v4.0：内容包动效预览（菜单事件只命中对应槽位）
  React.useEffect(() => {
    const onPreview = (event: Event) => {
      const detail = (event as CustomEvent<StagePreviewDetail>).detail;
      if (!isVrm || !detail || detail.slot !== props.slot) return;
      const controller = controllerRef.current as unknown as {
        playBehaviorNow?(id: string): boolean;
        playScriptMotion?(id: string, options?: { fadeMs?: number }): boolean;
        playPose?(id: string, holdMs?: number): boolean;
      } | null;
      if (detail.kind === 'behavior') controller?.playBehaviorNow?.(detail.id);
      else if (detail.kind === 'motion') {
        controller?.playScriptMotion?.(detail.id, { fadeMs: 200 });
      } else controller?.playPose?.(detail.id, 2400);
    };
    window.addEventListener(STAGE_PREVIEW_EVENT, onPreview);
    return () => window.removeEventListener(STAGE_PREVIEW_EVENT, onPreview);
  }, [isVrm, props.slot]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // 拖拽基准取当前生效比例坐标（leftPct/topPct 即锚点比例×100，未含缩放/聚焦系数）
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      base: {
        x: props.layout.leftPct / 100,
        y: props.layout.topPct / 100,
        scale: slotScaleFromLayout(props.layout),
      },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const parent = event.currentTarget.parentElement;
    if (!parent) return;
    const pr = parent.getBoundingClientRect();
    const nx = drag.base.x + (event.clientX - drag.startX) / pr.width;
    const ny = drag.base.y + (event.clientY - drag.startY) / pr.height;
    if (Math.abs(event.clientX - drag.startX) > 4 || Math.abs(event.clientY - drag.startY) > 4) {
      drag.moved = true;
    }
    props.onPlacementChange(props.slot, { ...drag.base, x: clampRatio(nx), y: clampRatio(ny) });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    // 轻点（没有产生位移）视为交互，交给上层决定说什么
    if (!drag.moved) props.onTap?.(props.slot);
  };

  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) return; // 画面缩放在舞台根处理
    const next = clampActorScale(slotScaleFromLayout(props.layout) + (event.deltaY > 0 ? -0.06 : 0.06));
    props.onActorScale(props.slot, next);
  };

  const style: React.CSSProperties = {
    left: `${props.layout.leftPct}%`,
    top: `${props.layout.topPct}%`,
    height: `${props.layout.heightVh}vh`,
    width: `${props.layout.widthVh}vh`,
    transform: 'translate(-50%, -50%)',
    // Live2D 在共享层里，用半透明遮罩压暗；VRM 仍在盒内，用 CSS 滤镜
    filter: isVrm ? props.layout.filter : 'none',
    zIndex: props.layout.zIndex,
    transition: props.layout.transition,
    cursor: 'grab', pointerEvents: props.layout.filter.includes('opacity(') ? 'none' : undefined,
    touchAction: 'none',
  };

  return (
    <div
      className="absolute select-none"
      style={style}
      data-testid={`stage-actor-${props.slot}`}
      data-focused={props.layout.focused}
      data-live={props.live}
      data-motion-cue={props.motionCue ? `${props.motionCue.kind}:${props.motionCue.id}` : undefined}
      data-expression-intensity={props.expressionIntensity}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={onWheel}
    >
      {isVrm ? (
        <AvatarCanvasRouter
          modelId={props.member.avatarModelId}
          expression={props.expression}
          expressionIntensity={props.expressionIntensity}
          stageFacing={props.stageFacing}
          cameraRig={props.cameraRig}
          lightingRig={props.lightingRig}
          outfit={props.outfit}
          getLevel={props.getLevel}
          speaking={props.speaking}
          listening={props.listening === true && !props.speaking}
          controllerRef={controllerRef}
          motionProfile="stage"
          onReady={() => props.onActorReady?.(props.slot)}
          onError={() => props.onActorError?.(props.slot)}
          // v6.18：焦点 60fps、非焦点 30fps；8fps 会让动作像卡帧（且旧 dt 上限会把动画慢放）
          frameMode={props.live ? 'interact' : 'idle'}
        />
      ) : !props.live ? (
        // Live2D 模型在共享层里保持可见；省电档只是停止更新，不再截一张可能空白的立绘
        <div className="relative h-full w-full" data-testid={`stage-portrait-${props.slot}`} />
      ) : null}

      {!isVrm && props.layout.filter !== 'none' && (
        <div
          className="pointer-events-none absolute inset-0"
          data-testid={`stage-dim-${props.slot}`}
          // 非焦点角色的压暗：用椭圆渐变收边，避免矩形硬边被误认成「选中框」
          style={{
            background:
              'radial-gradient(ellipse 52% 42% at 50% 40%, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0.28) 55%, rgba(0,0,0,0) 78%)',
          }}
        />
      )}

      {props.showNameplate && (
        <StageActorNameplate
          slot={props.slot}
          member={props.member}
          expression={props.expression}
          actionLabelKey={props.actionLabelKey}
          compact={props.compactNameplate}
          narrow={props.narrowNameplate}
        />
      )}
    </div>
  );
}
