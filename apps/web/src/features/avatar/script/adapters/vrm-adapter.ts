/**
 * v3.0 剧本引擎 T0.4：VRM 适配器。
 *
 * 把 Director 的 cue 映射到现有 VrmController 公开能力（零改动控制器）：
 * pose → squash/tap 预设，expression → flashExpression，look → setGaze，line/speak → 字幕/TTS。
 * 控制器尚未提供的程序化手势 / 指定动作走可选方法，缺失时 warn 跳过，不中断整场。
 */

import {
  pickPetLine,
  type ExpressionTag,
  type MotionDirection,
  type PetLinePoolId,
  type ScriptGesture,
  type ScriptLookTarget,
} from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import { LOOK_DIRECTIONS } from '../../animation';
import type { PropRegistry } from '../../vrm/props/prop-manifest';
import type { CueLogEntry, CueSink, SceneEndReason } from '../director';
import type { IntentEnvelope } from '@wbfm/shared/schemas';
import {
  BUILTIN_POSE_PRESETS,
  type PosePresetActions,
  type VrmCueTarget,
} from './contracts';
import { PropCueDriver } from './prop-cues';
import { SceneCueDriver } from './scene-cues';
import { StageCueDriver } from './stage-cues';
import { CueDeliveryLog } from '../intent/cue-delivery';

export { BUILTIN_POSE_PRESETS };
export type { PosePresetActions, VrmCueTarget };

export const DEFAULT_EXPRESSION_HOLD_MS = 2000;
export const DEFAULT_LINE_MS = 3200;



export interface VrmCueAdapterOptions {
  controller: VrmCueTarget;
  /** 字幕气泡（i18n key，与旧 executor 的 showSubtitle 同口径） */
  showSubtitle?: (key: MessageKey, durationMs?: number) => void;
  /** 指定文案发声（TTS 队列），缺省时 pool speak 回退到字幕 */
  speakText?: (text: string, tts: boolean) => void;
  /** look target=pointer 时的归一化坐标来源（-1..1） */
  getPointer?: () => { x: number; y: number } | null;
  /** 覆盖/扩展内置 pose 预设 */
  presets?: Readonly<Record<string, PosePresetActions>>;
  /** v4.3 M3：内置 + 包内道具注册表；缺省使用内置道具 */
  getProps?: () => PropRegistry | undefined;
}

export class VrmCueAdapter implements CueSink {
  /** P3：场景 → 最近一次启动的行为；场景结束/被打断时据此停行为 */
  private readonly behaviorByScene = new Map<string, string>();
  /** 坐姿场景：结束/被打断时恢复站立，避免停在半空坐姿 */
  private readonly seatScenes = new Set<string>();
  /** v6.0 M3：道具状态机与挂载回收 */
  private readonly propCues: PropCueDriver;
  /** v6.9：剧本场景组（整组出现/收起，按场景引用计数） */
  private readonly sceneCues: SceneCueDriver;
  /** P8：场景 → 最近一次剧本动作；场景结束/被打断时停循环动作 */
  private readonly motionByScene = new Map<string, string>();
  /** v6.11：场景 → 最近一次缩放（场景结束按 returnOnEnd 回落） */
  private readonly scaleByScene = new Map<string, { returnOnEnd: boolean }>();
  /** v6.0 M2：走位/镜头执行器（按场景回收） */
  private readonly stageCues: StageCueDriver;
  private readonly deliveries = new CueDeliveryLog();

  getDeliveries() {
    return this.deliveries.snapshot();
  }

  constructor(private readonly options: VrmCueAdapterOptions) {
    this.stageCues = new StageCueDriver({
      controller: options.controller,
      getPointer: options.getPointer,
      warn: (message, ...args) => console.warn(message, ...args),
    });
    this.propCues = new PropCueDriver({
      controller: options.controller,
      getProps: options.getProps,
      warn: (message, ...args) => console.warn(message, ...args),
    });
    this.sceneCues = new SceneCueDriver({
      controller: options.controller,
      warn: (message, ...args) => console.warn(message, ...args),
    });
  }

