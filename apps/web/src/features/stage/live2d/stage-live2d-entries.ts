import type * as PIXI from 'pixi.js';
import {
  DEFAULT_EXPRESSION,
  getAvatarModel,
  Live2dMicrodynamics,
  type ExpressionTag,
} from '@/features/avatar';
import type { StageSlot } from '@wbfm/shared/schemas';
import type { StageMotionCue } from '../theater/stage-motion-cue';
import { desiredAutoUpdate, syncAutoUpdate } from './auto-update';
import type {
  PldModel,
  PldModelConstructor,
  StageLive2dActor,
  StageLive2dOptions,
} from './types';
import {
  IDLE_QUIET_MS,
  computeModelTransform,
  idleDelay,
  lipLevel,
} from './stage-live2d-math';

interface Entry {
  slot: StageSlot;
  modelId: string;
  spec: ReturnType<typeof getAvatarModel>;
  model: PldModel | null;
  micro: Live2dMicrodynamics;
  idleTimer: ReturnType<typeof setTimeout> | null;
  /** 模型加载中：update 高频调用（拖拽）时避免并发重复加载同一角色 */
  loading: boolean;
  /** 加载代次：每次加载/销毁自增，旧加载回来时据此丢弃 */
  token: number;
  actor: StageLive2dActor | null;
  lastSpeechAt: number;
  lastExpression: ExpressionTag | null;
  /** 已写入 pld 的 autoUpdate；null=新模型/已销毁，首次写入才触达 setter */
  appliedAutoUpdate: boolean | null;
  /** 模型未就绪时暂存的剧场 cue，加载完成后补播一次 */
  pendingCue: StageMotionCue | null;
}

export interface StageLive2dEntries {
  update(actors: StageLive2dActor[], options: StageLive2dOptions): void;
  tick(): void;
  setPointer(nx: number, ny: number): void;
  layoutAll(): void;
  tap(slot: StageSlot): void;
  playCue(slot: StageSlot, cue: StageMotionCue): void;
  dispose(): void;
}

