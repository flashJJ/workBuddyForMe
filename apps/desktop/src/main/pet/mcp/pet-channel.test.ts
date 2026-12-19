import { describe, expect, it, vi } from 'vitest';
import type { PetPerformanceReceipt, PetStatusResponse } from '@wbfm/shared/schemas';
import { createPetChannelHandlers, PetChannelError, type PetCommandTarget } from './pet-channel';
import type { PetAuditEntry } from './pet-audit';

const RECEIPT: PetPerformanceReceipt = {
  requestId: 'mcp-1',
  status: 'completed',
  ok: true,
  startedAt: 1_000,
  finishedAt: 1_200,
};

function target(open: boolean): PetCommandTarget {
  const status = (): PetStatusResponse => ({
    open,
    modelId: 'haru',
    presenceEnabled: true,
    presencePaused: false,
  });
  return {
    isOpen: () => open,
    modelId: 'haru',
    open: vi.fn(async () => true),
    close: vi.fn(async () => undefined),
    closeExternal: vi.fn(async () => undefined),
    showSubtitle: vi.fn(),
    sendQuickAction: vi.fn(),
    reportComfort: vi.fn(),
    performDirective: vi.fn(async () => RECEIPT),
    cancelDirective: vi.fn(() => true),
    setExternalAttentionTarget: vi.fn(() => true),
    clearExternalAttentionTarget: vi.fn(),
    setApproachTarget: vi.fn(() => true),
    getStatus: status,
  };
}

function setup(open = true, onLocalStop?: (reason: string) => void) {
  const manager = target(open);
  const audit = vi.fn<(dir: string, entry: PetAuditEntry) => void>();
  const handlers = createPetChannelHandlers({
    getManager: () => manager,
    auditDir: 'C:/tmp/logs',
    now: () => 1_000,
    audit,
    ...(onLocalStop ? { onLocalStop } : {}),
  });
  return { manager, audit, handlers };
}