  /** 场景结束（complete/preempt/cancel）：停掉本场景启动的行为与道具 */
  end(sceneId: string, _reason: SceneEndReason): void {
    if (this.seatScenes.delete(sceneId)) this.options.controller.setSeat?.(null);
    this.propCues.end(sceneId);
    this.sceneCues.end(sceneId);
    const motion = this.motionByScene.get(sceneId);
    if (motion) {
      this.motionByScene.delete(sceneId);
      // 另一个场景仍在使用同一动作时不抢停
      if (![...this.motionByScene.values()].includes(motion)) {
        this.options.controller.stopScriptMotion?.(motion);
      }
    }
    this.stageCues.end(sceneId);
    this.endScale(sceneId);
    const behavior = this.behaviorByScene.get(sceneId);
    if (!behavior) return;
    this.behaviorByScene.delete(sceneId);
    // 另一个场景仍在使用同一个行为时不抢停
    for (const other of this.behaviorByScene.values()) if (other === behavior) return;
    this.options.controller.stopBehavior?.(behavior, true);
  }

  execute(entry: CueLogEntry, random: () => number, envelope?: IntentEnvelope): void {
    const { cue } = entry;
    try {
      this.executeCue(entry, random);
      if (envelope) this.deliveries.push({
        intentId: envelope.intent.intentId, activityId: envelope.intent.activityId,
        sceneId: entry.sceneId, kind: cue.kind, channels: [...envelope.intent.channels],
        status: 'dispatched', at: Date.now(),
      });
    } catch (error) {
      if (envelope) this.deliveries.push({
        intentId: envelope.intent.intentId, activityId: envelope.intent.activityId,
        sceneId: entry.sceneId, kind: cue.kind, channels: [...envelope.intent.channels],
        status: 'failed', reason: error instanceof Error ? error.name : 'writer-error', at: Date.now(),
      });
      throw error;
    }
  }

  private executeCue(entry: CueLogEntry, random: () => number): void {
    const { cue } = entry;
    switch (cue.kind) {
      case 'pose':
        this.applyPreset(cue.preset, entry.sceneId);
        break;
      case 'gesture':
        this.gesture(cue.gesture, cue.intensity);
        break;
      case 'motion':
        this.motion(cue.motion, cue.loop, cue.fadeMs, entry.sceneId, cue.direction);
        break;
      case 'behavior':
        this.behavior(cue.behavior, entry.sceneId);
        break;
      case 'prop':
        this.propCues.apply(cue, entry.sceneId);
        break;
      case 'scene':
        this.sceneCues.apply(cue.scene, cue.action, entry.sceneId);
        break;
      case 'scale':
        this.scale(cue.to, cue.durationMs, cue.returnOnEnd, entry.sceneId);
        break;
      case 'expression':
        this.expression(cue.tag, cue.holdMs);
        break;
      case 'look':
        this.look(cue.target, cue.weight);
        break;
      case 'line':
        this.line(cue.pool, cue.ms, random);
        break;
      case 'speak':
        this.speak(cue.text, cue.pool, cue.tts, random);
        break;
      case 'move':
        this.stageCues.move(cue, entry.sceneId, random);
        break;
      case 'camera':
        this.stageCues.camera(cue, entry);
        break;
      default:
        // wait/branch 由 Director 展开；sound/effect/emit 仍由 Director 过滤
        console.warn('[VrmCueAdapter] 未实现的 cue:', cue.kind);
    }
  }

