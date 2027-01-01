/**
 * ARC-07 阶段 2：从 pet-manager.ts 抽出的表演指令 / rig 门面。
 *
 * 持有 PetDirectiveRelay、指令就绪标记、当前 rig 与热切换 pending 模型；
 * 负责指令请求/取消/回执与 modelId 迟到校验，以及窗口/换模型/关窗时的状态归零。
 */
import {
  PET_DIRECTIVE_CANCEL_CHANNEL,
  PET_DIRECTIVE_REQUEST_CHANNEL,
} from '@wbfm/shared/pet';
import type { PetPerformanceReceipt } from '@wbfm/shared/schemas';
import { PetDirectiveRelay } from './pet-directive';
import type { PetDirectiveFacadeHost } from '../pet-types';

export type PetRigKind = 'vrm0' | 'vrm1' | 'live2d' | null;

/** 桌宠表演指令 / rig 门面（阶段 2 外提；公共方法与 PetManager 原方法同名同义）。 */
export class PetDirectiveFacade {
  private readonly directives: PetDirectiveRelay;
  private directiveReady = false;
  private currentRig: PetRigKind = null;
  /** 热切换期间允许目标模型先上报；旧模型迟到消息仍拒绝。 */
  private pendingModelId: string | null = null;

  constructor(private readonly host: PetDirectiveFacadeHost) {
    this.directives = new PetDirectiveRelay({
      ready: () => this.directiveReady,
      send: (request) => {
        const win = this.host.getWindow();
        if (!win || win.isDestroyed()) return false;
        win.webContents.send(PET_DIRECTIVE_REQUEST_CHANNEL, request);
        return true;
      },
      sendCancel: (requestId) => {
        const win = this.host.getWindow();
        if (!win || win.isDestroyed()) return;
        win.webContents.send(PET_DIRECTIVE_CANCEL_CHANNEL, requestId);
      },
    });
  }

  perform(raw: unknown): Promise<PetPerformanceReceipt> { return this.directives.perform(raw); }

  confirm(raw: unknown): void { this.directives.confirm(raw); }

  markReady(): void {
    if (!this.host.isOpen()) return;
    this.directiveReady = true;
    this.directives.markReady();
  }

  reportRig(rig: PetRigKind, modelId?: string): void {
    if (!this.host.isOpen()) return;
    // 热换模型时旧 effect 的迟到 cleanup/report 不得覆盖新模型状态。
    if (modelId !== undefined) {
      const expected = this.pendingModelId ?? this.host.getCurrentModelId();
      if (modelId !== expected) return;
    }
    this.currentRig = rig;
  }

  getRig(): PetRigKind { return this.host.isOpen() ? this.currentRig : null; }

  cancel(requestId?: string): boolean {
    if (!this.host.isOpen()) return false;
    return this.directives.requestCancel(requestId);
  }

  cancelPending(): void { this.directives.cancel(); }

  /** 新窗口/换模型：清就绪标记、rig 与 pending 模型（不取消队列）。 */
  resetForWindow(): void {
    this.directiveReady = false;
    this.currentRig = null;
    this.pendingModelId = null;
  }

  /** 热切换开始：清 rig 并记录目标模型。 */
  beginModelSwap(target: string): void {
    this.currentRig = null;
    this.pendingModelId = target;
  }

  /** 热切换成功：目标模型生效，清 pending。 */
  finishModelSwap(): void { this.pendingModelId = null; }
}
