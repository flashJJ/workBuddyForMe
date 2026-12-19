import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { DEFAULT_AGENT_POLICY, type TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../secrets/cipher';
import { createTaskGrantRegistry } from '../../../services/task/task-grants';
import { createAuditService } from '../../../governance/audit';
import type { ServiceDeps } from '../../../services/base/deps';
import { runTaskLoop } from '../../task-loop';
import { collect, makeRuntime, mockTool, okObserve, sequencePlanner } from '../../task-loop.helpers';
import { createReadOnlyDesktopActionVerifier } from '../post-action-verifier';
import { makeDesktopRuntime } from './fixtures';

describe('v7.10 Task 4：TaskLoop 桌面动作接入（TR-4.1/4.2 确定性场景）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-task4-')));
    db = createDatabase();
    const ts = '2026-12-19T00:00:00.000Z';
    db.prepare(`INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`).run(ts, ts);
    db.prepare(`INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`).run(ts, ts);
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function makeDeps(): ServiceDeps {
    return {
      db,
      cipher: createWebCipher(),
      agentPolicy: () => DEFAULT_AGENT_POLICY,
      audit: createAuditService(db),
      taskGrants: createTaskGrantRegistry(),
    };
  }

  function makeRun(goal: string, maxSteps = 12): TaskRunView {
    return createTaskRunRepository(db).createRun({
      conversationId: 'c1',
      assistantId: 'a1',
      goal,
      maxSteps,
      permissionMode: 'full_access',
    });
  }

  function actionSteps(runId: string) {
    return createTaskRunRepository(db)
      .listSteps(runId)
      .filter((step) => step.kind === 'action');
  }

  it('临时文件“打开”：两轮重复成功，step/事件携带 ActionRequest 与 target 摘要，验证匹配', async () => {
    for (let round = 0; round < 2; round += 1) {
      const run = makeRun(`打开临时文件 round=${round}`);
      const observe = vi.fn(async () => ({
        expectations: [{ kind: 'window' as const, present: true, titleContains: '临时文件.txt' }],
        observation: {
          kind: 'window' as const,
          observedAt: Date.now(),
          observationGeneration: 20 + round,
          window: { present: true, title: '临时文件.txt - 记事本', processId: 42, foreground: true },
        },
      }));
      const fixture = makeDesktopRuntime({
        verifier: createReadOnlyDesktopActionVerifier({ observe, timeoutMs: 200 }),
      });
      const clickTool = mockTool('mouse_click', 'danger', async () => ({
        ok: true,
        output: 'raw-should-not-run',
        summary: 'raw',
      }));
      const runtime = makeRuntime({
        screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
        mouse_click: clickTool,
      });
      const planner = sequencePlanner([
        { action: 'tool', tool: 'mouse_click', args: { x: 120, y: 240 }, reason: '打开临时文件图标' },
        { action: 'done', reason: '文件窗口已出现', message: '已打开' },
      ]);

      const { final, events } = await collect(
        runTaskLoop({
          deps: makeDeps(),
          runtime,
          planner,
          run,
          allowedTools: ['mouse_click'],
          visionCapable: false,
          desktopActions: fixture.runtime,
          desktopTarget: {
            targetId: `target-file-${round}`,
            generation: 20 + round,
            source: 'window',
            providerIdentity: { provider: 'uia', windowHandle: '100', processId: 42, uiaPath: 'window' },
          },
        }),
      );

      expect(final.status).toBe('completed');
      expect(fixture.dispatch).toHaveBeenCalledTimes(1);
      expect(clickTool.run).not.toHaveBeenCalled();
      const step = actionSteps(run.id)[0]!;
      expect(step.status).toBe('completed');
      const parsed = JSON.parse(step.resultJson) as Record<string, Record<string, unknown>>;
      expect(parsed.actionRequest).toMatchObject({
        runId: run.id,
        callId: expect.any(String),
        action: { toolName: 'mouse_click', server: 'builtin' },
      });
      expect(parsed.actionRequest?.target).toMatchObject({
        targetId: `target-file-${round}`,
        generation: 20 + round,
      });
      expect(parsed.targetSummary).toBeTruthy();
      expect(parsed.desktopAction).toMatchObject({
        outcome: 'succeeded',
        dispatched: true,
        observationGeneration: 20 + round,
        runGeneration: 1,
        stopEpoch: 1,
        verification: { status: 'matched', observationGeneration: 20 + round },
      });
      expect(JSON.stringify(parsed)).not.toContain('ticket-test-');
      const finished = events.find(
        (event) =>
          event.event === 'task' &&
          event.data.type === 'step_finished' &&
          event.data.step?.kind === 'action',
      );
      expect(finished).toMatchObject({
        data: {
          actionRequest: parsed.actionRequest,
          targetSummary: parsed.targetSummary,
        },
      });
    }
  });

  it('本地网页点击与填写：两轮重复成功，浏览器动作经受信任 runId 范围执行并验证文本/URL/输入值', async () => {
    for (let round = 0; round < 2; round += 1) {
      const run = makeRun(`本地网页点击填写 round=${round}`);
      const observe = vi.fn(async (input: { actionRequest: { action: { toolName: string } } }) => {
        if (input.actionRequest.action.toolName === 'browser_click') {
          return {
            expectations: [
              { kind: 'web' as const, urlContains: '/done', textContains: '已提交', errorHintAbsent: true },
            ],
            observation: {
              kind: 'web' as const,
              observedAt: Date.now(),
              observationGeneration: 30 + round,
              web: { url: 'http://127.0.0.1:3000/done', text: '提交成功 已提交', errorHint: null },
            },
          };
        }
        return {
          expectations: [
            { kind: 'web' as const, inputValue: '张三', errorHintAbsent: true },
          ],
          observation: {
            kind: 'web' as const,
            observedAt: Date.now(),
            observationGeneration: 31 + round,
            web: { inputValue: '张三', errorHint: null },
          },
        };
      });
      const fixture = makeDesktopRuntime({
        verifier: createReadOnlyDesktopActionVerifier({ observe, timeoutMs: 200 }),
      });
      const clickTool = mockTool('browser_click', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
      const typeTool = mockTool('browser_type', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
      const runtime = makeRuntime({
        screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
        browser_click: clickTool,
        browser_type: typeTool,
      });
      const planner = sequencePlanner([
        { action: 'tool', tool: 'browser_click', args: { selector: '#submit' }, reason: '点击提交' },
        { action: 'tool', tool: 'browser_type', args: { selector: '#name', value: '张三' }, reason: '填写姓名' },
        { action: 'done', reason: '表单已提交', message: '完成' },
      ]);

      const { final } = await collect(
        runTaskLoop({
          deps: makeDeps(),
          runtime,
          planner,
          run,
          allowedTools: ['browser_click', 'browser_type'],
          visionCapable: false,
          desktopActions: fixture.runtime,
          desktopTarget: { targetId: `target-web-${round}`, generation: 30 + round, source: 'browser' },
        }),
      );

      expect(final.status).toBe('completed');
      expect(fixture.dispatch).toHaveBeenCalledTimes(2);
      expect(clickTool.run).not.toHaveBeenCalled();
      expect(typeTool.run).not.toHaveBeenCalled();
      const steps = actionSteps(run.id);
      expect(steps.map((step) => step.status)).toEqual(['completed', 'completed']);
      for (const step of steps) {
        const parsed = JSON.parse(step.resultJson) as Record<string, Record<string, unknown>>;
        expect(parsed.actionRequest).toMatchObject({ runId: run.id });
        expect(parsed.desktopAction).toMatchObject({
          outcome: 'succeeded',
          dispatched: true,
          verification: { status: 'matched' },
        });
        expect(JSON.stringify(parsed)).not.toContain('ticket-test-');
      }
      const dispatched = fixture.dispatch.mock.calls.map((call) => {
        const input = call[0] as { context: { runId: string }; normalized: { normalized: Record<string, unknown> } };
        return { runId: input.context.runId, normalized: input.normalized.normalized };
      });
      expect(dispatched[0]).toMatchObject({
        runId: run.id,
        normalized: { selector: '#submit', runId: run.id },
      });
      expect(dispatched[1]).toMatchObject({
        runId: run.id,
        normalized: { selector: '#name', value: '张三', clear: false, runId: run.id },
      });
    }
  });

  it('验证失败/同名干扰项不触发其他目标或盲目重试：写仅一次，有界只读复验一次并如实落 failed', async () => {
    const run = makeRun('打开同名干扰文件');
    const observe = vi.fn(async () => ({
      expectations: [{ kind: 'window' as const, present: true, titleContains: '目标文件.txt' }],
      observation: {
        kind: 'window' as const,
        observedAt: Date.now(),
        observationGeneration: 41,
        window: { present: true, title: '同名干扰项.txt - 记事本' },
      },
    }));
    const fixture = makeDesktopRuntime({
      verifier: createReadOnlyDesktopActionVerifier({ observe, timeoutMs: 200 }),
    });
    const clickTool = mockTool('mouse_click', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      mouse_click: clickTool,
    });
    const planner = sequencePlanner([
      { action: 'tool', tool: 'mouse_click', args: { x: 50, y: 60 }, reason: '点击目标文件图标' },
      { action: 'done', reason: '结束', message: '结束' },
    ]);

    const { final } = await collect(
      runTaskLoop({
        deps: makeDeps(),
        runtime,
        planner,
        run,
        allowedTools: ['mouse_click'],
        visionCapable: false,
        desktopActions: fixture.runtime,
        desktopTarget: { targetId: 'target-distractor', generation: 41, source: 'window' },
      }),
    );

    expect(final.status).toBe('completed');
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledTimes(2);
    expect(clickTool.run).not.toHaveBeenCalled();
    const step = actionSteps(run.id)[0]!;
    expect(step.status).toBe('failed');
    expect(step.error).toContain('验证未通过');
    const parsed = JSON.parse(step.resultJson) as Record<string, Record<string, unknown>>;
    expect(parsed.actionRequest?.target).toMatchObject({ targetId: 'target-distractor', generation: 41 });
    expect(parsed.desktopAction).toMatchObject({
      outcome: 'failed',
      dispatched: true,
      verification: {
        status: 'mismatch',
        reasonCode: 'WINDOW_TITLE_MISMATCH',
        recoveryAttempted: true,
      },
      recoveryConsumed: true,
    });
  });
});
