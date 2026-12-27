import { describe, expect, it } from 'vitest';
import {
  createDatabase,
  createKnowledgeRepository,
  createProjectRepository,
  createSettingsRepository,
} from '@wbfm/database';
import { createAuditService } from '../../governance/audit';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { createOpsRuntime } from '../execute';
import {
  buildOpsMcpManifest,
  invokeOpsMcpTool,
  isOpsMcpClientAllowed,
  opsMcpToolName,
} from './adapter';

function seed(clients: string[]) {
  const db = createDatabase(':memory:');
  createSettingsRepository(db).setJson('app-settings', {});
  createSettingsRepository(db).setJson('ops-mcp', { allowedClients: clients });
  const kb = createKnowledgeRepository(db).create({ name: '库一', chunkSize: 500, chunkOverlap: 80 });
  const project = createProjectRepository(db).create({ name: '项目一', knowledgeBaseIds: [kb.id] });
  const audit = createAuditService(db);
  const deps = { db, cipher: createWebCipher(), audit } as unknown as ServiceDeps;
  return { db, kb, project, deps, audit };
}

describe('v7.58 Ops MCP 薄适配（同一注册表/运行时/审计）', () => {
  it('manifest 由注册表生成：含每命令工具、通用写协议工具与只读/破坏性注解', () => {
    const manifest = buildOpsMcpManifest();
    const names = manifest.tools.map((tool) => tool.name);
    expect(names).toContain(opsMcpToolName('project.list'));
    expect(names).toContain(opsMcpToolName('project.create'));
    expect(names).toContain('wbfm_preview');
    expect(names).toContain('wbfm_execute');
    expect(new Set(names).size).toBe(names.length);
    const readTool = manifest.tools.find((tool) => tool.name === opsMcpToolName('project.list'))!;
    expect(readTool.annotations).toEqual({ readOnlyHint: true, destructiveHint: false });
    const writeTool = manifest.tools.find((tool) => tool.name === opsMcpToolName('project.update'))!;
    expect(writeTool.annotations.readOnlyHint).toBe(false);
  });

  it('未授权客户端被拒；授权客户端结果与内置运行时一致且审计 source=mcp:<client>', async () => {
    const ctx = seed(['client-a']);
    try {
      expect(isOpsMcpClientAllowed(ctx.db, 'client-a')).toBe(true);
      expect(isOpsMcpClientAllowed(ctx.db, 'client-x')).toBe(false);
      const denied = await invokeOpsMcpTool(ctx.deps, {
        clientId: 'client-x',
        toolName: opsMcpToolName('project.list'),
      });
      expect(denied.ok).toBe(false);
      expect(denied.reason).toBe('unauthorized_client');
      expect(ctx.audit.list({ limit: 50 }).events).toHaveLength(0);

      const viaMcp = await invokeOpsMcpTool(ctx.deps, {
        clientId: 'client-a',
        toolName: opsMcpToolName('project.describe'),
        args: { projectId: ctx.project.id },
      });
      const viaBuiltin = await createOpsRuntime(ctx.deps).execute('project.describe', {
        projectId: ctx.project.id,
      });
      expect(viaMcp.ok).toBe(true);
      expect(viaMcp.data).toEqual(viaBuiltin.data);
      const events = ctx.audit.list({ kind: 'ops_command', limit: 50 }).events;
      expect(events).toHaveLength(2);
      expect(events.some((item) => String(item.outcome).includes('source:mcp:client-a'))).toBe(true);
    } finally {
      ctx.db.close();
    }
  });

  it('写命令经 MCP 仍需确认令牌：无令牌拒绝、预览→确认执行成功、跨客户端重放拒绝', async () => {
    const ctx = seed(['client-a', 'client-b']);
    try {
      const args = { name: 'MCP 项目', idempotencyKey: 'mcp-idem-1' };
      const noToken = await invokeOpsMcpTool(ctx.deps, {
        clientId: 'client-a',
        toolName: opsMcpToolName('project.create'),
        args,
      });
      expect(noToken.ok).toBe(false);
      expect(noToken.reason).toBe('confirm_missing');
      expect(createProjectRepository(ctx.db).listAll()).toHaveLength(1);

      const preview = await invokeOpsMcpTool(ctx.deps, {
        clientId: 'client-a',
        toolName: 'wbfm_preview',
        args: { commandId: 'project.create', args },
      });
      expect(preview.ok).toBe(true);
      const token = (preview.data as { confirm: { token: string } }).confirm.token;
      const cross = await invokeOpsMcpTool(ctx.deps, {
        clientId: 'client-b',
        toolName: 'wbfm_execute',
        args: { commandId: 'project.create', args, confirmToken: token },
      });
      expect(cross.reason).toBe('confirm_scope_mismatch');
      const executed = await invokeOpsMcpTool(ctx.deps, {
        clientId: 'client-a',
        toolName: 'wbfm_execute',
        args: { commandId: 'project.create', args, confirmToken: token },
      });
      expect(executed.ok).toBe(true);
      expect(createProjectRepository(ctx.db).listAll()).toHaveLength(2);
    } finally {
      ctx.db.close();
    }
  });
});

