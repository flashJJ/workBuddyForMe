/**
 * v0.7 M4：tasks 轨 roundtrip 与外键约束测试（从 restore.test.ts 拆出以满足 300 行门禁）。
 */
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type DatabaseInstance,
  createConversationRepository,
  createTaskRunRepository,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { BackupManifest } from '@wbfm/shared/backup';
import { exportBackup } from '../../export/export';
import { packTarGz } from '../../export/export-archive';
import { extractArchiveFull } from '../restore-archive';
import { restoreBackup } from '../restore';
import { createWebCipher } from '../../../secrets/cipher';
import { ensureSeedData } from '../../../services/base/seed';

describe('tasks 轨备份恢复（v0.7 M4）', () => {
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-tasks-restore-'));
    setDataRootForTest(tempRoot);
    srcDb = createDatabase(':memory:');
    dstDb = createDatabase(':memory:');
  });

  afterEach(() => {
    srcDb.close();
    dstDb.close();
    resetDataRootForTest();
    if (existsSync(tempRoot)) rmSync(tempRoot, { recursive: true, force: true });
  });

  it('roundtrip：幂等跳过 + 状态字段原样保留', async () => {
    ensureSeedData(srcDb);
    const convRepo = createConversationRepository(srcDb);
    const taskRepo = createTaskRunRepository(srcDb);
    const conv = convRepo.create({ assistantId: 'builtin-general', title: '任务对话' });
    const run = taskRepo.createRun({
      conversationId: conv.id,
      assistantId: 'builtin-general',
      goal: '打开记事本保存',
      maxSteps: 10,
    });
    const step = taskRepo.addStep({ runId: run.id, stepIndex: 1, kind: 'observe', reason: '观察屏幕' });
    taskRepo.finishStep(step.id, { status: 'completed', resultJson: '{}', durationMs: 50 });

    // 必须同时导出 conversations 轨：tasks 外键依赖 conversations
    const { archive } = await exportBackup({ db: srcDb, cipher: createWebCipher() }, {
      tracks: ['tasks', 'conversations'],
    });

    // 第一次恢复：导入 1 个 run + 1 个 step
    const r1 = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(r1.imported.tasks).toBe(1);
    expect(r1.skipped.tasks).toBe(0);

    const dstTaskRepo = createTaskRunRepository(dstDb);
    const restored = dstTaskRepo.getRun(run.id);
    expect(restored?.goal).toBe('打开记事本保存');
    expect(restored?.status).toBe('queued'); // 状态字段原样保留
    expect(dstTaskRepo.listSteps(run.id)).toHaveLength(1);
    expect(dstTaskRepo.listSteps(run.id)[0]!.reason).toBe('观察屏幕');

    // 第二次恢复：幂等跳过
    const r2 = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(r2.imported.tasks).toBe(0);
    expect(r2.skipped.tasks).toBe(1);
  });

  it('tasks 的 conversation 不存在：外键约束静默跳过', async () => {
    ensureSeedData(srcDb);
    // 临时关闭 FK，在源库插入引用不存在 conversation 的孤儿 task_run
    srcDb.pragma('foreign_keys = OFF');
    srcDb.prepare(
      `INSERT INTO task_runs(id, conversation_id, assistant_id, goal, status, step_count, failure_count, max_steps, stop_reason, created_at, updated_at, finished_at)
       VALUES (?, ?, ?, ?, 'queued', 0, 0, 10, NULL, ?, ?, NULL)`,
    ).run(
      'orphan-task',
      'nonexistent-conv',
      'builtin-general',
      '孤儿任务',
      new Date().toISOString(),
      new Date().toISOString(),
    );
    srcDb.pragma('foreign_keys = ON');

    const { archive } = await exportBackup({ db: srcDb, cipher: createWebCipher() }, { tracks: ['tasks'] });
    const result = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(result.imported.tasks).toBe(0);
    expect(result.skipped.tasks).toBe(1);
  });

  it('v2.32：协作运行与交接随 tasks 轨恢复，并回填 task_runs.agent_run_id', async () => {
    ensureSeedData(srcDb);
    const convRepo = createConversationRepository(srcDb);
    const taskRepo = createTaskRunRepository(srcDb);
    const conv = convRepo.create({ assistantId: 'builtin-general', title: '协作对话' });

    // 源库存在一次协作运行与交接，且 task_run 归属该运行（M1 仓储落地前的直接 SQL 形态）
    const now = new Date().toISOString();
    srcDb
      .prepare(
        `INSERT INTO agent_runs(id,conversation_id,assistant_id,goal,created_at,updated_at)
         VALUES('ar1',?, 'builtin-general','协作目标',?,?)`,
      )
      .run(conv.id, now, now);
    srcDb
      .prepare(
        `INSERT INTO agent_handoffs(id,run_id,round_no,seq,from_role,to_role,payload,created_at)
         VALUES('h1','ar1',0,0,'planner','executor','{"subtask":{}}',?)`,
      )
      .run(now);
    const run = taskRepo.createRun({
      conversationId: conv.id,
      assistantId: 'builtin-general',
      goal: '执行子任务',
      maxSteps: 5,
    });
    srcDb.prepare(`UPDATE task_runs SET agent_run_id='ar1' WHERE id=?`).run(run.id);

    const { archive } = await exportBackup({ db: srcDb, cipher: createWebCipher() }, {
      tracks: ['tasks', 'conversations'],
    });
    const result = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(result.imported.tasks).toBe(1);
    expect(result.imported.agentRuns).toBe(1);
    expect(result.imported.agentHandoffs).toBe(1);

    const agentRuns = dstDb.prepare(`SELECT COUNT(*) AS n FROM agent_runs`).get() as { n: number };
    const handoffs = dstDb.prepare(`SELECT COUNT(*) AS n FROM agent_handoffs`).get() as {
      n: number;
    };
    expect(agentRuns.n).toBe(1);
    expect(handoffs.n).toBe(1);

    // 恢复的 task_run 归属列指向迁移后的协作运行 id
    const restored = dstDb
      .prepare(`SELECT agent_run_id AS agentRunId FROM task_runs WHERE id=?`)
      .get(run.id) as { agentRunId: string | null };
    expect(restored.agentRunId).toBe('ar1');

    // 重复恢复：协作运行/交接按主键跳过，不产生重复行
    const again = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(again.imported.agentRuns).toBe(0);
    expect(again.skipped.agentRuns).toBe(1);
    expect(again.imported.agentHandoffs).toBe(0);
    expect(again.skipped.agentHandoffs).toBe(1);
    expect((dstDb.prepare('SELECT COUNT(*) AS n FROM agent_runs').get() as { n: number }).n).toBe(1);
  });

  it('v7 兼容：缺 agentRuns/agentHandoffs 文件时按空数组恢复，不报错', async () => {
    ensureSeedData(srcDb);
    const convRepo = createConversationRepository(srcDb);
    const taskRepo = createTaskRunRepository(srcDb);
    const conv = convRepo.create({ assistantId: 'builtin-general', title: '旧归档' });
    taskRepo.createRun({
      conversationId: conv.id,
      assistantId: 'builtin-general',
      goal: '旧任务',
      maxSteps: 3,
    });

    const { archive } = await exportBackup({ db: srcDb, cipher: createWebCipher() }, {
      tracks: ['tasks', 'conversations'],
    });
    const full = await extractArchiveFull(archive);
    const legacyFiles: Record<string, string> = {};
    for (const [name, content] of full.files) {
      if (name === 'agentRuns.json' || name === 'agentHandoffs.json') continue;
      legacyFiles[name] = content.toString('utf-8');
    }
    const tasksTrack = full.manifest.tracks.tasks!;
    const legacyManifest: BackupManifest = {
      ...full.manifest,
      backupSchemaVersion: 7,
      tracks: {
        ...full.manifest.tracks,
        tasks: { files: tasksTrack.files, entryCount: tasksTrack.entryCount },
      },
    };
    const legacyArchive = await packTarGz(legacyFiles, full.binaries, legacyManifest);

    const result = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, legacyArchive);
    expect(result.imported.tasks).toBe(1);
    expect(result.imported.agentRuns).toBe(0);
    expect(result.imported.agentHandoffs).toBe(0);
    expect((dstDb.prepare('SELECT COUNT(*) AS n FROM agent_runs').get() as { n: number }).n).toBe(0);
  });

  it('v7.10：task_steps 提交点信封与结果未知字段随 tasks 轨原样恢复', async () => {
    ensureSeedData(srcDb);
    const convRepo = createConversationRepository(srcDb);
    const taskRepo = createTaskRunRepository(srcDb);
    const conv = convRepo.create({ assistantId: 'builtin-general', title: 'v7.10 任务' });
    const run = taskRepo.createRun({
      conversationId: conv.id,
      assistantId: 'builtin-general',
      goal: '打开测试文件',
      maxSteps: 5,
    });
    const step = taskRepo.addStep({ runId: run.id, stepIndex: 1, kind: 'action', reason: '执行桌面写' });
    const resultJson = JSON.stringify({
      actionRequest: { actionId: 'window_focus', toolName: 'window_focus' },
      wbfmDispatch: { ticketHashPrefix: 'abcd1234', dispatched: true },
      desktopAction: { outcome: 'outcome_unknown', grantState: 'outcome_unknown' },
      outcomeUnknown: true,
    });
    taskRepo.finishStep(step.id, { status: 'failed', resultJson, durationMs: 30 });

    const { archive } = await exportBackup({ db: srcDb, cipher: createWebCipher() }, {
      tracks: ['tasks', 'conversations'],
    });
    const restored = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(restored.imported.tasks).toBe(1);
    const dstSteps = createTaskRunRepository(dstDb).listSteps(run.id);
    expect(dstSteps).toHaveLength(1);
    expect(dstSteps[0]!.resultJson).toBe(resultJson);
    expect(dstSteps[0]!.status).toBe('failed');
  });
});
