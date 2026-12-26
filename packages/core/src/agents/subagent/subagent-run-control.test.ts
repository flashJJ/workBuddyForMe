import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import type { AppSettings } from '@wbfm/shared/types';
import { createApprovalRegistry, type ApprovalRegistry } from '../../work-signal/approval-registry';
import { DEFAULT_SETTINGS } from '../../services/settings/settings-service';
import { DesktopRunControlRegistry } from '../../services/action-tickets/run-control';
import {
  createSubagentProviderRegistry,
  type SubagentProvider,
  type SubagentProviderResult,
} from './subagent-provider';
import { createSubagentRunService, type SubagentRunService } from './subagent-run-service';

describe('v7.10 Task 5：外部代理运行登记统一 runControl 代际', () => {
  let db: DatabaseInstance;
  let approvals: ApprovalRegistry;
  let service: SubagentRunService;
  let runControl: DesktopRunControlRegistry;
  let providerSignal: AbortSignal | undefined;
  let cwd: string;

  beforeEach(() => {
    db = createDatabase(':memory:');
    approvals = createApprovalRegistry();
    runControl = new DesktopRunControlRegistry();
    cwd = mkdtempSync(join(tmpdir(), 'wbfm-sub-ctl-'));
    const settings: AppSettings = {
      ...DEFAULT_SETTINGS,
      subagentCliEnabled: true,
      subagentCliCommand: 'node',
      subagentCliArgs: [],
      subagentCliTimeoutMs: 600_000,
      subagentCliMaxOutputBytes: 2_097_152,
    };
    const provider: SubagentProvider = {
      id: 'local-cli',
      label: 'hang',
      available: () => true,
      run: (_input, signal): Promise<SubagentProviderResult> => {
        providerSignal = signal;
        return new Promise((resolve) => {
          signal?.addEventListener('abort', () =>
            resolve({ status: 'cancelled', summary: '', error: 'aborted', errorCode: 'cancelled', outputBytes: 0 }),
          );
        });
      },
    };
    service = createSubagentRunService({
      db,
      providers: createSubagentProviderRegistry(),
      approvals,
      workSignals: { ingestSubagent: () => undefined },
      sessionLog: { record: () => null },
      completions: { completeSubagent: () => undefined },
      settings: { get: () => settings },
      dataRoot: mkdtempSync(join(tmpdir(), 'wbfm-sub-ctl-data-')),
      desktopRunControl: runControl,
      cancelRunTickets: vi.fn(),
      providerFactory: () => provider,
      approvalTimeoutMs: 5_000,
    });
  });

  afterEach(() => {
    db.close();
  });

  it('start 即登记代际；cancel 推进 stopEpoch 并中止 provider；终态 release 保留墓碑', async () => {
    const run = service.start({ goal: '长任务', cwd });
    expect(runControl.get(run.id)).toMatchObject({ runGeneration: 1, stopEpoch: 1, stopped: false });
    expect(approvals.resolve(run.id, { action: 'allow' })).toBe(true);
    await vi.waitFor(() => expect(providerSignal).toBeDefined());
    expect(runControl.checkTicket({ runId: run.id, runGeneration: 1, stopEpoch: 1 }))
      .toEqual({ ok: true });

    service.cancel(run.id);
    expect(runControl.get(run.id)).toMatchObject({ stopped: true, stopEpoch: 2 });
    expect(providerSignal?.aborted).toBe(true);
    const settled = await service.whenSettled(run.id);
    expect(settled.status).toBe('cancelled');
    // 终态后旧票据代际失效，且旧 finally 不触碰新代际
    expect(runControl.checkTicket({ runId: run.id, runGeneration: 1, stopEpoch: 1 }))
      .toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
    expect(runControl.releaseRun(run.id, 2)).toBe(false);
  });

  it('cancelAll 停止全部待审批/在途外部代理运行并拒绝审批', async () => {
    const first = service.start({ goal: 'A', cwd });
    const second = service.start({ goal: 'B', cwd });
    expect(service.cancelAll()).toBe(2);
    expect(runControl.get(first.id)).toMatchObject({ stopped: true, stopEpoch: 2 });
    expect(runControl.get(second.id)).toMatchObject({ stopped: true, stopEpoch: 2 });
    const [a, b] = await Promise.all([service.whenSettled(first.id), service.whenSettled(second.id)]);
    expect(a.status).toBe('cancelled');
    expect(b.status).toBe('cancelled');
    expect(approvals.list()).toHaveLength(0);
  });

  it('v7.39 cancelAll(onlyIds)：只取消命中的已登记运行，其余外部代理继续', async () => {
    const first = service.start({ goal: 'A', cwd });
    const second = service.start({ goal: 'B', cwd });
    expect(service.cancelAll([first.id])).toBe(1);
    expect(runControl.get(first.id)).toMatchObject({ stopped: true, stopEpoch: 2 });
    expect(runControl.get(second.id)).toMatchObject({ stopped: false, stopEpoch: 1 });
    expect((await service.whenSettled(first.id)).status).toBe('cancelled');
    // 其余仍在等待审批：再由无参全清兜底收尾
    expect(service.cancelAll()).toBe(1);
    expect((await service.whenSettled(second.id)).status).toBe('cancelled');
    expect(approvals.list()).toHaveLength(0);
  });
});
