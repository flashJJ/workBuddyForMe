import type { VRM } from '@pixiv/three-vrm';
import {
  createDirectiveMotionLoader,
  createVrmaGltfLoader,
  type DirectiveMotionLoader,
} from '../../motion/directive/directive-motion';
import type { MotionMixer } from '../vrm-motion-mixer';

export interface VrmDirectivePlayOptions {
  loop?: boolean;
  fadeMs?: number;
  signal?: AbortSignal;
  purpose?: 'story' | 'preview';
}

export type VrmDirectivePlayResult =
  | {
      ok: true;
      completion: 'completed' | 'loop-started' | 'stopped';
      clipName: string | null;
      durationMs: number | null;
    }
  | { ok: false; reason?: string; detail: string };

/** 显式 vrma: 的加载/播放/取消编排；不负责目录 UI 或随机待机池。 */
export class VrmDirectivePlayer {
  private readonly loader: DirectiveMotionLoader;
  private disposed = false;

  constructor(
    private readonly mixer: MotionMixer,
    getVrm: () => VRM | null,
    getRig: () => 'vrm0' | 'vrm1' | 'live2d' | undefined,
    loader?: DirectiveMotionLoader,
  ) {
    this.loader = loader ?? createDirectiveMotionLoader({
      loader: createVrmaGltfLoader(),
      getVrm,
      getRig,
    });
  }

  async play(
    id: string,
    requestKey: string,
    options: VrmDirectivePlayOptions = {},
  ): Promise<VrmDirectivePlayResult> {
    if (this.disposed) return { ok: false, reason: 'unsupported-rig', detail: 'VRM 已销毁' };
    if (options.signal?.aborted) return { ok: false, reason: 'cancelled', detail: '表演已取消' };
    const loaded = await this.loader.load(id, options.signal, options.purpose);
    if (!loaded.ok) return { ok: false, reason: loaded.reason, detail: loaded.detail };
    if (this.disposed || options.signal?.aborted) {
      return { ok: false, reason: 'cancelled', detail: '表演已取消' };
    }
    this.mixer.playDirectiveClip(requestKey, id, loaded.clip, options);
    const clipName = loaded.clip.name.trim() ? loaded.clip.name : null;
    const durationMs = Number.isFinite(loaded.clip.duration) && loaded.clip.duration > 0
      ? Math.round(loaded.clip.duration * 1000)
      : null;
    if (options.loop) {
      return { ok: true, completion: 'loop-started', clipName, durationMs };
    }

    let settleReason: 'completed' | 'stopped' = 'stopped';
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (settledKey?: string, reason?: 'completed' | 'stopped') => {
        if (settled || (settledKey !== undefined && settledKey !== requestKey)) return;
        settled = true;
        if (reason) settleReason = reason;
        options.signal?.removeEventListener('abort', onAbort);
        unsubscribe();
        resolve();
      };
      const onAbort = () => {
        this.stop(requestKey);
        finish(requestKey, 'stopped');
      };
      const unsubscribe = this.mixer.onDirectiveSettled(finish);
      if (options.signal?.aborted) onAbort();
      else options.signal?.addEventListener('abort', onAbort, { once: true });
    });
    if (options.signal?.aborted) {
      return { ok: false, reason: 'cancelled', detail: '表演已取消' };
    }
    return { ok: true, completion: settleReason, clipName, durationMs };
  }

  /** requestKey 精确匹配；旧调用只给资产 ID 时由 mixer 按 assetId 匹配。 */
  stop(requestKey?: string): boolean {
    return !this.disposed && this.mixer.stopDirectiveClip(requestKey);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loader.invalidate();
  }
}
