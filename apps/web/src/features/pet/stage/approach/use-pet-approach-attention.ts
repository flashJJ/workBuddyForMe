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
  parsePetApproachEvent, type PetApproachCandidate, type PetApproachControlAction,
  type PetApproachOrigin,
} from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';
import {
  approachRequestSignature, forwardRemoteApproachControl, readRequestDisplay,
  REJECTED_REMOTE_APPROACH_DECISION, selectLiveApproachCandidates,
} from './approach-remote-control';
import {
  adaptApproachSnapshotToAttentionTarget,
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
  /** 本地/命令式会话来源；缺省 user-request。生产远端会话以主进程事件的 origin 为准。 */
  origin?: PetApproachOrigin;
  /** 渲染/默认操作时间源；缺省 Date.now，不创建定时器。 */
  now?: () => number;
}

export interface PetApproachAttention {
  attentionTarget: AttentionTarget | null;
  phase: ApproachPhase;
  decision: ApproachDecision | null;
  snapshot: ApproachStateSnapshot;
  generation: number;
  /** 当前会话来源：显式请求可直接展示，后台建议受 speaking/typing/busy 等门控。 */
  origin: PetApproachOrigin;
  /** 当前会话多义候选（主进程校验、未过期、仅只读展示；无候选为空数组）。 */
  candidates: readonly PetApproachCandidate[];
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
  snapshot: ApproachStateSnapshot; decision: ApproachDecision | null;
  generation: number; display: ApproachAttentionDisplay | null; origin: PetApproachOrigin;
  candidates: readonly PetApproachCandidate[];
}