describe('Pet MCP 桌面命令（v5.7）', () => {
  it('open/model 走 manager.open；close 走 manager.closeExternal', async () => {
    const { manager, handlers } = setup();
    await expect(handlers.petCommand({ action: 'open', modelId: 'mao' })).resolves.toMatchObject({
      ok: true,
      open: true,
      modelId: 'haru',
    });
    expect(manager.open).toHaveBeenCalledWith('mao');
    await handlers.petCommand({ action: 'model', modelId: 'mao' });
    expect(manager.open).toHaveBeenCalledTimes(2);
    await handlers.petCommand({ action: 'close' });
    expect(manager.closeExternal).toHaveBeenCalledTimes(1);
  });

  it('say/play 在桌宠关闭时返回 409，并记失败审计', async () => {
    const { handlers, audit } = setup(false);
    await expect(handlers.petCommand({ action: 'say', text: 'hi' })).rejects.toMatchObject({
      status: 409,
      code: 'pet_closed',
    });
    expect(audit).toHaveBeenCalledWith(
      'C:/tmp/logs',
      expect.objectContaining({ tool: 'pet_say', ok: false }),
    );
  });

  it('comfort 只透传视觉字段；play 走白名单', async () => {
    const { manager, handlers } = setup();
    await handlers.petCommand({ action: 'comfort', scale: 1.2, quiet: true });
    expect(manager.reportComfort).toHaveBeenCalledWith({ scale: 1.2, quiet: true });
    await handlers.petCommand({ action: 'play', quickAction: 'toggle-mute' });
    expect(manager.sendQuickAction).toHaveBeenCalledWith('toggle-mute');
  });

  it('运行时非法动作被拒绝（绕过类型时的兜底）', async () => {
    const { handlers } = setup();
    await expect(
      handlers.petCommand({ action: 'play', quickAction: 'rm-rf' as never }),
    ).rejects.toBeInstanceOf(PetChannelError);
  });

  it('perform：走表演中继并带回执；关宠 409', async () => {
    const { manager, handlers } = setup();
    const response = await handlers.petCommand({
      action: 'perform',
      command: { kind: 'say', text: '你好' },
    });
    expect(response.receipt).toMatchObject({ status: 'completed', ok: true });
    expect(manager.performDirective).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: expect.any(String),
        command: { kind: 'say', text: '你好' },
      }),
    );

    const closed = setup(false);
    await expect(
      closed.handlers.petCommand({ action: 'perform', command: { kind: 'say', text: 'hi' } }),
    ).rejects.toMatchObject({ status: 409, code: 'pet_closed' });
  });

  it('attention：set 生成递增代际目标，clear 清除；关闭 409 / 拒绝 422', async () => {
    const { manager, handlers } = setup();
    await expect(
      handlers.petCommand({ action: 'attention', target: { action: 'set', yaw: 0.6, ttlMs: 2000 } }),
    ).resolves.toMatchObject({ ok: true, open: true });
    expect(manager.setExternalAttentionTarget).toHaveBeenCalledWith({
      kind: 'yaw', source: 'task', attentionId: 'mcp-attention-task-1', generation: 1,
      yaw: 0.6, observedAt: 1_000, expiresAt: 3_000,
    });
    await handlers.petCommand({ action: 'attention', target: { action: 'set', yaw: -0.2 } });
    expect(manager.setExternalAttentionTarget).toHaveBeenLastCalledWith(
      expect.objectContaining({
        attentionId: 'mcp-attention-task-2', generation: 2, yaw: -0.2, expiresAt: 61_000,
      }),
    );
    await handlers.petCommand({ action: 'attention', target: { action: 'clear' } });
    expect(manager.clearExternalAttentionTarget).toHaveBeenCalledTimes(1);
    vi.mocked(manager.setExternalAttentionTarget).mockReturnValueOnce(false);
    await expect(
      handlers.petCommand({ action: 'attention', target: { action: 'set', yaw: 0.1 } }),
    ).rejects.toMatchObject({ status: 422, code: 'attention_rejected' });
    const closed = setup(false);
    await expect(
      closed.handlers.petCommand({ action: 'attention', target: { action: 'clear' } }),
    ).rejects.toMatchObject({ status: 409, code: 'pet_closed' });
  });

  it('v7.9 approach：set/clear 仅走 manager 接近入口；拒绝 422、关闭 409', async () => {
    const { manager, handlers } = setup();
    const input = { action: 'set' as const, target: { targetId: 't1' }, roamingAllowed: true };
    await expect(handlers.petCommand({ action: 'approach', target: input as never }))
      .resolves.toMatchObject({ ok: true, open: true });
    expect(manager.setApproachTarget).toHaveBeenCalledWith(input);
    await expect(
      handlers.petCommand({ action: 'approach', target: { action: 'clear' } }),
    ).resolves.toMatchObject({ ok: true });
    expect(manager.setApproachTarget).toHaveBeenLastCalledWith({ action: 'clear' });
    vi.mocked(manager.setApproachTarget).mockReturnValueOnce(false);
    await expect(
      handlers.petCommand({ action: 'approach', target: input as never }),
    ).rejects.toMatchObject({ status: 422, code: 'approach_rejected' });
    const closed = setup(false);
    await expect(
      closed.handlers.petCommand({ action: 'approach', target: { action: 'clear' } }),
    ).rejects.toMatchObject({ status: 409, code: 'pet_closed' });
  });

  it('stop：桌宠打开时通知中断并同步本地 stop epoch；关闭时 409 不触发本地停止', async () => {
    const onLocalStop = vi.fn();
    const { manager, handlers } = setup(true, onLocalStop);
    await expect(handlers.petCommand({ action: 'stop' })).resolves.toMatchObject({ ok: true });
    expect(manager.cancelDirective).toHaveBeenCalledTimes(1);
    expect(onLocalStop).toHaveBeenCalledWith('pet_stop_command');
    expect(onLocalStop).toHaveBeenCalledTimes(1);

    const closedStop = vi.fn();
    const closed = setup(false, closedStop);
    await expect(closed.handlers.petCommand({ action: 'stop' })).rejects.toMatchObject({
      status: 409,
      code: 'pet_closed',
    });
    expect(closed.manager.cancelDirective).not.toHaveBeenCalled();
    expect(closedStop).toHaveBeenCalledWith('pet_stop_command');
  });
});
