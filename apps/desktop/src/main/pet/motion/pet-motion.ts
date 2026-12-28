import {
  PET_WINDOW_HEIGHT,
  PET_WINDOW_WIDTH,
  type CursorPoint,
} from '../pet-window';
import { PetDragController, type PetDragWindow } from '../pet-drag-controller';
import { PetThrowController } from '../pet-throw-controller';
import { PetSitController, type PetSitWindow } from '../../pet-sit/pet-sit-controller';
import { readDisplayBounds, readWorkArea } from '../../pet-sit/display-info';
import {
  WindowEdgeTransitionDriver,
  mapMotionStopToAnchorReason,
  planWindowEdgeTransition,
  resolveAnchorProbeDeps,
  type EdgeTransitionPlanInput,
  type TransitionStartMeta,
  type TransitionDriveWindow,
  type WindowAnchorSnapshot,
  type WindowEdgeTransitionEvent,
} from '../../pet-sit/window-anchor';
import type { PetWindowAnchorReason } from '@wbfm/shared/pet';
import type { PetManagerDeps } from '../pet-types';
import type { Rect } from '../pet-state';
import {
  PET_MOTION_MIN_INTERVAL_MS, PET_MOTION_PRIORITY, PetWindowMotionArbiter,
  type PetMotionSource, type PetMotionWindow,
} from './pet-window-motion-arbiter';
import {
  PetRoamingController, type RoamMotionRequestInput, type RoamSnapshot,
  type RoamStartOptions, type RoamStepEvent, type RoamTurnEvent,
} from './pet-roaming';
import { hasContentInsets, type PetContentInsets } from './bounds/pet-content-insets';

interface PetMotionOptions {
  deps: PetManagerDeps;
  getCursor(): CursorPoint;
  /** 拖拽/滑行/坐立稳定后回写位置（与具体控制器窗口类型无关，只依赖 getBounds） */
  persist(win: PetDragWindow | PetSitWindow): void;
  forceInteractive(): void;
  /** 当前规范窗口尺寸（含舒适缩放）；缺省用基础尺寸 */
  getFixedSize?: () => { width: number; height: number };
  /** 可见 VRM 内容框内缩（DIP）；漫游边缘回弹/夹紧按内容框而不是透明大窗 */
  getContentInsets?: () => PetContentInsets | null;
  /** 桌宠漫步起步/折返转身等待（ms） */
  roamTurnDelayMs?: number;
  onRoamTurn?: (event: RoamTurnEvent) => void;
  onRoamStep?: (event: RoamStepEvent) => void;
  onRoamStateChange?: (snapshot: RoamSnapshot) => void;
  /** v7.11 Task 3：窗口锚点/转场状态（由 PetManager 经 pet IPC 广播） */
  onAnchorStateChange?: (snapshot: WindowAnchorSnapshot) => void;
  /** v7.11 Task 5：暂停矩阵判定（由 PetManager 注入，复用漫游暂停信号源） */
  shouldPauseAnchor?: () => boolean;
  onTransitionState?: (event: WindowEdgeTransitionEvent) => void;
  /** v7.11 Task 3：跨屏转场淡出/淡入（缺省跳过视觉淡出） */
  fadeWindow?: (win: PetDragWindow, opacity: number) => void;
}

interface PetMotionControllers {
  drag: PetDragController;
  thrower: PetThrowController;
  sit: PetSitController;
  roam: PetRoamingController;
  transition: WindowEdgeTransitionDriver;
  arbiter: PetWindowMotionArbiter;
  startRoam: (win: PetDragWindow | null, options?: RoamStartOptions) => boolean;
  stopRoam: (reason?: string) => void;
  startEdgeTransition: (
    win: PetDragWindow | null,
    input: Omit<EdgeTransitionPlanInput, 'currentBounds' | 'petSize'>,
    meta: TransitionStartMeta,
  ) => boolean;
  stopEdgeTransition: (reason?: PetWindowAnchorReason) => void;
}

