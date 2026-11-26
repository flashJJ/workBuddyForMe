import { ToolArgError, type Tool, type ToolContext, type ToolResult } from '../types';

/** v5.5：Agent 只能提议硬约束/固定项变更，确认前不生效。 */

function bridge(ctx: ToolContext) {
  if (!ctx.memoryWorkspace) throw new ToolArgError('记忆工作区未启用');
  return ctx.memoryWorkspace;
}

function ok(output: string, summary: string): ToolResult {
  return { ok: true, output, summary };
}

function fail(message: string): ToolResult {
  return { ok: false, output: message, summary: message };
}

function str(raw: unknown, key: string): string {
  if (!raw || typeof raw !== 'object') throw new ToolArgError('参数必须是对象');
  const value = (raw as Record<string, unknown>)[key];
  if (typeof value !== 'string' || !value.trim()) throw new ToolArgError(`缺少参数 ${key}`);
  return value;
}

function optionalStr(raw: unknown, key: string): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = (raw as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export const memoryProposeChangeTool: Tool = {
  name: 'memory_propose_change',
  description:
    '提交硬约束或固定项变更复核。只创建复核项并返回 reviewId，确认前不生效；不能直接写记忆或修改权限。',
  permission: 'write',
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['constraint', 'pinned'], description: '变更类型' },
      content: { type: 'string', description: 'constraint 必填：约束正文' },
      subjectKey: { type: 'string', description: 'constraint 可选：稳定主体键' },
      memoryId: { type: 'string', description: 'pinned 必填：目标记忆 id' },
      pinned: { type: 'boolean', description: 'pinned 必填：true 固定，false 取消固定' },
      reason: { type: 'string', description: '可选：提议原因' },
    },
    required: ['kind'],
    additionalProperties: false,
  },
  async run(rawArgs, ctx) {
    try {
      const kind = str(rawArgs, 'kind');
      if (kind === 'constraint') {
        const result = bridge(ctx).proposeChange({
          kind: 'constraint',
          content: str(rawArgs, 'content'),
          subjectKey: optionalStr(rawArgs, 'subjectKey'),
          reason: optionalStr(rawArgs, 'reason'),
        });
        return ok(
          `已提交约束复核 ${result.reviewId}（到期 ${result.expiresAt ?? '—'}），确认前不生效`,
          '已提交约束复核',
        );
      }
      if (kind === 'pinned') {
        const raw = rawArgs as Record<string, unknown> | null;
        if (typeof raw?.pinned !== 'boolean') throw new ToolArgError('缺少参数 pinned');
        const result = bridge(ctx).proposeChange({
          kind: 'pinned',
          memoryId: str(rawArgs, 'memoryId'),
          pinned: raw.pinned,
          reason: optionalStr(rawArgs, 'reason'),
        });
        return ok(
          `已提交固定项复核 ${result.reviewId}（到期 ${result.expiresAt ?? '—'}），确认前不生效`,
          '已提交固定项复核',
        );
      }
      throw new ToolArgError('kind 只支持 constraint 或 pinned');
    } catch (error) {
      return fail(error instanceof Error ? error.message : '提交复核失败');
    }
  },
};