/** 舞台 Live2D 槽位条目管理：加载代次、布局/表情/待机、口型与指针微动 */
export function createStageLive2dEntries(input: {
  host: HTMLElement;
  stage: PIXI.Container;
  renderer: { readonly width: number; readonly height: number };
  ModelCtor: PldModelConstructor;
}): StageLive2dEntries {
  const { host, stage, renderer, ModelCtor } = input;
  const entries = new Map<StageSlot, Entry>();
  let disposed = false;
  let options: StageLive2dOptions = { powerMode: 'live', focus: null };

  function destroyEntry(entry: Entry): void {
    entry.token += 1;
    entry.loading = false;
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
    try { entry.model?.destroy(); } catch { /* best-effort */ }
    entry.model = null;
    entry.appliedAutoUpdate = null;
    entry.pendingCue = null;
  }

  /** 播一次 Tap 组动作；动作组缺失时 pld 内部静默失败 */
  function playEntryCue(entry: Entry): void {
    if (!entry.model) return;
    void entry.model.motion(entry.spec.tapGroup).catch(() => {
      /* 动作组缺失时 pld 内部静默失败，不阻断后续待机与点击 */
    });
  }

  function applyLayout(entry: Entry): void {
    const model = entry.model;
    const actor = entry.actor;
    if (!model || !actor) return;
    const stageW = host.clientWidth || renderer.width;
    const stageH = host.clientHeight || renderer.height;
    const transform = computeModelTransform({
      layout: actor.layout,
      originalWidth: model.internalModel.originalWidth,
      originalHeight: model.internalModel.originalHeight,
      stageW,
      stageH,
    });
    if (!transform) return;
    model.scale.set(transform.scale);
    model.x = transform.x;
    model.y = transform.y;
    model.zIndex = transform.zIndex;
    // 只能差量写入：pld 的 setter 每次赋 true 都会再注册一次 ticker（拖动即失速）
    entry.appliedAutoUpdate = syncAutoUpdate(
      model,
      entry.appliedAutoUpdate,
      desiredAutoUpdate(options.powerMode, options.focus, entry.slot),
    );
  }

  function applyExpression(entry: Entry): void {
    const model = entry.model;
    const actor = entry.actor;
    if (!model || !actor || entry.lastExpression === actor.expression) return;
    entry.lastExpression = actor.expression;
    const name =
      entry.spec.expressions[actor.expression] ?? entry.spec.expressions[DEFAULT_EXPRESSION];
    if (name) void model.expression(name);
  }

  function scheduleIdle(entry: Entry): void {
    if (disposed) return;
    // 单链守卫：已有待机定时器时不再叠加，否则动作回调会指数级堆积（表现为动画失速）
    if (entry.idleTimer) return;
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      const model = entry.model;
      if (!model || disposed) return;
      const quiet = performance.now() - entry.lastSpeechAt > IDLE_QUIET_MS;
      if (model.autoUpdate && quiet) {
        void model.motion(entry.spec.idleGroup).then(() => scheduleIdle(entry));
      } else {
        scheduleIdle(entry);
      }
    }, idleDelay());
  }

  async function load(entry: Entry): Promise<void> {
    // 每次加载占用新的代次并置加载标记：拖拽期间 update 高频触发也只会有一次在途加载
    const token = ++entry.token;
    entry.loading = true;
    try {
      const model = await ModelCtor.from(entry.spec.url, { autoInteract: false });
      if (disposed || entry.token !== token) {
        model.destroy();
        return;
      }
      entry.model?.destroy();
      entry.model = model;
      entry.appliedAutoUpdate = null;
      model.anchor.set(0.5, 1);
      stage.addChild(model as unknown as PIXI.DisplayObject);
      const name = entry.spec.expressions[DEFAULT_EXPRESSION];
      if (name) await model.expression(name);
      entry.lastExpression = DEFAULT_EXPRESSION;
      applyLayout(entry);
      applyExpression(entry);
      scheduleIdle(entry);
      const pending = entry.pendingCue;
      entry.pendingCue = null;
      if (pending) playEntryCue(entry);
    } catch {
      /* 单个模型加载失败不拖垮其他角色；错误由控制台诊断 */
    } finally {
      if (entry.token === token) entry.loading = false;
    }
  }

  function ensureEntry(actor: StageLive2dActor): Entry {
    let entry = entries.get(actor.slot);
    if (!entry) {
      entry = {
        slot: actor.slot,
        modelId: actor.modelId,
        spec: getAvatarModel(actor.modelId),
        model: null,
        micro: new Live2dMicrodynamics(),
        idleTimer: null,
        loading: false,
        token: 0,
        actor,
        lastSpeechAt: 0,
        lastExpression: null,
        appliedAutoUpdate: null,
        pendingCue: null,
      };
      entries.set(actor.slot, entry);
    }
    if (entry.modelId !== actor.modelId) {
      destroyEntry(entry);
      entry.modelId = actor.modelId;
      entry.spec = getAvatarModel(actor.modelId);
      entry.lastExpression = null;
    }
    entry.actor = actor;
    if (!entry.model && !entry.loading) void load(entry);
    applyLayout(entry);
    applyExpression(entry);
    return entry;
  }

  return {
    update(actors, next) {
      options = next;
      const keep = new Set(actors.map((actor) => actor.slot));
      for (const [slot, entry] of entries) {
        if (keep.has(slot)) continue;
        destroyEntry(entry);
        entries.delete(slot);
      }
      for (const actor of actors) ensureEntry(actor);
    },

    tick() {
      for (const entry of entries.values()) {
        const model = entry.model;
        const actor = entry.actor;
        if (!model || !actor || !model.autoUpdate) continue;
        const level = actor.getLevel();
        model.internalModel.coreModel.setParameterValueById(entry.spec.lipParam, lipLevel(level));
        if (level > 0.02) entry.lastSpeechAt = performance.now();
        entry.micro.update(
          model.internalModel.coreModel,
          performance.now() - entry.lastSpeechAt > IDLE_QUIET_MS,
        );
      }
    },

    setPointer(nx, ny) {
      for (const entry of entries.values()) entry.micro.setPointer(nx, ny);
    },

    layoutAll() {
      for (const entry of entries.values()) applyLayout(entry);
    },

    tap(slot) {
      const entry = entries.get(slot);
      if (entry?.model) void entry.model.motion(entry.spec.tapGroup);
    },

    playCue(slot, cue) {
      const entry = entries.get(slot);
      if (!entry) return;
      if (!entry.model) {
        entry.pendingCue = cue;
        return;
      }
      playEntryCue(entry);
    },

    dispose() {
      disposed = true;
      for (const entry of entries.values()) destroyEntry(entry);
      entries.clear();
    },
  };
}