describe('v7.58 Ops 配置命令与复合场景', () => {
  it('全局默认设置：预览给出写前后有效能力差异，未知知识库校验；执行后生效且审计摘要', async () => {
    const ctx = seed([]);
    try {
      const context = { conversationId: 'conv-config' };
      const runtime = createOpsRuntime(ctx.deps);
      const preview = await runtime.preview(
        { commandId: 'config.set-global-defaults', args: { knowledgeBaseIds: [ctx.kb.id] } },
        context,
      );
      expect(preview.ok).toBe(true);
      const data = preview.data as {
        changes: Array<{ field: string; after: string[] }>;
        effective: { before: { knowledgeBases: string[] }; after: { knowledgeBases: string[] } };
        confirm: { token: string };
      };
      expect(data.changes[0]).toMatchObject({ field: 'knowledgeBaseIds', after: [ctx.kb.id] });
      expect(data.effective.before.knowledgeBases).toEqual([]);
      expect(data.effective.after.knowledgeBases).toEqual([ctx.kb.id]);
      const executed = await runtime.executeWrite(
        {
          commandId: 'config.set-global-defaults',
          args: { knowledgeBaseIds: [ctx.kb.id] },
          confirmToken: data.confirm.token,
        },
        context,
      );
      expect(executed.ok).toBe(true);
      const settings = createSettingsRepository(ctx.db).getJson<Record<string, unknown>>('app-settings', {});
      expect(settings.globalDefaultKnowledgeBaseIds).toEqual([ctx.kb.id]);

      const badPreview = await runtime.preview(
        { commandId: 'config.set-global-defaults', args: { knowledgeBaseIds: ['ghost-kb'] } },
        context,
      );
      expect(badPreview.ok).toBe(false);
      expect(String(badPreview.reason)).toContain('绑定的知识库不存在');
    } finally {
      ctx.db.close();
    }
  });

  it('复合场景 recipe.project-setup：预览列出原子步骤、执行两步成功；绑定失败时报告已创建项目', async () => {
    const ctx = seed([]);
    try {
      const context = { conversationId: 'conv-recipe' };
      const runtime = createOpsRuntime(ctx.deps);
      const args = { name: '复合项目', knowledgeBaseIds: [ctx.kb.id], defaultAssistantId: 'missing-assistant' };
      const preview = await runtime.preview({ commandId: 'recipe.project-setup', args }, context);
      expect(preview.ok).toBe(true);
      expect((preview.data as { steps: unknown[] }).steps).toHaveLength(2);
      const token = (preview.data as { confirm: { token: string } }).confirm.token;
      const failed = await runtime.executeWrite(
        { commandId: 'recipe.project-setup', args, confirmToken: token },
        context,
      );
      expect(failed.ok).toBe(false);
      expect(String(failed.reason)).toContain('validation_error');
      expect((failed.data as { createdProjectId?: string }).createdProjectId).toBeTruthy();
      expect((failed.data as { steps: Array<{ status: string }> }).steps[1]?.status).toBe('failed');
      expect(createProjectRepository(ctx.db).listAll().some((p) => p.name === '复合项目')).toBe(true);

      // 审计查询命令可读回最近 ops_command 摘要（不含参数正文）
      const audit = await runtime.execute('audit.list', { limit: 5 }, context);
      expect(audit.ok).toBe(true);
      const items = (audit.data as { items: Array<Record<string, unknown>> }).items;
      expect(items.length).toBeGreaterThan(0);
      expect(JSON.stringify(items)).not.toContain('复合项目');
    } finally {
      ctx.db.close();
    }
  });
});
