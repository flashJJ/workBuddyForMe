import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import {
  DEFAULT_AGENT_POLICY,
  type PerformanceIntent,
  type TaskRunView,
} from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../../secrets/cipher';
import { createTaskGrantRegistry } from '../../../../services/task/task-grants';
import { createPendingConfirmations } from '../../../../services/task/pending-confirmations';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createApprovalRegistry } from '../../../../work-signal/approval-registry';
import { createAuditService } from '../../../../governance/audit';
import type { ServiceDeps } from '../../../../services/base/deps';
import { runTaskLoop } from '../../../task-loop';
import { makeRuntime, mockTool, okObserve, sequencePlanner } from '../../../task-loop.helpers';
import { makeDesktopRuntime } from '../../__tests__/fixtures';
import { createTaskPerformanceOrchestrator } from '../orchestrator';

describe('v7.71 U5-2：审批取消/拒绝路径不产生预动作与演出会话（门禁 11）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-u52-approval-')));
    db = createDatabase();
    const ts = '2026-12-19T00:00:00.000Z';
    db.prepare(`INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`).run(ts, ts);
    db.prepare(`INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`).run(ts, ts);
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('HITL 等待中取消审批：不创建性能会话、不显示预动作、不执行写', async () => {
    const controller = new AbortController();
    const confirmations = createPendingConfirmations();
    const deps: ServiceDeps = {
      db,
      cipher: createWebCipher(),
      agentPolicy: () => DEFAULT_AGENT_POLICY,
      audit: createAuditService(db),
      taskGrants: createTaskGrantRegistry(),
      confirmations,
      approvals: createApprovalRegistry(),
    };
    const run: TaskRunView = createTaskRunRepository(db).createRun({
      conversationId: 'c1',
      assistantId: 'a1',
      goal: '审批取消',
      maxSteps: 8,
      permissionMode: 'confirm_each',
    });
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun(run.id, { runGeneration: 1 });
    const intents: PerformanceIntent[] = [];
    const indicator = { show: vi.fn(), cancel: vi.fn() };
    const fixture = makeDesktopRuntime({ indicator, indicatorWindowMs: 0 });
    const orchestrator = createTaskPerformanceOrchestrator({
      port: {
        emit: (intent) => {
          intents.push(intent);
        },
      },
      runControl,
      now: () => Date.now(),
    });
    orchestrator.attachRunControl(runControl);
    runControl.registerAbort(run.id, state.runGeneration, () => controller.abort());
    fixture.runtime.performance = orchestrator;
    const clickTool = mockTool('mouse_click', 'danger', async () => ({
      ok: true, output: 'raw', summary: 'raw',
    }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      mouse_click: clickTool,
    });
    const planner = sequencePlanner([
      { action: 'tool', tool: 'mouse_click', args: { x: 10, y: 20 }, reason: '点击' },
      { action: 'done', reason: '结束', message: '结束' },
    ]);
    const gen = runTaskLoop({
      deps,
      runtime,
      planner,
      run,
      allowedTools: ['mouse_click'],
      visionCapable: false,
      signal: controller.signal,
      desktopActions: fixture.runtime,
      desktopTarget: { targetId: 'target-approval', generation: 1, source: 'window' },
      runGeneration: state.runGeneration,
      stopEpoch: state.stopEpoch,
    });
    for (;;) {
      const next = await gen.next();
      if (next.done) break;
      const value = next.value;
      if (value.event === 'tool_confirmation_required') {
        // 走统一停止根路径：stopRun 推进 stopEpoch/墓碑并触发中止回调，待审批请求随之 abort 拒绝
        runControl.stopRun(run.id, { runGeneration: state.runGeneration, source: 'user' });
      }
    }
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(clickTool.run).not.toHaveBeenCalled();
    expect(indicator.show).not.toHaveBeenCalled();
    expect(intents).toHaveLength(0);
    expect(orchestrator.activeCount()).toBe(0);
    expect(orchestrator.terminalSnapshots()).toHaveLength(0);
  });
});
