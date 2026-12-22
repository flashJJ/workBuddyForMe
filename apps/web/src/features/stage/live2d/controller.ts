import * as PIXI from 'pixi.js';
import { loadCubismCore } from '@/features/avatar';
import type { StageSlot } from '@wbfm/shared/schemas';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import type {
  PldModelConstructor,
  StageLive2dActor,
  StageLive2dOptions,
} from './types';
import { createStageLive2dEntries } from './stage-live2d-entries';
import { normalizePointer } from './stage-live2d-math';

/**
 * 舞台专用 Live2D 共享渲染器。
 *
 * 为什么不能每个角色一个 PIXI.Application：Cubism 的裁剪管理器在模块级共享
 * viewport/FBO，多个 WebGL 上下文会互相绑定对方的纹理与缓冲，结果只有第一个
 * canvas 能正常出画（控制台报 object does not belong to this context）。
 * 因此舞台把 2–4 个 Live2D 模型放进同一个应用/同一个上下文，按槽位布局。
 */

if (typeof window !== 'undefined') {
  (window as unknown as { PIXI: unknown }).PIXI = PIXI;
}

export interface StageLive2dController {
  update(actors: StageLive2dActor[], options: StageLive2dOptions): void;
  tap(slot: StageSlot): void;
  /** 剧场 cue：统一走模型 Tap 组，模型未就绪时排队等加载 */
  playCue(slot: StageSlot, cue: StageMotionCue): void;
  dispose(): void;
}

export async function createStageLive2dController(
  host: HTMLElement,
): Promise<StageLive2dController> {
  // pld 的 cubism4 入口在模块求值时就读取全局 Live2DCubismCore，必须先注入再动态加载
  await loadCubismCore();
  const { Live2DModel } = await import('pixi-live2d-display/cubism4');
  const ModelCtor = Live2DModel as unknown as PldModelConstructor;

  const app = new PIXI.Application({
    width: host.clientWidth || 1280,
    height: host.clientHeight || 800,
    backgroundAlpha: 0,
    antialias: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
    clearBeforeRender: true,
  });
  const view = app.view as HTMLCanvasElement;
  view.style.width = '100%';
  view.style.height = '100%';
  view.style.display = 'block';
  view.style.touchAction = 'none';
  host.appendChild(view);
  app.stage.sortableChildren = true;

  const entries = createStageLive2dEntries({
    host,
    stage: app.stage,
    renderer: app.renderer,
    ModelCtor,
  });

  app.ticker.add(() => entries.tick());

  const onPointerMove = (event: PointerEvent) => {
    const pointer = normalizePointer(host.getBoundingClientRect(), event.clientX, event.clientY);
    if (pointer) entries.setPointer(pointer.nx, pointer.ny);
  };
  window.addEventListener('pointermove', onPointerMove);

  const resizeObserver = new ResizeObserver(() => {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (width && height) app.renderer.resize(width, height);
    entries.layoutAll();
  });
  resizeObserver.observe(host);

  return {
    update: (actors, next) => entries.update(actors, next),

    tap: (slot) => entries.tap(slot),

    playCue: (slot, cue) => entries.playCue(slot, cue),

    dispose() {
      entries.dispose();
      window.removeEventListener('pointermove', onPointerMove);
      resizeObserver.disconnect();
      app.destroy(false, { children: true });
    },
  };
}
