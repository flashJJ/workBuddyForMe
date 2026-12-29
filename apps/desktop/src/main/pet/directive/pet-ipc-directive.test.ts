import { describe, expect, it, vi } from 'vitest';
import { petPerformanceReceiptSchema } from '@wbfm/shared/schemas';
import {
  PET_ATTENTION_TARGET_QUERY_CHANNEL,
  PET_DIRECTIVE_CANCEL_CHANNEL,
  PET_DIRECTIVE_CHANNEL,
  PET_DIRECTIVE_READY_CHANNEL,
  PET_DIRECTIVE_RECEIPT_CHANNEL,
  PET_RIG_QUERY_CHANNEL,
  PET_RIG_REPORT_CHANNEL,
  PET_SPATIAL_CONTEXT_CHANNEL,
  type PetAttentionEnvelope,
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
    reportContentRect: vi.fn(),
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
    reportRig: vi.fn(),
    getRig: vi.fn(() => 'vrm1' as const),
    getSpatialContext: vi.fn(() => null),
    getAttentionTarget: vi.fn((): PetAttentionEnvelope | null => null),
    cancelDirective: vi.fn(() => true),
    reportRoamingConfig: vi.fn(),
    returnRoamHome: vi.fn(() => false),
  };
}

function setup(voiceOwner?: unknown) {
  const ipcKit = createFakeIpc();
  const act = actions();
  const main = { id: 'main' };
  const pet = { id: 'pet' };
  registerPetIpc(ipcKit.ipc, act, {
    fromMain: (sender) => sender === main,
    fromPet: (sender) => sender === pet,
    fromVoiceOwner: (sender) => sender === main || sender === voiceOwner,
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

  it('rig 上报只接受当前 pet 的合法枚举或 null', () => {
    const { ipcKit, act, main, pet } = setup();
    ipcKit.emit(PET_RIG_REPORT_CHANNEL, main, 'vrm1');
    ipcKit.emit(PET_RIG_REPORT_CHANNEL, pet, 'vrm9');
    expect(act.reportRig).not.toHaveBeenCalled();
    ipcKit.emit(PET_RIG_REPORT_CHANNEL, pet, 'vrm1', 'vrm:current');
    ipcKit.emit(PET_RIG_REPORT_CHANNEL, pet, null, 'vrm:current');
    expect(vi.mocked(act.reportRig).mock.calls).toEqual([
      ['vrm1', 'vrm:current'], [null, 'vrm:current'],
    ]);
  });

  it('rig 查询接受主窗/语音出口，其他发送方得到 null', async () => {
    const { ipcKit, act, main, pet } = setup();
    expect(ipcKit.invoke(PET_RIG_QUERY_CHANNEL, main)).toBe('vrm1');
    expect(ipcKit.invoke(PET_RIG_QUERY_CHANNEL, pet)).toBeNull();
    expect(act.getRig).toHaveBeenCalledTimes(1);
    const chat = { id: 'chat' };
    const allowed = setup(chat);
    expect(allowed.ipcKit.invoke(PET_RIG_QUERY_CHANNEL, chat)).toBe('vrm1');
    expect(allowed.act.getRig).toHaveBeenCalledTimes(1);
  });

  it('空间上下文只允许当前 pet 窗读取，主窗/其他 sender 为 null', async () => {
    const { ipcKit, act, main, pet } = setup();
    await ipcKit.invoke(PET_SPATIAL_CONTEXT_CHANNEL, main);
    expect(act.getSpatialContext).not.toHaveBeenCalled();
    await ipcKit.invoke(PET_SPATIAL_CONTEXT_CHANNEL, pet);
    expect(act.getSpatialContext).toHaveBeenCalledTimes(1);
    const outsider = { id: 'outsider' };
    await ipcKit.invoke(PET_SPATIAL_CONTEXT_CHANNEL, outsider);
    expect(act.getSpatialContext).toHaveBeenCalledTimes(1);
  });

  it('外部注意力目标查询只允许当前 pet 窗读取，主窗/其他 sender 为 null', async () => {
    const { ipcKit, act, main, pet } = setup();
    const envelope = { windowGeneration: 1, geometryVersion: 2, target: null };
    vi.mocked(act.getAttentionTarget!).mockReturnValue(envelope);
    expect(await ipcKit.invoke(PET_ATTENTION_TARGET_QUERY_CHANNEL, main)).toBeNull();
    expect(await ipcKit.invoke(PET_ATTENTION_TARGET_QUERY_CHANNEL, { id: 'outsider' })).toBeNull();
    expect(act.getAttentionTarget).not.toHaveBeenCalled();
    expect(await ipcKit.invoke(PET_ATTENTION_TARGET_QUERY_CHANNEL, pet)).toEqual(envelope);
    expect(act.getAttentionTarget).toHaveBeenCalledTimes(1);
  });

  it('v7.70：语音出口在舞台/私聊窗时主窗仍可发表演指令与查询 rig', async () => {
    const ipcKit = createFakeIpc();
    const act = actions();
    const main = { id: 'main' };
    const pet = { id: 'pet' };
    const stage = { id: 'stage' };
    const outsider = { id: 'outsider' };
    registerPetIpc(ipcKit.ipc, act, {
      fromMain: (sender) => sender === main,
      fromPet: (sender) => sender === pet,
      fromVoiceOwner: (sender) => sender === stage,
    });
    const request = { requestId: 'req-main', command: { kind: 'say', text: '你好' } };
    expect(await ipcKit.invoke(PET_DIRECTIVE_CHANNEL, main, request)).toMatchObject({ status: 'completed' });
    expect(ipcKit.invoke(PET_RIG_QUERY_CHANNEL, main)).toBe('vrm1');
    expect(await ipcKit.invoke(PET_DIRECTIVE_CHANNEL, stage, request)).toMatchObject({ status: 'completed' });
    expect(ipcKit.invoke(PET_RIG_QUERY_CHANNEL, outsider)).toBeNull();
    expect(act.performDirective).toHaveBeenCalledTimes(2);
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
