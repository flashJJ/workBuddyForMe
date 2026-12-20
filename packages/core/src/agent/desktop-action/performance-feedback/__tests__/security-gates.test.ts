import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { checkTaskPerformanceSubmission, PET_PERFORMANCE_SAY_MAX_CHARS } from '@wbfm/shared/schemas';
import type { PerformanceIntent } from '@wbfm/shared/schemas';
import { TOOL_ENTRY_IDS, TOOL_ENTRY_MATRIX } from '../../../../tools/guard/entry-matrix';
import * as toolExecutor from '../../../../tools/tool-executor';
import { AttemptGrantStore, TicketStore } from '../../../../services/action-tickets/index';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import * as gatedExecution from '../../gated-desktop-execution';
import { createTaskPerformanceOrchestrator } from '../orchestrator';
import { createPetTaskPerformancePort, performanceIntentToPetCommand } from '../pet-port';

const HERE = dirname(fileURLToPath(import.meta.url));
const FEEDBACK_DIR = join(HERE, '..');

function feedbackSources(): Array<{ name: string; content: string }> {
  return readdirSync(FEEDBACK_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => ({ name, content: readFileSync(join(FEEDBACK_DIR, name), 'utf8') }));
}

describe('v7.71 U5-2：唯一执行链不可旁路与入口矩阵门禁（门禁 6/8/9/19/20）', () => {
  it('角色反馈模块静态扫描：不引用执行器/票据/授权/redeem/写路由/输入队列/IPC/webContents/fetch', () => {
    const sources = feedbackSources();
    expect(sources.length).toBeGreaterThanOrEqual(8);
    const forbidden = [
      'guarded-tool-executor',
      'desktop-execution-authorizer',
      'AttemptGrantStore',
      'TicketStore',
      'attemptGrants.prepare',
      'attemptGrants.approve',
      'ticketStore.issue',
      'internal-action-ticket',
      'executeGatedDesktopAction',
      'executeEntryToolCall',
      'authorizeAndExecuteToolCall',
      'dispatchWrite',
      'computerChannel',
      'write-guard',
      'input-queue',
      'ipcMain',
      'webContents',
      'fetch(',
    ];
    for (const source of sources) {
      for (const token of forbidden) {
        expect(source.content, `${source.name} 不应出现 ${token}`).not.toContain(token);
      }
    }
    // trusted:true 只在服务端内部事件构造模块生成；applyTrustedEvent 只由会话/复核收尾调用
    const trustedFiles = sources.filter((source) => source.content.includes('trusted: true'));
    expect(trustedFiles.map((source) => source.name).sort()).toEqual(['events.ts', 'verifying.ts']);
    const trustEntryFiles = sources.filter((source) => source.content.includes('applyTrustedEvent('));
    expect(trustEntryFiles.map((source) => source.name).sort()).toEqual(['session.ts', 'verifying.ts']);
  });

  it('入口矩阵未新增写入口/工具：仍为 v7.10 登记的 11 个入口，桌面写仅 task_loop/chat/flow 为 guarded', () => {
    expect([...TOOL_ENTRY_IDS]).toEqual([
      'task_loop', 'task_loop_observe', 'chat', 'flow', 'mcp', 'debug_executor',
      'legacy_direct', 'subagent', 'meeting', 'desktop_http', 'pet_ipc',
    ]);
    expect((TOOL_ENTRY_IDS as readonly string[]).some((id) => id.includes('performance'))).toBe(false);
    expect(TOOL_ENTRY_MATRIX.task_loop.desktopWrite).toBe('guarded');
    expect(TOOL_ENTRY_MATRIX.chat.desktopWrite).toBe('guarded');
    expect(TOOL_ENTRY_MATRIX.flow.desktopWrite).toBe('guarded');
    expect(TOOL_ENTRY_MATRIX.subagent.desktopWrite).toBe('disabled');
    expect(TOOL_ENTRY_MATRIX.debug_executor.desktopWrite).toBe('disabled');
    expect(TOOL_ENTRY_MATRIX.desktop_http.desktopWrite).toBe('disabled');
    expect(TOOL_ENTRY_MATRIX.pet_ipc.desktopWrite).toBe('disabled');
  });

  it('desktop 写路由表未新增：routes.ts 仍为 11 条 write 路由', () => {
    let dir = HERE;
    let routePath = '';
    for (let i = 0; i < 10; i += 1) {
      const candidate = join(dir, 'apps/desktop/src/main/computer/control/routes.ts');
      if (existsSync(candidate)) { routePath = candidate; break; }
      dir = join(dir, '..');
    }
    expect(routePath).not.toBe('');
    const routes = readFileSync(routePath, 'utf8');
    expect((routes.match(/access: 'write'/g) ?? [])).toHaveLength(11);
  });

  it('性能反馈路径运行时 spy：执行器/dispatch/AttemptGrant/TicketStore/redeem 调用数恒为 0', () => {
    const executeEntrySpy = vi.spyOn(toolExecutor, 'executeEntryToolCall');
    const gatedSpy = vi.spyOn(gatedExecution, 'executeGatedDesktopAction');
    const grants = new AttemptGrantStore();
    const prepareSpy = vi.spyOn(grants, 'prepare');
    const approveSpy = vi.spyOn(grants, 'approve');
    const tickets = new TicketStore();
    const issueSpy = vi.spyOn(tickets, 'issue');
    const redeemSpy = vi.spyOn(tickets, 'redeem');
    const dispatchSpy = vi.fn();
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-1');
    const orchestrator = createTaskPerformanceOrchestrator({
      port: { emit: vi.fn(), cancel: vi.fn() },
      runControl,
      now: () => 100,
    });
    const handle = orchestrator.begin({
      gate: { actionRequest: { runId: 'run-1', callId: 'call-1', target: { targetId: 't1', generation: 1 } } },
      scope: { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch },
      hasDispatch: true,
    });
    if (!handle) throw new Error('begin failed');
    handle.beginAttempt();
    orchestrator.stopRun('run-1', { source: 'emergency-stop', reason: 'stop_all' });
    for (const spy of [executeEntrySpy, gatedSpy, prepareSpy, approveSpy, issueSpy, redeemSpy, dispatchSpy]) {
      expect(spy).not.toHaveBeenCalled();
    }
    vi.restoreAllMocks();
  });

  it('提交门禁保持：深层/数组/服务端字段/非白名单通道与载荷一律拒绝（P1-1）', () => {
    const deep = checkTaskPerformanceSubmission({
      kind: 'pre-action',
      payload: { a1: { a2: { a3: { a4: { a5: { a6: { a7: { a8: { a9: { a10: { ticketId: 'x' } } } } } } } } } } },
    });
    expect(deep).toMatchObject({ accepted: false, reason: 'forged-trusted-fields' });
    const serverField = checkTaskPerformanceSubmission({
      kind: 'result-expression',
      payload: {},
      identity: { runId: 'run-1', callId: 'c1', generation: 1, stopEpoch: 1 },
    });
    expect(serverField).toMatchObject({ accepted: false, reason: 'forged-trusted-fields' });
    expect(checkTaskPerformanceSubmission({ kind: 'pre-action', channels: ['desktop-write'] }))
      .toMatchObject({ accepted: false, reason: 'write-channel-forbidden' });
    expect(checkTaskPerformanceSubmission({ kind: 'pre-action', channels: ['window-bounds'] }))
      .toMatchObject({ accepted: false, reason: 'channel-not-allowed' });
    expect(checkTaskPerformanceSubmission({ kind: 'pre-action', payload: { outcome: 'completed' } }))
      .toMatchObject({ accepted: false, reason: 'payload-field-not-allowed' });
    // 极端深层输入超节点预算 fail-closed（不栈溢出、不放行）
    let huge: Record<string, unknown> = { ticketId: 'deep-limit' };
    for (let i = 0; i < 5000; i += 1) huge = { child: huge };
    expect(checkTaskPerformanceSubmission({ kind: 'pre-action', payload: huge }))
      .toMatchObject({ accepted: false });
  });

  it('pet 端口仅接受白名单通道/最小载荷，固定枚举文案不含敏感内容；通道失败吞错不重试', async () => {
    const perform = vi.fn(async (_command: unknown) => ({ status: 'completed' }));
    const port = createPetTaskPerformancePort({
      pet: { capabilities: async () => ({} as never), perform } as never,
    });
    const preIntent: PerformanceIntent = {
      intentId: 'i1', source: 'desktop', actorId: 'actor:pet', kind: 'task.pre-action',
      payload: { phase: 'pre-action', lookAt: 'target-opaque-1' },
      channels: ['gaze', 'face'], priority: 20, interruptPolicy: 'preempt',
      generation: 1, createdAt: 1,
    };
    const resultIntent: PerformanceIntent = {
      intentId: 'i2', source: 'desktop', actorId: 'actor:pet', kind: 'task.result-expression',
      payload: { outcome: 'outcome-unknown', tone: 'neutral' },
      channels: ['subtitle', 'face'], priority: 20, interruptPolicy: 'preempt',
      generation: 1, createdAt: 1,
    };
    await port.emit(preIntent);
    await port.emit(resultIntent);
    expect(perform).toHaveBeenCalledTimes(2);
    const commands = perform.mock.calls.map((call) => call[0] as Record<string, unknown>);
    expect(commands[0]).toEqual({ kind: 'expression', tag: 'neutral', intensity: 0.4, holdMs: 400 });
    expect(commands[1]).toMatchObject({ kind: 'say', expression: 'neutral', tts: false });
    expect(String(commands[1]?.text).length).toBeLessThanOrEqual(PET_PERFORMANCE_SAY_MAX_CHARS);
    expect(String(commands[1]?.text)).not.toMatch(/completed|完成成功|success/i);

    for (const bad of [
      { ...preIntent, channels: ['desktop-write', 'face'] },
      { ...preIntent, channels: ['subtitle'] },
      { ...preIntent, payload: { phase: 'pre-action', lookAt: 't', extra: 'secret' } },
      { ...resultIntent, channels: ['subtitle', 'face', 'focus'] },
      { ...resultIntent, payload: { outcome: 'completed', tone: 'success', text: 'free text' } },
      { ...resultIntent, payload: { outcome: 'forged' } },
      { ...resultIntent, kind: 'desktop-write' },
    ]) {
      expect(performanceIntentToPetCommand(bad as PerformanceIntent)).toBeNull();
    }
    await port.emit({ ...resultIntent, payload: { outcome: 'forged' } });
    expect(perform).toHaveBeenCalledTimes(2);

    const failing = createPetTaskPerformancePort({
      pet: {
        capabilities: async () => ({} as never),
        perform: vi.fn(async () => {
          throw new Error('channel offline');
        }),
      } as never,
    });
    await expect(failing.emit(preIntent)).resolves.toBeUndefined();
    await expect(createPetTaskPerformancePort({}).emit(preIntent)).resolves.toBeUndefined();
  });
});