  private applyPreset(id: string, sceneId: string): void {
    const preset = this.options.presets?.[id] ?? BUILTIN_POSE_PRESETS[id];
    if (!preset) {
      console.warn('[VrmCueAdapter] 未知 pose 预设:', id);
      return;
    }
    const target = this.options.controller;
    if (preset.sleeping !== undefined) target.setSleeping?.(preset.sleeping);
    if (preset.faceAway !== undefined) target.setFaceAway?.(preset.faceAway);
    if (preset.seat !== undefined) {
      target.setSeat?.(preset.seat);
      if (preset.seat === null) this.seatScenes.delete(sceneId);
      else this.seatScenes.add(sceneId);
    }
    if (preset.squash) target.playSquash?.();
    if (preset.tap) target.tap?.();
  }

  /** holdMs=0 对应旧 executor 的 setExpression（常驻），否则走临时表情 */
  private expression(tag: ExpressionTag, holdMs?: number): void {
    if (holdMs === 0) {
      this.options.controller.setExpression?.(tag);
      return;
    }
    this.options.controller.flashExpression(tag, holdMs ?? DEFAULT_EXPRESSION_HOLD_MS);
  }

  private gesture(gesture: ScriptGesture, intensity?: number): void {
    if (this.options.controller.playGesture?.(gesture, intensity)) return;
    console.warn('[VrmCueAdapter] 控制器无程序化手势能力，跳过:', gesture);
  }

  private motion(
    motion: string,
    loop: boolean | undefined,
    fadeMs: number | undefined,
    sceneId: string,
    direction?: MotionDirection,
  ): void {
    if (!this.options.controller.playMotion?.(motion, { loop, fadeMs, direction })) {
      console.warn('[VrmCueAdapter] 控制器无指定动作能力，跳过:', motion, direction);
      return;
    }
    this.motionByScene.set(sceneId, motion);
  }

  private behavior(behavior: string, sceneId: string): void {
    const controller = this.options.controller;
    if (!controller.playBehaviorNow?.(behavior) && !controller.playBehavior?.(behavior)) {
      console.warn('[VrmCueAdapter] 控制器无分层行为能力，跳过:', behavior);
      return;
    }
    this.behaviorByScene.set(sceneId, behavior);
  }

  /** v6.11：桌宠模型缩放（舞台走布局缩放，不经过这里） */
  private scale(to: number, durationMs: number | undefined, returnOnEnd: boolean | undefined, sceneId: string): void {
    const controller = this.options.controller;
    if (!controller.setScale) {
      console.warn('[VrmCueAdapter] 控制器无表演缩放能力，跳过:', to);
      return;
    }
    controller.setScale(to, { durationMs: durationMs ?? 800 });
    this.scaleByScene.set(sceneId, { returnOnEnd: returnOnEnd ?? true });
  }

  /** 场景结束：没有其他场景占用缩放时，按 returnOnEnd 回落到 1 */
  private endScale(sceneId: string): void {
    const state = this.scaleByScene.get(sceneId);
    if (!state) return;
    this.scaleByScene.delete(sceneId);
    if (!state.returnOnEnd || this.scaleByScene.size > 0) return;
    this.options.controller.setScale?.(1, { durationMs: 600 });
  }

  private look(target: ScriptLookTarget, weight = 1): void {
    const controller = this.options.controller;
    if (!controller.setGaze) return;
    if (target === 'pointer') {
      const pointer = this.options.getPointer?.();
      if (pointer) {
        controller.setGaze(pointer.x * weight, pointer.y * weight);
        return;
      }
    }
    const [x, y] = LOOK_DIRECTIONS[target];
    controller.setGaze(x * weight, y * weight);
  }

  private line(pool: PetLinePoolId, ms: number | undefined, random: () => number): void {
    this.options.showSubtitle?.(pickPetLine(pool, random()), ms ?? DEFAULT_LINE_MS);
  }

  private speak(
    text: string | undefined,
    pool: PetLinePoolId | undefined,
    tts: boolean | undefined,
    random: () => number,
  ): void {
    if (text) {
      this.options.speakText?.(text, tts ?? true);
      return;
    }
    if (pool) {
      this.line(pool, undefined, random);
      return;
    }
    console.warn('[VrmCueAdapter] speak 缺少 text/pool');
  }
}
