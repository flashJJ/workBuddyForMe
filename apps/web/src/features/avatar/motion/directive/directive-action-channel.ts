import * as THREE from 'three';

interface DirectivePlayOptions {
  loop?: boolean;
  fadeMs?: number;
}

/** 单一 mixer 上的显式 VRMA action；与触摸 gesture、长按 hold 的身份分开。 */
export class DirectiveActionChannel {
  private action: THREE.AnimationAction | null = null;
  private requestKey: string | null = null;
  private assetId: string | null = null;
  private clip: THREE.AnimationClip | null = null;
  private readonly listeners = new Set<(requestKey: string, reason: 'completed' | 'stopped') => void>();

  constructor(
    private readonly mixer: THREE.AnimationMixer,
    private readonly getIdleAction: () => THREE.AnimationAction | null,
    private readonly returnToIdle: (from: THREE.AnimationAction | null) => void,
  ) {
    this.mixer.addEventListener('finished', this.onFinished);
  }

  get hasClip(): boolean { return this.action !== null; }
  get clipKey(): string | null { return this.requestKey; }
  get motionId(): string | null { return this.assetId; }
  get clipName(): string | null { return this.clip?.name ?? null; }

  play(requestKey: string, assetId: string, clip: THREE.AnimationClip, options: DirectivePlayOptions = {}): boolean {
    if (this.action) this.stop();
    const from = this.getIdleAction();
    const fadeSec = Math.max(0, options.fadeMs ?? 0) / 1000;
    const action = this.mixer.clipAction(clip);
    action.reset();
    action.setLoop(options.loop ? THREE.LoopRepeat : THREE.LoopOnce, options.loop ? Infinity : 1);
    action.clampWhenFinished = !options.loop;
    action.setEffectiveWeight(1);
    action.fadeIn(fadeSec);
    action.play();
    if (from && from !== action) from.crossFadeTo(action, fadeSec, false);
    this.action = action;
    this.requestKey = requestKey;
    this.assetId = assetId;
    this.clip = clip;
    return true;
  }

  /** key 命中 requestKey 或 assetId；不传 key 才停当前 directive。 */
  stop(key?: string): boolean {
    const action = this.action;
    if (!action) return false;
    if (key !== undefined && key !== this.requestKey && key !== this.assetId) return false;
    const requestKey = this.requestKey;
    const clip = this.clip;
    this.clear();
    action.fadeOut(0.15);
    action.stop();
    this.returnToIdle(action);
    if (clip) this.releaseClip(clip, action);
    if (requestKey) this.notify(requestKey, 'stopped');
    return true;
  }

  onSettled(listener: (requestKey: string, reason: 'completed' | 'stopped') => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  dispose(): void {
    const requestKey = this.requestKey;
    this.mixer.removeEventListener('finished', this.onFinished);
    const action = this.action;
    const clip = this.clip;
    this.clear();
    if (action) action.stop();
    if (clip) this.releaseClip(clip, action);
    if (requestKey) this.notify(requestKey, 'stopped');
    this.listeners.clear();
  }

  private clear(): void {
    this.action = null;
    this.requestKey = null;
    this.assetId = null;
    this.clip = null;
  }

  /** 等 finished 事件分派结束再释放，避免迭代中改 actions；同 clip 已重播则保留。 */
  private releaseClip(clip: THREE.AnimationClip, action: THREE.AnimationAction | null): void {
    queueMicrotask(() => {
      if (this.action && this.action.getClip() === clip) return;
      if (action?.isRunning()) return;
      this.mixer.uncacheClip(clip);
    });
  }

  private notify(requestKey: string, reason: 'completed' | 'stopped'): void {
    for (const listener of this.listeners) listener(requestKey, reason);
  }

  private readonly onFinished = (event: { action?: THREE.AnimationAction }): void => {
    if (!event.action || event.action !== this.action) return;
    const requestKey = this.requestKey;
    const action = this.action;
    const clip = this.clip;
    this.clear();
    this.returnToIdle(action);
    if (clip) this.releaseClip(clip, action);
    if (requestKey) this.notify(requestKey, 'completed');
  };
}
