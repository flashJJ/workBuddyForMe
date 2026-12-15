/** 剧本 motion 的按场景生命周期；VRMA 异步加载与旧程序化槽分开记录。 */
import type { MotionDirection } from '@wbfm/shared/schemas';
import type { VrmCueTarget } from '../contracts';
import { parseScriptMotionReference } from '../../../motion/directive/motion-reference';

interface ProceduralMotion {
  kind: 'procedural';
  id: string;
}

interface VrmaMotion {
  kind: 'vrma';
  id: string;
  requestKey: string;
  abort: AbortController;
}

type SceneMotion = ProceduralMotion | VrmaMotion;

let nextScriptVrmaSerial = 0;

export class MotionCueDriver {
  private readonly byScene = new Map<string, SceneMotion>();

  constructor(
    private readonly controller: VrmCueTarget,
    private readonly warn: (message: string, ...args: unknown[]) => void,
  ) {}

  play(
    rawId: string,
    options: { loop?: boolean; fadeMs?: number; direction?: MotionDirection },
    sceneId: string,
  ): string | undefined {
    const reference = parseScriptMotionReference(rawId);
    if (!reference) {
      this.warn('[VrmCueAdapter] 非法 motion 引用，跳过:', rawId);
      return 'invalid-motion-reference';
    }
    if (reference.kind === 'procedural') {
      if (!this.controller.playMotion?.(reference.id, options)) {
        this.warn('[VrmCueAdapter] 控制器无指定动作能力，跳过:', reference.id, options.direction);
        return 'unsupported-motion';
      }
      this.retireVrma(sceneId);
      this.byScene.set(sceneId, { kind: 'procedural', id: reference.id });
      return undefined;
    }
    return this.playVrma(reference.id, options, sceneId);
  }

  private retireVrma(sceneId: string): void {
    const previous = this.byScene.get(sceneId);
    if (previous?.kind !== 'vrma') return;
    previous.abort.abort();
    this.controller.stopVrmaDirective?.(previous.requestKey);
    this.byScene.delete(sceneId);
  }

  end(sceneId: string): void {
    const current = this.byScene.get(sceneId);
    if (!current) return;
    this.byScene.delete(sceneId);
    if (current.kind === 'vrma') {
      current.abort.abort();
      this.controller.stopVrmaDirective?.(current.requestKey);
      return;
    }
    // 另一个场景仍在使用同一程序化动作时不抢停；VRMA key 唯一，不做此合并。
    if ([...this.byScene.values()].some((item) => item.kind === 'procedural' && item.id === current.id)) return;
    this.controller.stopScriptMotion?.(current.id);
  }

  private playVrma(
    id: string,
    options: { loop?: boolean; fadeMs?: number; direction?: MotionDirection },
    sceneId: string,
  ): string | undefined {
    if (options.direction) {
      this.warn('[VrmCueAdapter] VRMA 暂无 direction 变体，已忽略方向:', id, options.direction);
    }
    // 无法从资产 ID 推断手部轨道；有任何持物请求/实例时整项跳过，绝不覆盖 prop:hold。
    const hold = this.controller.getHandProp?.() ?? null;
    if (hold) {
      this.warn('[VrmCueAdapter] 持物期间安全降级，跳过 VRMA（BoneMask 融合尚未启用）:', id, hold.hand);
      return 'prop-hold';
    }
    if (!this.controller.playVrmaDirective) {
      this.warn('[VrmCueAdapter] 当前形象不支持显式 VRMA，跳过:', id);
      return 'unsupported-vrma';
    }
    // 新请求已通过持物/能力门后才替换旧动作；失败跳过时保留旧归属。
    this.end(sceneId);
    const requestKey = `script-vrma:${++nextScriptVrmaSerial}`;
    const abort = new AbortController();
    const current: VrmaMotion = { kind: 'vrma', id, requestKey, abort };
    this.byScene.set(sceneId, current);
    void this.controller.playVrmaDirective(id, requestKey, {
      loop: options.loop,
      fadeMs: options.fadeMs,
      signal: abort.signal,
    }).then((result) => {
      if (this.byScene.get(sceneId) !== current || abort.signal.aborted || result.ok) return;
      if (result.reason === 'cancelled') return;
      this.warn('[VrmCueAdapter] VRMA 加载/播放失败:', id, result.reason ?? 'unknown', result.detail);
    }).catch((error: unknown) => {
      if (this.byScene.get(sceneId) !== current || abort.signal.aborted) return;
      this.warn('[VrmCueAdapter] VRMA 异步调用异常:', id, error instanceof Error ? error.name : 'unknown');
    });
    return undefined;
  }
}
