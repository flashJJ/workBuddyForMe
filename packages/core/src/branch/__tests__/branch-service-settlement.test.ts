import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../services/base/deps';
import { createBranchService } from '../branch-service';
import type { BranchChatRunner } from '../branch-runner';
import { collectBranchArtifacts } from '../branch-evidence';

const cipher = {
  encrypt: (value: string) => value,
  decrypt: (value: string) => value,
};

function setup(): { deps: ServiceDeps; parentId: string; db: ReturnType<typeof createDatabase> } {
  const db = createDatabase(':memory:');
  db.prepare(
    `INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', 't', 't')`,
  ).run();
  db.prepare(
    `INSERT INTO conversations(id, assistant_id, title, created_at, updated_at)
     VALUES ('p1', 'a1', '父会话', 't', 't')`,
  ).run();
  return {
    deps: { db, cipher } as unknown as ServiceDeps,
    parentId: 'p1',
    db,
  };
}

describe('v2.21 分支服务：结算/终态/证据', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it('v2.22：结算超预算改判 budget_exceeded 并释放预留', async () => {
    createSettingsRepository(ctx.db).setJson('app-settings', { branchTokenBudget: 10000 });
    const runner: BranchChatRunner = async function* (input) {
      // 模拟真实编排器：运行时把用量落到子会话消息，finalize 才能读到已用 Token
      ctx.db
        .prepare(
          `INSERT INTO messages(id, conversation_id, role, content, total_tokens, created_at)
           VALUES ('m-budget', ?, 'assistant', '', 9500, 't')`,
        )
        .run(input.conversationId);
      yield {
        event: 'done',
        data: { content: '内容已达预算', usage: { promptTokens: 9000, completionTokens: 500, totalTokens: 9500 } },
      } as never;
    };
    const service = createBranchService(ctx.deps, { runner });
    const { branch } = service.create(ctx.parentId, { goal: '触发熔断', autoStart: true });
    await service.whenSettled(branch.id);
    const settled = service.get(branch.id);
    expect(settled).toMatchObject({ status: 'budget_exceeded', reservedTokens: 0 });
    expect(settled.statusReason).toMatch(/Token 超限/);
    expect(settled.evidence).toMatchObject({ status: 'budget_exceeded', needsReview: true });
    const returned = ctx.db
      .prepare(
        `SELECT COUNT(*) AS count FROM session_events WHERE scope = 'branch' AND scope_id = ? AND type = 'branch_returned'`,
      )
      .get(branch.id) as { count: number };
    expect(returned.count).toBe(1);
  });

  it('终态不可回 running：cancelled 分支不能再次启动', () => {
    const service = createBranchService(ctx.deps);
    const branch = service.create(ctx.parentId, { goal: '不再启动' }).branch;
    service.cancel(branch.id);
    expect(service.get(branch.id)?.status).toBe('cancelled');
    expect(() => service.start(branch.id)).toThrow(/不可启动/);
  });

  it('证据产物：从子会话 toolTrace 提取并按 attachmentId 去重', () => {
    const artifact = {
      attachmentId: 'att-1',
      title: '调研报告',
      filename: 'report.md',
      format: 'markdown' as const,
      mimeType: 'text/markdown',
      byteSize: 128,
    };
    const messages = {
      listByConversation: () => [
        { toolTrace: [{ artifacts: [artifact] }, { artifacts: [artifact] }] },
        { toolTrace: [{ artifacts: [{ ...artifact, attachmentId: 'att-2', title: '附录' }] }] },
      ],
    };
    expect(collectBranchArtifacts(messages as never, 'child')).toEqual([
      { id: 'att-1', title: '调研报告', kind: 'markdown' },
      { id: 'att-2', title: '附录', kind: 'markdown' },
    ]);
  });
});
