/**
 * v3.0 剧本引擎 T0.4：VRM 适配器。
 *
 * 把 Director 的 cue 映射到现有 VrmController 公开能力（零改动控制器）：
 * pose → squash/tap 预设，expression → flashExpression，look → setGaze，line/speak → 字幕/TTS。
 * 控制器尚未提供的程序化手势 / 指定动作走可选方法，缺失时 warn 跳过，不中断整场。
 */
import type { IntentEnvelope, ScriptGesture } from '@wbfm/shared/schemas';
import type { CueLogEntry, CueSink, SceneEndReason } from '../director';
import { BUILTIN_POSE_PRESETS } from './contracts';
import { PropCueDriver } from './prop-cues';
import { SceneCueDriver } from './scene-cues';
import { StageCueDriver } from './stage-cues';
import { CueDeliveryLog } from '../intent/cue-delivery';
import { errorName, recordCueDelivery } from './runtime/cue-execution';
import { ClaimLeaseTimers } from './runtime/claim-leases';
import { ScaleCueDriver } from './runtime/scale-cues';
import { MotionCueDriver } from './runtime/motion-cues';
import { expressionCue, lineCue, lookCue, speakCue } from './runtime/cue-emitters';
import type { VrmCueAdapterOptions } from './runtime/vrm-adapter-options';

export { BUILTIN_POSE_PRESETS };
export type { PosePresetActions, VrmCueTarget } from './contracts';
export { DEFAULT_EXPRESSION_HOLD_MS, DEFAULT_LINE_MS } from './runtime/vrm-adapter-options';

export class VrmCueAdapter implements CueSink {
  /** P3：场景 → 最近一次启动的行为；场景结束/被打断时据此停行为 */
  private readonly behaviorByScene = new Map<string, string>();
  /** 坐姿场景：结束/被打断时恢复站立，避免停在半空坐姿 */
  private readonly seatScenes = new Set<string>();
  /** v6.0 M3：道具状态机与挂载回收 */
  private readonly propCues: PropCueDriver;
  /** v6.9：剧本场景组（整组出现/收起，按场景引用计数） */
  private readonly sceneCues: SceneCueDriver;
  /** P8/U3-3b：场景动作与 VRMA 加载归属；场景结束/被打断时精确停止 */
  private readonly motionCues: MotionCueDriver;
  private readonly scaleCues: ScaleCueDriver;
  /** v6.0 M2：走位/镜头执行器（按场景回收） */
  private readonly stageCues: StageCueDriver;
  private readonly deliveries = new CueDeliveryLog();
  private readonly claimLeases: ClaimLeaseTimers;

  getDeliveries() {
    return this.deliveries.snapshot();
  }

  constructor(private readonly options: VrmCueAdapterOptions) {
    this.claimLeases = new ClaimLeaseTimers(options.cueSession);
    this.motionCues = new MotionCueDriver(options.controller, (message, ...args) => console.warn(message, ...args));
    this.scaleCues = new ScaleCueDriver(options.controller);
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
  end(sceneId: string, _reason: SceneEndReason, activityId?: string): void {
    if (activityId) this.options.cueSession?.release(activityId);
    this.claimLeases.clearActivity(activityId);
    if (this.seatScenes.delete(sceneId)) this.options.controller.setSeat?.(null);
    this.propCues.end(sceneId);
    this.sceneCues.end(sceneId);
    this.motionCues.end(sceneId);
    this.stageCues.end(sceneId);
    this.scaleCues.end(sceneId);
    const behavior = this.behaviorByScene.get(sceneId);
    if (!behavior) return;
    this.behaviorByScene.delete(sceneId);
    // 另一个场景仍在使用同一个行为时不抢停
    for (const other of this.behaviorByScene.values()) if (other === behavior) return;
    this.options.controller.stopBehavior?.(behavior, true);
  }

  execute(entry: CueLogEntry, random: () => number, envelope?: IntentEnvelope): void {
    const decision = envelope && this.options.cueSession
      ? this.options.cueSession.submit(envelope)
      : { accepted: true as const };
    if (!decision.accepted) {
      recordCueDelivery({
        log: this.deliveries, entry, envelope,
        status: decision.kind === 'degraded' ? 'degraded' : 'conflict',
        reason: decision.reason,
      });
      return;
    }
    try {
      const degradedReason = this.executeCue(entry, random);
      this.claimLeases.schedule(envelope);
      recordCueDelivery({
        log: this.deliveries, entry, envelope,
        status: degradedReason ? 'degraded' : 'dispatched',
        ...(degradedReason ? { reason: degradedReason } : {}),
      });
    } catch (error) {
      recordCueDelivery({
        log: this.deliveries, entry, envelope, status: 'failed', reason: errorName(error),
      });
      throw error;
    }
  }

  private executeCue(entry: CueLogEntry, random: () => number): string | undefined {
    const { cue } = entry;
    switch (cue.kind) {
      case 'pose':
        this.applyPreset(cue.preset, entry.sceneId);
        break;
      case 'gesture':
        this.gesture(cue.gesture, cue.intensity);
        break;
      case 'motion': {
        const reason = this.motionCues.play(cue.motion, {
          loop: cue.loop, fadeMs: cue.fadeMs, direction: cue.direction,
        }, entry.sceneId);
        if (reason) return reason;
        break;
      }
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
        this.scaleCues.apply(cue.to, cue.durationMs, cue.returnOnEnd, entry.sceneId);
        break;
      case 'expression':
        expressionCue(this.options, cue.tag, cue.holdMs);
        break;
      case 'look':
        lookCue(this.options, cue.target, cue.weight);
        break;
      case 'line':
        lineCue(this.options, cue.pool, cue.ms, random);
        break;
      case 'speak':
        speakCue(this.options, cue.text, cue.pool, cue.tts, random);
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
    return undefined;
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

  private gesture(gesture: ScriptGesture, intensity?: number): void {
    if (this.options.controller.playGesture?.(gesture, intensity)) return;
    console.warn('[VrmCueAdapter] 控制器无程序化手势能力，跳过:', gesture);
  }

  private behavior(behavior: string, sceneId: string): void {
    const controller = this.options.controller;
    if (!controller.playBehaviorNow?.(behavior) && !controller.playBehavior?.(behavior)) {
      console.warn('[VrmCueAdapter] 控制器无分层行为能力，跳过:', behavior);
      return;
    }
    this.behaviorByScene.set(sceneId, behavior);
  }

}
