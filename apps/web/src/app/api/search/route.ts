import { z } from 'zod';
import { SESSION_EVENT_SCOPES } from '@wbfm/shared/constants';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseSearch } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

const isoDateSchema = z
  .string()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), '时间格式无效');

const querySchema = z.object({
  q: z.string().trim().min(1),
  scope: z.enum(SESSION_EVENT_SCOPES).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  /** v7.41：按项目筛选对话域事件；none 表示未分组 */
  projectId: z.string().trim().min(1).optional(),
});

/**
 * v2.9：跨会话/运行事件检索（CJK 2 字词可命中）。
 * v7.41：支持 projectId 筛选（仅对话域，复用既有 FTS 索引），并为对话事件附带项目标注。
 */
export const GET = defineRoute(({ request, services }) => {
  const query = parseSearch(querySchema, new URL(request.url));
  const fromIso = query.from ? new Date(query.from).toISOString() : undefined;
  const toIso = query.to ? new Date(query.to).toISOString() : undefined;
  const projects = services.projects.list({ includeArchived: true });
  const allConversations = services.conversations.listAll();
  let scope = query.scope;
  let scopeIds: string[] | undefined;

  if (query.projectId) {
    if (scope && scope !== 'chat') return jsonOk([]);
    scope = 'chat';
    const targetProjectId = query.projectId === 'none' ? null : query.projectId;
    if (targetProjectId && !projects.some((project) => project.id === targetProjectId)) {
      return jsonOk([]);
    }
    scopeIds = allConversations
      .filter(
        (conversation) =>
          conversation.kind === 'work' && (conversation.projectId ?? null) === targetProjectId,
      )
      .map((conversation) => conversation.id);
  }

  const rows = services.sessionLog.search(query.q, {
    ...(scope ? { scope } : {}),
    ...(scopeIds ? { scopeIds } : {}),
    ...(fromIso ? { fromIso } : {}),
    ...(toIso ? { toIso } : {}),
    limit: query.limit ?? 100,
  });

  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const conversationProjects = new Map(
    allConversations.map((conversation) => [conversation.id, conversation.projectId ?? null]),
  );
  return jsonOk(
    rows.map((event) => {
      if (event.scope !== 'chat') return event;
      const projectId = conversationProjects.get(event.scopeId) ?? null;
      return {
        ...event,
        projectId,
        projectName: projectId ? projectNames.get(projectId) ?? null : null,
      };
    }),
  );
});
