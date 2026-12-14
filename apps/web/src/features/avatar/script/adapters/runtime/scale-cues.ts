import type { VrmCueTarget } from '../contracts';

/** 剧本缩放：按场景记录，全部场景结束后按 returnOnEnd 回落。 */
export class ScaleCueDriver {
  private readonly byScene = new Map<string, { returnOnEnd: boolean }>();

  constructor(private readonly controller: VrmCueTarget) {}

  apply(to: number, durationMs: number | undefined, returnOnEnd: boolean | undefined, sceneId: string): void {
    if (!this.controller.setScale) {
      console.warn('[VrmCueAdapter] 控制器无表演缩放能力，跳过:', to);
      return;
    }
    this.controller.setScale(to, { durationMs: durationMs ?? 800 });
    this.byScene.set(sceneId, { returnOnEnd: returnOnEnd ?? true });
  }

  end(sceneId: string): void {
    const state = this.byScene.get(sceneId);
    if (!state) return;
    this.byScene.delete(sceneId);
    if (!state.returnOnEnd || this.byScene.size > 0) return;
    this.controller.setScale?.(1, { durationMs: 600 });
  }
}
