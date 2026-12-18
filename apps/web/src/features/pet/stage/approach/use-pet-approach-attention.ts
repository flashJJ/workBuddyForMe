'use client';

import * as React from 'react';
import {
  ApproachController,
  type ApproachArrivalCallback,
  type ApproachBeginInput,
  type ApproachDecision,
  type ApproachObservationOptions,
  type ApproachPauseReason,
  type ApproachPhase,
  type ApproachStateSnapshot,
  type ApproachWindowPosition,
  type AttentionTarget,
} from '@wbfm/shared/schemas';
import {
  adaptApproachSnapshotToAttentionTarget,
  readApproachAttentionDisplay,
  type ApproachAttentionDisplay,
  type ApproachAttentionSource,
} from './approach-attention';

export type PetApproachAttentionRequest = ApproachBeginInput;

export interface UsePetApproachAttentionOptions {
  modelId: string;
  /** 声明式请求：undefined=仅命令式；null=清除当前会话；对象变化按新 session 重新开始。 */
  request?: PetApproachAttentionRequest | null;
  /** 可用生命周期信号：为 true 时停止当前会话。 */
  sleeping?: boolean;
  quiet?: boolean;
  source?: ApproachAttentionSource;
  /** 渲染/默认操作时间源；缺省 Date.now，不创建定时器。 */
  now?: () => number;
}

export interface PetApproachAttention {
  attentionTarget: AttentionTarget | null;
  phase: ApproachPhase;
  decision: ApproachDecision | null;
  snapshot: ApproachStateSnapshot;
  generation: number;
  begin: (input: ApproachBeginInput) => ApproachDecision;
  onTarget: (target: unknown, now?: number) => ApproachDecision;
  reobserve: (target: unknown, now?: number) => ApproachDecision;
  onArrival: (callback: ApproachArrivalCallback, now?: number) => ApproachDecision;
  onPosition: (position: ApproachWindowPosition, options?: ApproachObservationOptions) => ApproachDecision;
  confirmArrival: (position?: ApproachWindowPosition | null, options?: ApproachObservationOptions) => ApproachDecision;
  cancel: (reason?: string) => ApproachDecision;
  pause: (reason?: ApproachPauseReason) => ApproachDecision;
  onUserTakeover: () => ApproachDecision;
  onWindowClosed: (windowGeneration?: number) => ApproachDecision;
}

interface ApproachHookState {
  snapshot: ApproachStateSnapshot;
  decision: ApproachDecision | null;
  generation: number;
  display: ApproachAttentionDisplay | null;
}

function approachRequestSignature(request: PetApproachAttentionRequest): string {
  const raw = request as unknown as {
    target?: {
      targetId?: unknown; observationGeneration?: unknown; expiresAt?: unknown;
      targetRect?: Record<string, unknown> | null;
    };
    approach?: {
      display?: Record<string, unknown>; petSize?: unknown; roamingAllowed?: unknown;
      gapDip?: unknown; clearRadiusDip?: unknown;
    };
    context?: Record<string, unknown>;
    movement?: Record<string, unknown>;
  } | null;
  const rect = raw?.target?.targetRect;
  return JSON.stringify([
    raw?.target?.targetId, raw?.target?.observationGeneration, raw?.target?.expiresAt,
    rect?.x, rect?.y, rect?.width, rect?.height, rect?.space,
    rect?.displayId, rect?.geometryVersion, rect?.scaleFactor,
    raw?.approach?.display?.displayId, raw?.approach?.display?.geometryVersion,
    raw?.approach?.display?.scaleFactor, raw?.approach?.petSize, raw?.approach?.roamingAllowed,
    raw?.approach?.gapDip, raw?.approach?.clearRadiusDip,
    raw?.context?.intentId, raw?.context?.activityId, raw?.context?.generation, raw?.context?.createdAt,
    raw?.movement?.movementId, raw?.movement?.windowGeneration,
    raw?.movement?.movementSource, raw?.movement?.allowedDisplayId,
  ]);
}

function readRequestDisplay(request: unknown): ApproachAttentionDisplay | null {
  if (!request || typeof request !== 'object') return null;
  const approach = (request as { approach?: { display?: unknown } }).approach;
  return readApproachAttentionDisplay(approach?.display);
}

/**
 * v7.9 Task 5：在桌宠渲染层持有 ApproachController 并派生 AttentionTarget。
 * 无定时器：TTL/过期在渲染与调用时校验；modelId 切换/卸载/取消/暂停/接管/关窗均清理。
 */