/**
 * v7.9 Task 5：在桌宠渲染层持有 ApproachController 并派生 AttentionTarget。
 * 无定时器：TTL/过期在渲染与调用时校验；modelId 切换/卸载/取消/暂停/接管/关窗均清理。
 * 生产路径订阅主进程只读 approach 事件（主进程持有移动线程与暂停信号），保持公开返回兼容。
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
    snapshot: initialController.snapshot(), decision: null, generation: 0, display: null,
    origin: 'user-request', candidates: [],
  }));
  const [remote, setRemote] = React.useState<ApproachHookState | null>(null);
  const remoteActiveRef = React.useRef(false);

  const readNow = React.useCallback((): number => {
    const clock = latestOptions.current.now;
    return clock ? clock() : Date.now();
  }, []);

  const forwardRemoteControl = React.useCallback(
    (action: PetApproachControlAction, reason?: string): boolean =>
      forwardRemoteApproachControl(remoteActiveRef.current, action, reason),
    [],
  );

  const commit = React.useCallback((decision: ApproachDecision, nextDisplay?: ApproachAttentionDisplay | null): ApproachDecision => {
    const controller = controllerRef.current as ApproachController;
    if (nextDisplay !== undefined) displayRef.current = nextDisplay;
    const snapshot = controller.snapshot();
    // 生产会话由主进程持有：本地无会话的 rejected 命令不得清掉主进程事件状态。
    if (decision.accepted === false && snapshot.sessionId === null && remoteActiveRef.current) return decision;
    const activeKey = snapshot.sessionId !== null ? `${snapshot.sessionId}:${snapshot.epoch}` : null;
    if (activeKey === null) sessionKeyRef.current = null;
    else if (activeKey !== sessionKeyRef.current) {
      sessionKeyRef.current = activeKey;
      generationRef.current += 1;
    }
    if (snapshot.sessionId !== null) remoteActiveRef.current = false;
    const origin: PetApproachOrigin = latestOptions.current.origin === 'background' ? 'background' : 'user-request';
    setRemote(null);
    setState({ snapshot, decision, generation: generationRef.current, display: displayRef.current, origin, candidates: [] });
    return decision;
  }, []);

  const begin = React.useCallback((input: ApproachBeginInput): ApproachDecision => {
    return commit((controllerRef.current as ApproachController).begin(input), readRequestDisplay(input));
  }, [commit]);

  const onTarget = React.useCallback((target: unknown, now?: number): ApproachDecision =>
    commit((controllerRef.current as ApproachController).onTarget(target, now ?? readNow())), [commit, readNow]);

  const reobserve = React.useCallback((target: unknown, now?: number): ApproachDecision =>
    commit((controllerRef.current as ApproachController).reobserve(target, now ?? readNow())), [commit, readNow]);

  const onArrival = React.useCallback((callback: ApproachArrivalCallback, now?: number): ApproachDecision =>
    commit((controllerRef.current as ApproachController).onArrival(callback, now ?? readNow())), [commit, readNow]);

  const onPosition = React.useCallback((
    position: ApproachWindowPosition, observation?: ApproachObservationOptions,
  ): ApproachDecision => {
    const optionsWithNow = { ...(observation ?? {}), now: observation?.now ?? readNow() };
    return commit((controllerRef.current as ApproachController).onPosition(position, optionsWithNow));
  }, [commit, readNow]);

  const confirmArrival = React.useCallback((
    position?: ApproachWindowPosition | null, observation?: ApproachObservationOptions,
  ): ApproachDecision => {
    if (forwardRemoteControl('confirm')) return REJECTED_REMOTE_APPROACH_DECISION;
    const optionsWithNow = { ...(observation ?? {}), now: observation?.now ?? readNow() };
    return commit((controllerRef.current as ApproachController).confirmArrival(position, optionsWithNow));
  }, [commit, readNow, forwardRemoteControl]);

  const cancel = React.useCallback((reason?: string): ApproachDecision => {
    const action: PetApproachControlAction = reason === 'reselect' ? 'reselect' : 'cancel';
    if (forwardRemoteControl(action, reason)) return REJECTED_REMOTE_APPROACH_DECISION;
    return commit((controllerRef.current as ApproachController).cancel(reason));
  }, [commit, forwardRemoteControl]);

  const pause = React.useCallback((reason?: ApproachPauseReason): ApproachDecision =>
    forwardRemoteControl('pause', reason) ? REJECTED_REMOTE_APPROACH_DECISION
      : commit((controllerRef.current as ApproachController).pause(reason)), [commit, forwardRemoteControl]);

  const onUserTakeover = React.useCallback((): ApproachDecision => {
    if (forwardRemoteControl('takeover')) return REJECTED_REMOTE_APPROACH_DECISION;
    return commit((controllerRef.current as ApproachController).onUserTakeover());
  }, [commit, forwardRemoteControl]);

  const onWindowClosed = React.useCallback((windowGeneration?: number): ApproachDecision => {
    if (forwardRemoteControl('cancel', 'window-closed')) return REJECTED_REMOTE_APPROACH_DECISION;
    return commit((controllerRef.current as ApproachController).onWindowClosed(windowGeneration));
  }, [commit, forwardRemoteControl]);

  // modelId 切换：替换控制器并清空状态/派生目标，旧回调找不到新会话。
  React.useEffect(() => {
    if (modelIdRef.current === options.modelId) return;
    modelIdRef.current = options.modelId;
    const next = new ApproachController();
    controllerRef.current = next;
    displayRef.current = null;
    sessionKeyRef.current = null;
    requestSignatureRef.current = null;
    remoteActiveRef.current = false;
    setRemote(null);
    setState({
      snapshot: next.snapshot(), decision: null, generation: generationRef.current, display: null,
      origin: 'user-request', candidates: [],
    });
  }, [options.modelId]);

  // 生产路径：只读订阅主进程 approach 会话快照（不含写窗口能力）；事件字段非法则丢弃。
  React.useEffect(() => {
    const bridge = getPetBridge();
    if (!bridge?.onApproachEvent) return;
    let cancelled = false;
    let eventCount = 0;
    const apply = (raw: unknown) => {
      if (cancelled) return;
      const event = parsePetApproachEvent(raw);
      if (!event) return;
      eventCount += 1;
      remoteActiveRef.current = event.snapshot.phase !== 'stopped' && event.snapshot.phase !== 'idle';
      setRemote({
        snapshot: event.snapshot, decision: event.decision,
        generation: event.generation, display: event.display, origin: event.origin,
        candidates: event.candidates ?? [],
      });
    };
    const unsubscribe = bridge.onApproachEvent(apply);
    const initial = bridge.getApproachEvent?.();
    if (initial) {
      void Promise.resolve(initial).then((raw) => {
        if (!cancelled && eventCount === 0 && raw) apply(raw);
      }).catch(() => { /* 初始接近事件读取失败时等待后续事件即可 */ });
    }
    return () => { cancelled = true; unsubscribe?.(); };
  }, [options.modelId]);

  // 可用生命周期信号：睡眠/安静模式停止当前接近会话（本地或主进程远端会话均生效）。
  React.useEffect(() => {
    const sleeping = options.sleeping === true;
    const quiet = options.quiet === true;
    if (!sleeping && !quiet) return;
    const controller = controllerRef.current as ApproachController;
    const hasLocal = Boolean(controller.snapshot().sessionId);
    if (!hasLocal && !remoteActiveRef.current) return;
    if (remoteActiveRef.current) {
      forwardRemoteControl(sleeping ? 'pause' : 'cancel', sleeping ? 'sleeping' : 'quiet');
      return;
    }
    commit(sleeping ? controller.pause('sleeping') : controller.cancel('quiet'));
  }, [options.sleeping, options.quiet, commit, forwardRemoteControl]);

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
    forwardRemoteControl('cancel', 'unmounted');
    controllerRef.current?.cancel('unmounted');
    remoteActiveRef.current = false;
    displayRef.current = null;
    sessionKeyRef.current = null;
    requestSignatureRef.current = null;
  }, [forwardRemoteControl]);

  const view = remote ?? state;
  const clockNow = options.now ? options.now() : Date.now();
  const candidates = selectLiveApproachCandidates(view.candidates, clockNow);
  const attentionTarget: AttentionTarget | null = view.display
    ? adaptApproachSnapshotToAttentionTarget(view.snapshot, {
        now: clockNow,
        display: view.display,
        generation: view.generation,
        ...(options.source !== undefined ? { source: options.source } : {}),
      })
    : null;

  return {
    attentionTarget,
    phase: view.snapshot.phase,
    decision: view.decision,
    snapshot: view.snapshot,
    generation: view.generation,
    origin: view.origin,
    candidates,
    begin, onTarget, reobserve, onArrival, onPosition, confirmArrival,
    cancel, pause, onUserTakeover, onWindowClosed,
  };
}
