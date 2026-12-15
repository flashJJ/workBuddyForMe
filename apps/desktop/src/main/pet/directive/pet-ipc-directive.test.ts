import { describe, expect, it, vi } from 'vitest';
import { petPerformanceReceiptSchema } from '@wbfm/shared/schemas';
import {
  PET_DIRECTIVE_CANCEL_CHANNEL,
  PET_DIRECTIVE_CHANNEL,
  PET_DIRECTIVE_READY_CHANNEL,
  PET_DIRECTIVE_RECEIPT_CHANNEL,
} from '@wbfm/shared/pet';
import { registerPetIpc, type PetIpcActions } from '../pet-ipc';
import { createFakeIpc } from '../pet-test-fixtures';

function completedReceipt(requestId = 'req-1') {
  return { requestId, status: 'completed' as const, ok: true, startedAt: 1, finishedAt: 2 };
}

function actions(): PetIpcActions {
  return {
    isOpen: () => true,
    open: vi.fn(),
    close: vi.fn(),
    reportHover: vi.fn(),
    reportHitProxy: vi.fn(),
    focusMain: vi.fn(),
    beginDrag: vi.fn(),
    dragTo: vi.fn(),
    endDrag: vi.fn(),
    requestMenu: vi.fn(),
    reportCompanionSettings: vi.fn(),
    reportPresenceConfig: vi.fn(),
    reportPrivacy: vi.fn(),
    reportFirstInteraction: vi.fn(),
    reportComfort: vi.fn(),
    relayPerformance: vi.fn(),
    confirmModel: vi.fn(),
    performDirective: vi.fn(async () => completedReceipt()),
    confirmDirective: vi.fn(),
    markDirectiveReady: vi.fn(),
    cancelDirective: vi.fn(() => true),
  };
}

function setup() {
  const ipcKit = createFakeIpc();
  const act = actions();
  const main = { id: 'main' };
  const pet = { id: 'pet' };
  registerPetIpc(ipcKit.ipc, act, {
    fromMain: (sender) => sender === main,
    fromPet: (sender) => sender === pet,
  });
  return { ipcKit, act, main, pet };
}

describe('v6.3 M1：pet:directive IPC', () => {
  it('主窗 invoke 才转发；桌宠窗回执才生效', async () => {
    const { ipcKit, act, main, pet } = setup();
    const request = { requestId: 'req-1', command: { kind: 'say', text: '你好' } };

    const result = await ipcKit.invoke(PET_DIRECTIVE_CHANNEL, main, request);
    expect(act.performDirective).toHaveBeenCalledWith(request);
    expect(result).toMatchObject({ status: 'completed' });

    ipcKit.emit(PET_DIRECTIVE_RECEIPT_CHANNEL, main, completedReceipt());
    expect(act.confirmDirective).not.toHaveBeenCalled();
    ipcKit.emit(PET_DIRECTIVE_RECEIPT_CHANNEL, pet, completedReceipt());
    expect(act.confirmDirective).toHaveBeenCalledWith(completedReceipt());
  });

  it('只有当前 pet sender 的 ready 才释放主进程等待', () => {
    const { ipcKit, act, main, pet } = setup();
    ipcKit.emit(PET_DIRECTIVE_READY_CHANNEL, main);
    expect(act.markDirectiveReady).not.toHaveBeenCalled();
    ipcKit.emit(PET_DIRECTIVE_READY_CHANNEL, pet);
    expect(act.markDirectiveReady).toHaveBeenCalledTimes(1);
  });

  it('非主窗 invoke 返回拒绝回执，且不触达 relay', async () => {
    const { ipcKit, act, pet } = setup();
    const result = await ipcKit.invoke(PET_DIRECTIVE_CHANNEL, pet, {
      requestId: 'req-2',
      command: { kind: 'say', text: '你好' },
    });
    expect(act.performDirective).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      requestId: 'req-2',
      status: 'rejected',
      reason: 'channel_offline',
    });
    const oversized = await ipcKit.invoke(PET_DIRECTIVE_CHANNEL, pet, {
      requestId: 'x'.repeat(65), command: { kind: 'say', text: '你好' },
    });
    expect(oversized).toMatchObject({ requestId: 'unknown' });
    expect(petPerformanceReceiptSchema.safeParse(oversized).success).toBe(true);
  });

  it('停止只接受主窗请求；桌宠窗调用返回 false', async () => {
    const { ipcKit, act, main, pet } = setup();
    expect(await ipcKit.invoke(PET_DIRECTIVE_CANCEL_CHANNEL, main)).toBe(true);
    expect(act.cancelDirective).toHaveBeenCalledTimes(1);
    expect(await ipcKit.invoke(PET_DIRECTIVE_CANCEL_CHANNEL, main, null)).toBe(false);
    expect(await ipcKit.invoke(PET_DIRECTIVE_CANCEL_CHANNEL, main, 42)).toBe(false);
    expect(act.cancelDirective).toHaveBeenCalledTimes(1);
    expect(await ipcKit.invoke(PET_DIRECTIVE_CANCEL_CHANNEL, pet)).toBe(false);
    expect(act.cancelDirective).toHaveBeenCalledTimes(1);
  });
});