/** 拖拽 / 抛掷 / 坐立 / 漫步统一装配：所有写窗请求经仲裁者，单测可用注入窗口直接驱动。 */
export function createPetMotionControllers(opts: PetMotionOptions): PetMotionControllers {
  const { deps } = opts;
  // 桌宠窗尺寸随舒适缩放变化：拖拽/滑行必须钉住当前规范尺寸，
  // 否则回写基础尺寸会把 130% 等缩放效果抹掉（v6.18 修复）。
  const fixedSize = opts.getFixedSize ?? (() => ({ width: PET_WINDOW_WIDTH, height: PET_WINDOW_HEIGHT }));
  const toMotionWindow = (win: { isDestroyed(): boolean; getBounds(): Rect; setBounds?(b: Rect): void; setPosition?(x: number, y: number): void }): PetMotionWindow =>
    win as PetMotionWindow;
  const arbiter = new PetWindowMotionArbiter({
    getFixedSize: fixedSize,
    getWorkArea: (bounds) => readWorkArea(deps, bounds),
    getDisplayId: deps.getWindowDisplayId ? (bounds) => deps.getWindowDisplayId!(bounds) : undefined,
    now: deps.now,
    setTimeout: deps.setTimeout,
    clearTimeout: deps.clearTimeout,
    log: (message) => process.stdout.write(`[pet-motion] ${message}\n`),
  });
  let seq = 0;
  const nextId = (source: PetMotionSource) =>
    `${source}-${arbiter.currentWindowGeneration()}-${++seq}`;
  const acquire = (
    source: PetMotionSource,
    extra: {
      movementId?: string; pathDip?: RoamMotionRequestInput['pathDip'];
      speedDip?: number; crossDisplay?: boolean; allowedDisplayId?: string | null;
      contentInsets?: PetContentInsets;
    } = {},
  ): string | null => {
    const { movementId, ...requestExtra } = extra;
    const id = movementId ?? nextId(source);
    const result = arbiter.begin({
      movementId: id,
      windowGeneration: arbiter.currentWindowGeneration(),
      source,
      priority: PET_MOTION_PRIORITY[source],
      ...requestExtra,
    }, {
      onStop: () => { arbiter.release(id); },
    });
    return result.ok ? id : null;
  };
  // 控制器互相引用（拖拽抢占抛掷/坐立/漫游）：用对象槽位承载，避免 prefer-const 与 TDZ。
  const ctl = {} as {
    drag: PetDragController;
    thrower: PetThrowController;
    sit: PetSitController;
    roam: PetRoamingController;
    transition: WindowEdgeTransitionDriver;
  };
  arbiter.registerStopHandler('drag', () => ctl.drag.end(null));
  arbiter.registerStopHandler('throw', () => ctl.thrower.stop());
  arbiter.registerStopHandler('sit', () => ctl.sit.stop());
  arbiter.registerStopHandler('roam', () => ctl.roam.stop('preempted'));
  arbiter.registerStopHandler('transition', (reason) => ctl.transition.stop(mapMotionStopToAnchorReason(reason)));

  ctl.thrower = new PetThrowController({
    setInterval: deps.setInterval, clearInterval: deps.clearInterval,
    getWorkArea: (bounds) => readWorkArea(deps, bounds),
    getFixedSize: fixedSize,
    ...(opts.getContentInsets ? { getContentInsets: opts.getContentInsets } : {}),
    onSettle: opts.persist,
    frameMs: PET_MOTION_MIN_INTERVAL_MS,
    beginMotion: (_win, contentInsets) => acquire('throw', {
      ...(hasContentInsets(contentInsets) ? { contentInsets } : {}),
    }),
    endMotion: (id) => { arbiter.release(id); },
    applyBounds: (win, id, bounds) => arbiter.writeBounds(toMotionWindow(win), id, bounds),
    // 真机排查用（滑行/贴边的调用与坐标轨迹）
    log: (message) => process.stdout.write(`[pet-throw] ${message}\n`),
  });
  const anchorFixtures = deps.listWindows
    ? {
        listWindows: deps.listWindows,
        getWorkArea: (bounds: Rect) => readWorkArea(deps, bounds),
        getDisplayBounds: (bounds: Rect) => readDisplayBounds(deps, bounds),
        ...(deps.getWindowDisplayId ? { getDisplayId: deps.getWindowDisplayId } : {}),
      }
    : {};
  const anchorDeps = resolveAnchorProbeDeps({
    ...(deps.probeWindowAnchor ? { probeWindow: deps.probeWindowAnchor } : {}),
    ...(deps.readWindowAnchorRect ? { readWindowRect: deps.readWindowAnchorRect } : {}),
    ...(deps.resolveAnchorMonitor ? { resolveMonitor: deps.resolveAnchorMonitor } : {}),
    fixtures: anchorFixtures,
  });
  ctl.sit = new PetSitController({
    getFixedSize: fixedSize,
    getWorkArea: (bounds) => readWorkArea(deps, bounds),
    getDisplayBounds: (bounds) => readDisplayBounds(deps, bounds),
    listWindows: deps.listWindows,
    probeWindow: anchorDeps.probeWindow,
    readWindowRect: anchorDeps.readRect,
    resolveMonitor: anchorDeps.resolveMonitor,
    getPetWindowGeneration: () => arbiter.currentWindowGeneration(),
    ...(deps.getWindowDisplayId ? { getWindowDisplayId: deps.getWindowDisplayId } : {}),
    setInterval: deps.setInterval, clearInterval: deps.clearInterval,
    now: deps.now,
    onSettle: opts.persist,
    ...(opts.onAnchorStateChange ? { onAnchorStateChange: opts.onAnchorStateChange } : {}),
    ...(opts.shouldPauseAnchor ? { shouldPauseAnchor: opts.shouldPauseAnchor } : {}),
    // 窗边锚点目标可能随目标窗口跨显示移动；合法性由 tracker 按目标显示器几何校验，仲裁层不再按旧显示工作区裁剪。
    beginMotion: () => acquire('sit', { crossDisplay: true }),
    endMotion: (id) => { arbiter.release(id); },
    applyBounds: (win, id, bounds) => arbiter.writeBounds(toMotionWindow(win), id, bounds),
    log: (message) => process.stdout.write(`[pet-sit] ${message}\n`),
  });
  ctl.transition = new WindowEdgeTransitionDriver({
    beginMotion: () => acquire('transition'),
    endMotion: (id) => { arbiter.release(id); },
    applyBounds: (win, id, bounds) => arbiter.writeBounds(toMotionWindow(win), id, bounds),
    ...(opts.fadeWindow ? {
      fadeOut: (win) => opts.fadeWindow?.(win as unknown as PetDragWindow, 0.35),
      fadeIn: (win) => opts.fadeWindow?.(win as unknown as PetDragWindow, 1),
    } : {}),
    getPetWindowGeneration: () => arbiter.currentWindowGeneration(),
    setInterval: deps.setInterval, clearInterval: deps.clearInterval,
    now: deps.now,
    ...(opts.onTransitionState ? { onStateChange: opts.onTransitionState } : {}),
  });
  ctl.drag = new PetDragController({
    getCursor: opts.getCursor,
    getFixedSize: fixedSize,
    now: deps.now,
    // 手动拖拽必须允许跨显示器（历史多屏行为）：不受旧显示器工作区夹取，由光标与固定尺寸约束。
    beginMotion: () => acquire('drag', { crossDisplay: true }),
    endMotion: (id) => { arbiter.release(id); },
    applyBounds: (win, id, bounds) => arbiter.writeBounds(toMotionWindow(win), id, bounds),
    onDragStart: () => {
      ctl.thrower.stop();
      ctl.transition.stop('user-takeover');
      ctl.sit.beginDrag();
      ctl.roam.stop('drag');
      process.stdout.write('[pet-drag] begin\n');
      opts.forceInteractive();
    },
    // 松手优先尝试坐窗口/任务栏；未命中才抛掷（位移过小视为误触）
    onDragEnd: (win, velocity, distance) => {
      const sitting = ctl.sit.trySit(win);
      process.stdout.write(
        `[pet-drag] end dist=${Math.round(distance)} v=${Math.round(velocity.x)},${Math.round(velocity.y)} sit=${sitting}\n`,
      );
      if (!sitting) ctl.thrower.start(win, velocity, distance);
    },
  });
  ctl.roam = new PetRoamingController({
    getFixedSize: fixedSize,
    ...(opts.getContentInsets ? { getContentInsets: opts.getContentInsets } : {}),
    turnDelayMs: opts.roamTurnDelayMs ?? 0,
    getWorkArea: (bounds) => readWorkArea(deps, bounds),
    getDisplayId: deps.getWindowDisplayId ? (bounds) => deps.getWindowDisplayId!(bounds) : undefined,
    beginMotion: (_win, request) => acquire('roam', {
      movementId: request.movementId, pathDip: request.pathDip, speedDip: request.speedDip,
      crossDisplay: request.crossDisplay, allowedDisplayId: request.allowedDisplayId,
      ...(request.contentInsets ? { contentInsets: request.contentInsets } : {}),
    }),
    endMotion: (id) => { arbiter.release(id); },
    writeBounds: (win, id, bounds) => arbiter.writeBounds(toMotionWindow(win), id, bounds),
    setInterval: deps.setInterval, clearInterval: deps.clearInterval,
    now: deps.now,
    onTurn: (event) => {
      process.stdout.write(`[pet-roam] turn dir=${event.direction} at=${event.at.x},${event.at.y} endpoint=${event.endpoint}\n`);
      opts.onRoamTurn?.(event);
    },
    onStep: opts.onRoamStep,
    onStateChange: opts.onRoamStateChange,
    log: (message) => process.stdout.write(`[pet-roam] ${message}\n`),
  });
  const startRoam = (win: PetDragWindow | null, options: RoamStartOptions = {}): boolean => {
    if (!win) return false;
    return ctl.roam.start(win, options);
  };
  const stopRoam = (reason = 'stopped'): void => { ctl.roam.stop(reason); };
  const startEdgeTransition: PetMotionControllers['startEdgeTransition'] = (win, input, meta) => {
    if (!win) return false;
    const currentBounds = win.getBounds();
    const plan = planWindowEdgeTransition({ ...input, currentBounds, petSize: fixedSize() });
    if (plan.status !== 'planned') {
      const reason: PetWindowAnchorReason = plan.reason === 'target-expired'
        ? 'target-expired'
        : plan.reason === 'display-changed'
          ? 'display-changed'
          : plan.reason === 'user-takeover'
            ? 'user-takeover'
            : 'transition-unreachable';
      ctl.transition.reportRejected(toMotionWindow(win) as TransitionDriveWindow, meta, reason);
      return false;
    }
    return ctl.transition.start(toMotionWindow(win) as TransitionDriveWindow, plan, meta);
  };
  const stopEdgeTransition = (reason: PetWindowAnchorReason = 'stopped'): void => { ctl.transition.stop(reason); };
  return {
    drag: ctl.drag, thrower: ctl.thrower, sit: ctl.sit, roam: ctl.roam,
    transition: ctl.transition, arbiter, startRoam, stopRoam, startEdgeTransition, stopEdgeTransition,
  };
}
