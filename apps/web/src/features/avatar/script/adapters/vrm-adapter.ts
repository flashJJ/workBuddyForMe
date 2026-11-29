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
  type ScriptPropAction,
} from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import { LOOK_DIRECTIONS } from '../../animation';
import { PROPS, type PropRegistry } from '../../vrm/props/prop-manifest';
import type { CueLogEntry, CueSink, SceneEndReason } from '../director';
import {
  BUILTIN_POSE_PRESETS,
  type PosePresetActions,
  type VrmCueTarget,
} from './contracts';
import { StageCueDriver } from './stage-cues';

export { BUILTIN_POSE_PRESETS };
export type { PosePresetActions, VrmCueTarget };

export const DEFAULT_EXPRESSION_HOLD_MS = 2000;
export const DEFAULT_LINE_MS = 3200;

/** v6.0 新增道具交互动作：M3 之前只接受契约，不执行 */
const V6_PROP_ACTIONS: ReadonlySet<ScriptPropAction> = new Set([
  'hold',
  'use',
  'give',
  'place',
  'put-away',
]);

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
  /** S3：场景 → 已挂载道具；场景结束/被打断时按本场景清理 */
  private readonly propScenes = new Map<string, Set<string>>();
  /** P8：场景 → 最近一次剧本动作；场景结束/被打断时停循环动作 */
  private readonly motionByScene = new Map<string, string>();
  /** v6.0 M2：走位/镜头执行器（按场景回收） */
  private readonly stageCues: StageCueDriver;

  constructor(private readonly options: VrmCueAdapterOptions) {
    this.stageCues = new StageCueDriver({
      controller: options.controller,
      getPointer: options.getPointer,
      warn: (message, ...args) => console.warn(message, ...args),
    });
  }

  /** 场景结束（complete/preempt/cancel）：停掉本场景启动的行为与道具 */
  end(sceneId: string, _reason: SceneEndReason): void {
    if (this.seatScenes.delete(sceneId)) this.options.controller.setSeat?.(null);
    const props = this.propScenes.get(sceneId);
    if (props) {
      this.propScenes.delete(sceneId);
      const registry = this.options.getProps?.() ?? PROPS;
      for (const id of props) {
        // 另一个场景仍在使用同一道具时不抢卸
        if ([...this.propScenes.values()].some((set) => set.has(id))) continue;
        const spec = registry[id];
        if (spec?.kind === 'stage') void this.options.controller.showProp?.(id, false);
        else void this.options.controller.attachProp?.(id, false);
      }
    }
    const motion = this.motionByScene.get(sceneId);
    if (motion) {
      this.motionByScene.delete(sceneId);
      // 另一个场景仍在使用同一动作时不抢停
      if (![...this.motionByScene.values()].includes(motion)) {
        this.options.controller.stopScriptMotion?.(motion);
      }
    }
    this.stageCues.end(sceneId);
    const behavior = this.behaviorByScene.get(sceneId);
    if (!behavior) return;
    this.behaviorByScene.delete(sceneId);
    // 另一个场景仍在使用同一个行为时不抢停
    for (const other of this.behaviorByScene.values()) if (other === behavior) return;
    this.options.controller.stopBehavior?.(behavior, true);
  }

  execute(entry: CueLogEntry, random: () => number): void {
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
        this.prop(cue.prop, cue.action, entry.sceneId, cue.pair !== undefined);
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

  /** S3/S4：手持道具 attach/detach，场景道具 show/hide；动作与 kind 必须匹配 */
  private prop(
    id: string,
    action: ScriptPropAction,
    sceneId: string,
    hasPair = false,
  ): void {
    // v6.0 M0：交互动作与组合道具先冻结契约，M3 接线前整体跳过（避免误 attach）
    if (V6_PROP_ACTIONS.has(action) || hasPair) {
      console.warn('[VrmCueAdapter] 道具交互待 M3 接线，跳过:', id, action);
      return;
    }
    const spec = (this.options.getProps?.() ?? PROPS)[id];
    if (!spec) {
      console.warn('[VrmCueAdapter] 未登记道具，跳过:', id);
      return;
    }
    const stage = action === 'show' || action === 'hide';
    if (stage !== (spec.kind === 'stage')) {
      console.warn('[VrmCueAdapter] 道具动作与类型不匹配，跳过:', id, action);
      return;
    }
    const controller = this.options.controller;
    const apply = spec.kind === 'stage' ? controller.showProp : controller.attachProp;
    if (!apply) {
      console.warn('[VrmCueAdapter] 控制器无对应道具能力，跳过:', id, action);
      return;
    }
    const on = action === 'attach' || action === 'show';
    void apply.call(controller, id, on);
    const props = this.propScenes.get(sceneId) ?? new Set<string>();
    if (on) props.add(id);
    else props.delete(id);
    if (props.size > 0) this.propScenes.set(sceneId, props);
    else this.propScenes.delete(sceneId);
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
