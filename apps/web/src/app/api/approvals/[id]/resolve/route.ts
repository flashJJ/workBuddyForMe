import { createHash } from 'node:crypto';
import { ApiError } from '@wbfm/shared/errors';
import { approvalDecisionSchema, canonicalJson, idParamSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** 审批绑定摘要前缀：只落脱敏哈希前缀，不写 argsSummary/bindingSummary 原文与 token */
function bindingPrefixOf(input: {
  tool?: string | null;
  argsSummary?: string | null;
  bindingSummary?: string | null;
}): string {
  const digest = createHash('sha256')
    .update(
      canonicalJson({
        tool: input.tool ?? null,
        argsSummary: input.argsSummary ?? null,
        bindingSummary: input.bindingSummary ?? null,
      }),
    )
    .digest('hex');
  return digest.slice(0, 12);
}

/** POST /api/approvals/:id/resolve：一次性允许/拒绝（工具确认或 Flow 人工节点） */
export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(approvalDecisionSchema, await readJsonBody(request));
  // v7.10 Task 0：resolve 前先取审批项以记录绑定哈希前缀；resolve 仅结束挂起等待，不签发 grant/ticket
  const pending = services.approvals.list().find((item) => item.id === id) ?? null;
  const ok = services.approvals.resolve(id, input);
  if (!ok) throw ApiError.notFound('审批项', id);
  // 审计脱敏：只记 approval id、decision、binding 哈希前缀与来源；不记 token/正文
  services.audit.safeAppend({
    kind: 'approval_resolved',
    actor: 'user',
    runId: pending?.runId ?? null,
    conversationId: pending?.conversationId ?? null,
    tool: pending?.tool ?? null,
    decision: input.action,
    reasonCode: 'APPROVALS_API_RESOLVE',
    outcome: `source:approvals-api;approval:${id};binding:${bindingPrefixOf(pending ?? {})}`,
  });
  return jsonOk({ ok: true });
});
