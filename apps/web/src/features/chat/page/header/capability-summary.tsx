'use client';

import * as React from 'react';
import type { Assistant } from '@wbfm/shared/types';
import {
  describeCapabilityReason,
  resolveEffectiveCapabilityView,
  type CapabilityMcpServerStatus,
  type CapabilityReasonCode,
} from '@wbfm/shared/capability-scope';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useMcpServers, useMcpTools, useSkills } from '@/lib/hooks/capability';
import { useSettings } from '@/lib/hooks/provider';
import type { ProjectContextKnowledgeBase } from '@/features/projects';

/**
 * v2.4 M4（P1-2）：当前助手能力摘要——模型 / 知识库 / 技能 / 工具一屏可见，
 * 避免「对话中不知道这个助手到底挂了什么」。只读展示，不提供写操作。
 * v2.23：四个 chip 合并为一行小字并整体截断，顶栏不再占两行高度。
 * v7.52：知识库计数消费有效集合（全局默认 + 助手 + 项目，已过滤缺失），title 显示来源拆分。
 * v7.53：技能/工具/知识库统一消费 shared EffectiveCapabilityView（有效数 + 被拦原因 + 生效模型）。
 */
export function CapabilitySummary({
  assistant,
  knowledgeBases,
  projectId,
  effectiveModelId,
}: {
  assistant: Assistant;
  knowledgeBases?: ProjectContextKnowledgeBase[];
  /** v7.53：项目能力收紧（settings KV projectCapabilityScopes） */
  projectId?: string | null;
  /** v7.53：会话级模型覆盖后的生效模型 ID */
  effectiveModelId?: string | null;
}) {
  const { t } = useI18n();
  const { data: skills } = useSkills();
  const { data: settings } = useSettings();
  const { data: mcpServers } = useMcpServers();
  const { data: mcpTools } = useMcpTools();

  const skillList = skills ?? [];
  const enabledSkillNames = skillList.filter((skill) => skill.enabled).map((skill) => skill.name);
  const knownSkillNames = skillList.map((skill) => skill.name);
  const skillTools: Record<string, string[]> = {};
  for (const skill of skillList) {
    if (skill.enabled && skill.manifest?.allowedTools?.length) {
      skillTools[skill.name] = [...skill.manifest.allowedTools];
    }
  }
  const mcpServerStatus: Record<string, CapabilityMcpServerStatus> | undefined =
    mcpServers !== undefined
      ? Object.fromEntries(
          mcpServers.map((server) => {
            const tools = (mcpTools ?? [])
              .filter((tool) => tool.serverName === server.name)
              .map((tool) => tool.qualifiedName);
            const available = server.enabled && server.status === 'connected';
            const reasonCode: CapabilityReasonCode | undefined = available
              ? undefined
              : server.enabled
                ? 'mcp_disconnected'
                : 'global_not_enabled';
            return [
              server.name,
              {
                available,
                ...(reasonCode ? { reasonCode } : {}),
                ...(tools.length > 0 ? { tools } : {}),
              },
            ];
          }),
        )
      : undefined;

  const pageView = resolveEffectiveCapabilityView({
    assistant: {
      enabledTools: assistant.enabledTools,
      skillNames: assistant.skillNames,
      knowledgeBaseIds: assistant.knowledgeBaseIds,
    },
    assistantScopes: settings?.assistantCapabilityScopes?.[assistant.id] ?? null,
    globalDefaults: {
      knowledgeBaseIds: settings?.globalDefaultKnowledgeBaseIds ?? [],
      skillNames: settings?.globalDefaultSkillNames ?? [],
      toolNames: settings?.globalDefaultToolNames ?? [],
      mcpServerNames: settings?.globalDefaultMcpServerNames ?? [],
    },
    enabledSkillNames,
    knownSkillNames,
    skillTools,
    mcpServerStatus,
    projectScope: projectId ? settings?.projectCapabilityScopes?.[projectId] ?? null : null,
    ...(knowledgeBases
      ? {
          effectiveKnowledgeBaseIds: knowledgeBases.map((kb) => kb.id),
          knowledgeBaseSources: Object.fromEntries(knowledgeBases.map((kb) => [kb.id, kb.source])),
        }
      : {}),
    session: 'chat',
  });

  const skillCount = pageView.skills.available.length;
  const globalSkills = pageView.skills.mode === 'inherit';
  const kbCount = pageView.knowledgeBases.available.length;
  const kbSources = knowledgeBases
    ? knowledgeBases.reduce(
        (acc, kb) => ({ ...acc, [kb.source]: acc[kb.source] + 1 }),
        { global: 0, assistant: 0, project: 0 },
      )
    : null;
  const toolCount = pageView.tools.available.length;
  const mcpCount = pageView.tools.available.filter((name) => name.startsWith('mcp:')).length;
  const blocked = pageView.tools.items.filter((item) => item.kind === 'tool' && !item.available);
  const reasonCounts = new Map<CapabilityReasonCode, number>();
  for (const item of blocked) {
    reasonCounts.set(item.reasonCode, (reasonCounts.get(item.reasonCode) ?? 0) + 1);
  }
  const blockedReasons = [...reasonCounts.entries()]
    .map(([code, count]) =>
      count > 1 ? `${describeCapabilityReason(code)} ×${count}` : describeCapabilityReason(code),
    )
    .join(' · ');
  const effectiveModel = effectiveModelId ?? assistant.modelId ?? null;

  const summary = [
    effectiveModel
      ? t('assistants.capability.modelBoundId', { model: effectiveModel })
      : t('assistants.capability.modelDefault'),
    kbSources
      ? t('assistants.capability.kbSources', {
          count: kbCount,
          global: kbSources.global,
          assistant: kbSources.assistant,
          project: kbSources.project,
        })
      : t('assistants.capability.kb', { count: kbCount }),
    globalSkills
      ? t('assistants.capability.skillsGlobal', { count: skillCount })
      : t('assistants.capability.skills', { count: skillCount }),
    mcpCount > 0
      ? t('assistants.capability.toolsMcp', { count: toolCount, mcp: mcpCount })
      : t('assistants.capability.tools', { count: toolCount }),
    ...(blocked.length > 0
      ? [t('assistants.capability.blocked', { count: blocked.length, reasons: blockedReasons })]
      : []),
  ].join('  ·  ');

  return (
    <div
      className="truncate text-[11px] leading-snug text-muted-foreground"
      title={summary}
      data-testid="chat-capability-summary"
    >
      {summary}
    </div>
  );
}
