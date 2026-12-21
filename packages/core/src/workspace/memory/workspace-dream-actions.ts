import { z } from 'zod';
import { workspacePathSchema } from '@wbfm/shared/schemas';
import type { MemoryDreamSummary } from '@wbfm/shared/types';
import { MEMORY_WORKSPACE_DREAM_MAX_ACTIONS } from '@wbfm/shared/constants';
import type { createMemoryWorkspaceService } from './workspace-service';

/** v5.3 dreaming 动作：T0 维护动作 + T1 纠错/事实提升（低置信转复核）。 */

const evidenceSchema = {
  evidenceMessageIds: z.array(z.string()).min(1).max(5),
  confidence: z.number().min(0).max(1),
};

export const dreamActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_dashboard'),
    content: z.string().max(262_144),
    reason: z.string().max(200).default(''),
  }),
  z.object({
    action: z.literal('upsert_page'),
    path: workspacePathSchema,
    content: z.string().max(262_144),
    reason: z.string().max(200).default(''),
  }),
  z.object({
    action: z.literal('merge_pages'),
    paths: z.array(workspacePathSchema).min(2).max(5),
    targetPath: workspacePathSchema,
    reason: z.string().max(200).default(''),
  }),
  z.object({
    action: z.literal('fix_links'),
    links: z.array(z.object({ from: workspacePathSchema, to: workspacePathSchema })).max(20),
    reason: z.string().max(200).default(''),
  }),
  z.object({
    action: z.literal('correct_note'),
    path: workspacePathSchema,
    content: z.string().max(262_144),
    ...evidenceSchema,
    reason: z.string().max(200).default(''),
  }),
  z.object({
    action: z.literal('promote_fact'),
    content: z.string().min(1).max(500),
    kind: z.enum(['fact', 'preference', 'rule']).default('fact'),
    ...evidenceSchema,
    reason: z.string().max(200).default(''),
  }),
  z.object({
    action: z.literal('refute_rule'),
    ruleId: z.string().min(1).max(64),
    evidenceMessageIds: z.array(z.string()).min(1).max(5),
    confidence: z.number().min(0).max(1),
    reason: z.string().max(200).default(''),
  }),
  z.object({
    action: z.literal('propose_constraint'),
    content: z.string().min(1).max(500),
    subjectKey: z.string().min(1).max(120).optional(),
    reason: z.string().max(200).default(''),
  }),
]);

export const dreamResponseSchema = z.array(dreamActionSchema).max(MEMORY_WORKSPACE_DREAM_MAX_ACTIONS);

export type DreamAction = z.infer<typeof dreamActionSchema>;

export function parseDreamActions(raw: string): DreamAction[] {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) return [];
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    const result = dreamResponseSchema.safeParse(parsed);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

export async function applyDreamAction(
  workspace: ReturnType<typeof createMemoryWorkspaceService>,
  assistantId: string,
  action: DreamAction,
  summary: MemoryDreamSummary,
): Promise<void> {
  summary.actions += 1;
  if (action.action === 'update_dashboard') {
    workspace.write({
      assistantId,
      path: '/memory/global.md',
      content: action.content,
      actor: 'dream',
    });
    summary.pagesWritten += 1;
    return;
  }
  if (action.action === 'upsert_page') {
    workspace.write({
      assistantId,
      path: action.path,
      content: action.content,
      actor: 'dream',
    });
    summary.pagesWritten += 1;
    return;
  }
  if (action.action === 'fix_links') {
    for (const link of action.links) {
      workspace.link(assistantId, link.from, link.to);
    }
    summary.linksFixed += action.links.length;
    return;
  }
  if (action.action === 'correct_note') {
    const result = workspace.correctNote({
      assistantId,
      path: action.path,
      content: action.content,
      evidenceMessageIds: action.evidenceMessageIds,
      confidence: action.confidence,
    });
    if (result.applied) summary.pagesWritten += 1;
    else summary.pendingReviews += 1;
    return;
  }
  if (action.action === 'promote_fact') {
    const result = await workspace.promoteFact({
      assistantId,
      content: action.content,
      kind: action.kind,
      evidenceMessageIds: action.evidenceMessageIds,
      confidence: action.confidence,
    });
    if (result.applied) summary.factsPromoted += 1;
    else summary.pendingReviews += 1;
    return;
  }
  if (action.action === 'refute_rule') {
    // v5.4：规则反驳永不自动生效，只创建 T1 复核项
    workspace.requestRuleRefute({
      assistantId,
      memoryId: action.ruleId,
      evidenceMessageIds: action.evidenceMessageIds,
      confidence: action.confidence,
    });
    summary.pendingReviews += 1;
    return;
  }
  if (action.action === 'propose_constraint') {
    // v5.5：硬约束永不自动，只创建 T2 复核项
    workspace.requestConstraintChange({
      assistantId,
      content: action.content,
      subjectKey: action.subjectKey,
      reason: action.reason,
    });
    summary.pendingReviews += 1;
    return;
  }
  // merge_pages：合并正文到目标，再归档来源（保留版本，不物理删除）
  const parts = action.paths
    .map((path) => workspace.read(assistantId, path))
    .filter((node): node is NonNullable<typeof node> => Boolean(node))
    .map((node) => `## ${node.title}\n${node.content}`);
  if (parts.length === 0) return;
  workspace.write({
    assistantId,
    path: action.targetPath,
    content: parts.join('\n\n'),
    actor: 'dream',
  });
  for (const path of action.paths) {
    if (path === action.targetPath) continue;
    workspace.delete(assistantId, path, 'dream');
  }
  summary.pagesMerged += 1;
}
