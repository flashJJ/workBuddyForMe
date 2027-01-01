/**
 * ARC-07 阶段 2：从 pet-manager.ts 抽出的 approach / 注意力门面。
 *
 * 统一持有并装配：ApproachCoordinator（接近会话）、目标框旁路 overlay 桥、
 * 外部只读信号监控、主进程外部注意力目标与显示几何读取/订阅。
 * PetManager 保留窗口生命周期、表演指令与状态查询；通过 host 回调提供窗口/代际/尺寸/漫游门面。
 */
import { screen } from 'electron';
import {
  PET_APPROACH_EVENT_CHANNEL,
  parsePetApproachControlRequest,
  PET_ATTENTION_TARGET_CHANNEL,
  type PetApproachEvent,
  type PetAttentionEnvelope,
  type PetSpatialContext,
} from '@wbfm/shared/pet';
import { petApproachInputSchema, type DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import { readPetSpatialContext } from '../spatial/context';
import { ExternalAttentionRelay } from '../spatial/external-target';
import { readWorkArea } from '../../pet-sit/display-info';
import { ApproachCoordinator } from './approach-coordinator';
import { windowPosition } from './approach-context';
import { createApproachOverlayBridge, type ApproachOverlayBridge } from '../overlay/approach-overlay-bridge';
import {
  ApproachExternalSignalsController, createApproachExternalSignalSender, createRectPointHitTest,
} from './external-signals';
import type { ApproachReobserveFn } from './approach-reobserve';
import type { PetApproachFacadeHost } from '../pet-types';
import type { RoamSnapshot } from '../motion/pet-roaming';

/** 桌宠 approach / 注意力门面（阶段 2 外提；公共方法与 PetManager 原方法同名同义）。 */
export class PetApproachFacade {
  private readonly approach: ApproachCoordinator;
  private readonly approachOverlay: ApproachOverlayBridge;
  private readonly approachExternalSignals: ApproachExternalSignalsController;
  private readonly externalAttention = new ExternalAttentionRelay();
  private unsubscribeDisplayGeometry: (() => void) | null = null;
  private displayGeometryReader: (() => DisplayGeometrySnapshot) | null;

  constructor(private readonly host: PetApproachFacadeHost) {
    const { deps } = host;
    this.displayGeometryReader = deps.getDisplayGeometry ?? null;
    this.approachOverlay = createApproachOverlayBridge({
      ...(deps.targetHighlightOverlay ? { overlay: deps.targetHighlightOverlay } : {}),
      getDisplayGeometry: () => this.readDisplayGeometry(),
    });
    this.approachExternalSignals = new ApproachExternalSignalsController({
      send: createApproachExternalSignalSender(() => {
        const win = host.getWindow();
        return win && !win.isDestroyed() ? win.webContents : null;
      }),
      isPointInsidePet: createRectPointHitTest(() => host.getBounds()),
      isPointInsideTarget: (x, y) => {
        const rect = this.approach.currentEvent()?.snapshot.target?.targetRect;
        if (!rect || rect.space !== 'dipGlobal') return false;
        return x >= rect.x && x <= rect.x + rect.width &&
          y >= rect.y && y <= rect.y + rect.height;
      },
      getDisplayGeometry: () => this.readDisplayGeometry(),
      ...(deps.reobserveTarget ? { reobserve: deps.reobserveTarget } : {}),
    });
    this.approach = new ApproachCoordinator({
      now: deps.now,
      setTimeout: deps.setTimeout,
      clearTimeout: deps.clearTimeout,
      getWindowGeneration: () => host.getWindowGeneration(),
      getSpatialContext: () => this.getSpatialContext(),
      getDisplayGeometry: () => this.readDisplayGeometry(),
      getWorkArea: (bounds) => readWorkArea(deps, bounds),
      getPetSize: () => host.getPetSize(),
      getWindow: () => host.getWindow(),
      getSignals: () => host.roaming.readSignals(),
      subscribeSignals: (listener) => host.roaming.subscribeSignals(listener),
      refreshSignals: () => host.roaming.refreshSignals(),
      isPrivacyActive: () => host.isPrivacyActive(),
      startMove: (move) => host.roaming.startRoam({
        movementId: move.movementId, pathDip: move.pathDip,
        allowedDisplayId: move.allowedDisplayId, oneWay: true,
      }),
      stopMove: (reason) => { host.roaming.stopRoam(reason); },
      sendEvent: (event) => {
        const win = host.getWindow();
        if (!win || win.isDestroyed()) {
          this.approachOverlay.clear();
          this.approachExternalSignals.stop();
          return;
        }
        win.webContents.send(PET_APPROACH_EVENT_CHANNEL, event);
        this.approachOverlay.sync(event);
        this.approachExternalSignals.sync(event);
      },
      ...(deps.reobserveTarget ? { reobserveTarget: deps.reobserveTarget } : {}),
    });
  }

  setDisplayGeometryReader(reader: (() => DisplayGeometrySnapshot) | null): void {
    this.displayGeometryReader = reader;
  }

  /** v7.7：显示几何变化时清理已绑定的外部目标；重复注入先释放旧订阅。 */
  setDisplayGeometrySubscriber(subscribe: ((listener: () => void) => () => void) | null): void {
    this.unsubscribeDisplayGeometry?.();
    this.unsubscribeDisplayGeometry = subscribe ? subscribe(() => this.handleDisplayGeometryChanged()) : null;
  }

  private readDisplayGeometry(): DisplayGeometrySnapshot | null {
    try {
      return this.displayGeometryReader?.() ?? null;
    } catch {
      return null;
    }
  }

  private handleDisplayGeometryChanged(): void {
    this.approachOverlay.clear();
    this.approachExternalSignals.stop();
    if (!this.host.isOpen() || !this.externalAttention.current()) return;
    this.clearExternalAttentionTarget();
  }

  getSpatialContext(): PetSpatialContext | null {
    if (!this.host.isOpen()) return null;
    try {
      const win = this.host.getWindow();
      if (!win) return null;
      const bounds = win.getBounds();
      return readPetSpatialContext({
        win,
        windowGeneration: this.host.getWindowGeneration(),
        geometry: this.readDisplayGeometry() ?? undefined,
        displayId: this.host.deps.getWindowDisplayId?.(bounds) ?? String(screen.getDisplayMatching(bounds).id),
        now: Date.now(),
      });
    } catch {
      return null;
    }
  }

  /** v7.9 Task 5：MCP/产品入口 → 接近会话（set 走 controller+既有漫游；clear 取消）。 */
  setApproachTarget(raw: unknown): boolean {
    const parsed = petApproachInputSchema.safeParse(raw);
    if (!parsed.success || !this.host.isOpen()) return false;
    if (parsed.data.action === 'clear') {
      this.approach.clear('cleared');
      return true;
    }
    const { target, roamingAllowed, candidates } = parsed.data;
    return this.approach.requestApproach({
      target, origin: 'user-request', ...(roamingAllowed !== undefined ? { roamingAllowed } : {}),
      ...(candidates !== undefined ? { candidates } : {}),
    });
  }

  /** v7.9 Task 5/6 P2：注入/撤销只读到达前复核（control-bootstrap 默认接线；null 关闭）。 */
  setApproachReobserveTarget(reobserve: ApproachReobserveFn | null): void {
    this.approach.setReobserveTarget(reobserve);
    this.approachExternalSignals.setReobserve(reobserve);
  }

  /** v7.9 Task 5：当前窗口绑定的 approach 状态快照（仅当前 pet sender 经 IPC 读取）。 */
  getApproachEvent(): PetApproachEvent | null {
    return this.host.isOpen() ? this.approach.currentEvent() ?? null : null;
  }

  /** v7.9 Task 5：渲染层取消/暂停/确认/接管当前主进程 approach 会话（仅当前 pet sender）。 */
  controlApproach(raw: unknown): boolean {
    const parsed = parsePetApproachControlRequest(raw);
    const win = this.host.getWindow();
    if (!parsed || !this.host.isOpen() || !win) return false;
    const event = this.approach.currentEvent();
    if (!event || event.snapshot.phase === 'stopped' || event.snapshot.phase === 'idle') return false;
    if (parsed.action === 'pause') { this.approach.pause('user-paused'); return true; }
    if (parsed.action !== 'confirm') {
      this.approach.cancel(parsed.action === 'reselect' ? 'reselect'
        : parsed.action === 'takeover' ? 'user-takeover' : (parsed.reason ?? 'cancelled'));
      return true;
    }
    if (event.snapshot.phase === 'indicating') return true;
    const ctx = this.getSpatialContext();
    if (event.snapshot.phase !== 'arrived' || !event.snapshot.movementId || !ctx) return false;
    this.approach.handleArrival(event.snapshot.movementId, windowPosition(win.getBounds(), ctx));
    return true;
  }

  handleRoamState(snapshot: RoamSnapshot): void { this.approach.handleRoamState(snapshot); }
  canStartRoam(): boolean {
    const phase = this.approach.currentEvent()?.snapshot.phase;
    return phase === undefined || phase === 'idle' || phase === 'stopped';
  }
  isApproachMovementActive(): boolean { return this.approach.currentEvent()?.snapshot.phase === 'approaching'; }
  checkPauseSignals(): void { this.approach.checkPauseSignals(); }

  /** v7.7 Task 5：主进程外部注意力目标（只读推送给当前桌宠窗）。 */
  setExternalAttentionTarget(raw: unknown): boolean {
    if (!this.host.isOpen()) return false;
    const accepted = this.externalAttention.set(raw, {
      now: Date.now(),
      windowGeneration: this.host.getWindowGeneration(),
      geometry: this.readDisplayGeometry(),
    });
    if (!accepted) return false;
    this.sendAttentionEnvelope(this.externalAttention.current());
    return true;
  }

  getExternalAttentionTarget(): PetAttentionEnvelope | null {
    return this.host.isOpen() ? this.externalAttention.current() : null;
  }

  /** 清除外部目标并通知当前窗；关窗/换模型/显示几何变化共用，不关闭窗口。 */
  clearExternalAttentionTarget(): void {
    const win = this.host.getWindow();
    if (!win || win.isDestroyed()) return;
    const envelope = this.externalAttention.clear({
      windowGeneration: this.host.getWindowGeneration(),
      geometry: this.readDisplayGeometry(),
    });
    win.webContents.send(PET_ATTENTION_TARGET_CHANNEL, envelope);
  }

  private sendAttentionEnvelope(envelope: PetAttentionEnvelope | null): void {
    const win = this.host.getWindow();
    if (!envelope || !win || win.isDestroyed()) return;
    win.webContents.send(PET_ATTENTION_TARGET_CHANNEL, envelope);
  }

  getMaskRect(): ReturnType<ApproachOverlayBridge['getMaskRect']> { return this.approachOverlay.getMaskRect(); }
  resetAttention(): void { this.externalAttention.reset(); }
  /** 新窗口/换模型：取消进行中的 approach 会话与目标框/外部信号。 */
  reset(reason = 'window-changed'): void {
    this.approach.reset(reason);
    this.approachOverlay.clear();
    this.approachExternalSignals.stop();
  }
  resetAfterClose(): void {
    this.approach.onWindowClosed();
    this.approachOverlay.clear();
    this.approachExternalSignals.stop();
  }
  dispose(): void {
    this.approach.dispose();
    this.approachOverlay.close();
    this.approachExternalSignals.dispose();
  }
}