export function usePetApproachAttention(options: UsePetApproachAttentionOptions): PetApproachAttention {
  const controllerRef = React.useRef<ApproachController | null>(null);
  if (!controllerRef.current) controllerRef.current = new ApproachController();
  const initialController = controllerRef.current;
  const generationRef = React.useRef(0);
  const sessionKeyRef = React.useRef<string | null>(null);
  const displayRef = React.useRef<ApproachAttentionDisplay | null>(null);
  const requestSignatureRef = React.useRef<string | null>(null);
  const modelIdRef = React.useRef(options.modelId);
  const latestOptions = React.useRef(options);
  latestOptions.current = options;

  const [state, setState] = React.useState<ApproachHookState>(() => ({
    snapshot: initialController.snapshot(),
    decision: null,
    generation: 0,
    display: null,
  }));

  const readNow = React.useCallback((): number => {
    const clock = latestOptions.current.now;
    return clock ? clock() : Date.now();
  }, []);

  const commit = React.useCallback((
    decision: ApproachDecision,
    nextDisplay?: ApproachAttentionDisplay | null,
  ): ApproachDecision => {
    const controller = controllerRef.current as ApproachController;
    if (nextDisplay !== undefined) displayRef.current = nextDisplay;
    const snapshot = controller.snapshot();
    const activeKey = snapshot.sessionId !== null ? `${snapshot.sessionId}:${snapshot.epoch}` : null;
    if (activeKey === null) {
      sessionKeyRef.current = null;
    } else if (activeKey !== sessionKeyRef.current) {
      sessionKeyRef.current = activeKey;
      generationRef.current += 1;
    }
    setState({
      snapshot,
      decision,
      generation: generationRef.current,
      display: displayRef.current,
    });
    return decision;
  }, []);

  const begin = React.useCallback((input: ApproachBeginInput): ApproachDecision => {
    const controller = controllerRef.current as ApproachController;
    const decision = controller.begin(input);
    return commit(decision, readRequestDisplay(input));
  }, [commit]);

  const onTarget = React.useCallback((target: unknown, now?: number): ApproachDecision => {
    return commit((controllerRef.current as ApproachController).onTarget(target, now ?? readNow()));
  }, [commit, readNow]);

  const reobserve = React.useCallback((target: unknown, now?: number): ApproachDecision => {
    return commit((controllerRef.current as ApproachController).reobserve(target, now ?? readNow()));
  }, [commit, readNow]);

  const onArrival = React.useCallback((callback: ApproachArrivalCallback, now?: number): ApproachDecision => {
    return commit((controllerRef.current as ApproachController).onArrival(callback, now ?? readNow()));
  }, [commit, readNow]);

  const onPosition = React.useCallback((
    position: ApproachWindowPosition,
    observation?: ApproachObservationOptions,
  ): ApproachDecision => {
    const optionsWithNow = { ...(observation ?? {}), now: observation?.now ?? readNow() };
    return commit((controllerRef.current as ApproachController).onPosition(position, optionsWithNow));
  }, [commit, readNow]);

  const confirmArrival = React.useCallback((
    position?: ApproachWindowPosition | null,
    observation?: ApproachObservationOptions,
  ): ApproachDecision => {
    const optionsWithNow = { ...(observation ?? {}), now: observation?.now ?? readNow() };
    return commit((controllerRef.current as ApproachController).confirmArrival(position, optionsWithNow));
  }, [commit, readNow]);

  const cancel = React.useCallback((reason?: string): ApproachDecision => {
    return commit((controllerRef.current as ApproachController).cancel(reason));
  }, [commit]);

  const pause = React.useCallback((reason?: ApproachPauseReason): ApproachDecision => {
    return commit((controllerRef.current as ApproachController).pause(reason));
  }, [commit]);

  const onUserTakeover = React.useCallback((): ApproachDecision => {
    return commit((controllerRef.current as ApproachController).onUserTakeover());
  }, [commit]);

  const onWindowClosed = React.useCallback((windowGeneration?: number): ApproachDecision => {
    return commit((controllerRef.current as ApproachController).onWindowClosed(windowGeneration));
  }, [commit]);

  // modelId 切换：替换控制器并清空状态/派生目标，旧回调找不到新会话。
  React.useEffect(() => {
    if (modelIdRef.current === options.modelId) return;
    modelIdRef.current = options.modelId;
    const next = new ApproachController();
    controllerRef.current = next;
    displayRef.current = null;
    sessionKeyRef.current = null;
    requestSignatureRef.current = null;
    setState({
      snapshot: next.snapshot(),
      decision: null,
      generation: generationRef.current,
      display: null,
    });
  }, [options.modelId]);

  // 可用生命周期信号：睡眠/安静模式停止当前接近会话。
  React.useEffect(() => {
    const sleeping = options.sleeping === true;
    const quiet = options.quiet === true;
    if (!sleeping && !quiet) return;
    const controller = controllerRef.current as ApproachController;
    if (!controller.snapshot().sessionId) return;
    commit(sleeping ? controller.pause('sleeping') : controller.cancel('quiet'));
  }, [options.sleeping, options.quiet, commit]);

  // 声明式请求：签名变化才重新开始；null 清除；睡眠/安静期间不启动。
  React.useEffect(() => {
    const request = options.request;
    if (request === undefined) return;
    const controller = controllerRef.current as ApproachController;
    if (request === null) {
      requestSignatureRef.current = null;
      if (controller.snapshot().sessionId) commit(controller.cancel('request-cleared'));
      return;
    }
    if (options.sleeping === true || options.quiet === true) {
      requestSignatureRef.current = null;
      if (controller.snapshot().sessionId) {
        commit(options.sleeping === true ? controller.pause('sleeping') : controller.cancel('quiet'));
      }
      return;
    }
    const signature = approachRequestSignature(request);
    if (signature === requestSignatureRef.current) return;
    requestSignatureRef.current = signature;
    const decision = controller.begin(request);
    commit(decision, readRequestDisplay(request));
  }, [options.request, options.sleeping, options.quiet, options.modelId, commit]);

  // 卸载：清理当前会话与派生输入，旧回调无法继续驱动。
  React.useEffect(() => () => {
    controllerRef.current?.cancel('unmounted');
    displayRef.current = null;
    sessionKeyRef.current = null;
    requestSignatureRef.current = null;
  }, []);

  const clockNow = options.now ? options.now() : Date.now();
  const attentionTarget: AttentionTarget | null = state.display
    ? adaptApproachSnapshotToAttentionTarget(state.snapshot, {
        now: clockNow,
        display: state.display,
        generation: state.generation,
        ...(options.source !== undefined ? { source: options.source } : {}),
      })
    : null;

  return {
    attentionTarget,
    phase: state.snapshot.phase,
    decision: state.decision,
    snapshot: state.snapshot,
    generation: state.generation,
    begin,
    onTarget,
    reobserve,
    onArrival,
    onPosition,
    confirmArrival,
    cancel,
    pause,
    onUserTakeover,
    onWindowClosed,
  };
}
