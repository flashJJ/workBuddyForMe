import { z } from 'zod';
import {
  MEETING_KNOWLEDGE_REF_LIMITS,
  type MeetingKnowledgeRef,
} from '../../../types/meeting';

const id = z.string().trim().min(1).max(160);
const documentName = z.string().transform((value) => value.trim().slice(0, 240))
  .pipe(z.string().min(1).max(240));
const sectionPath = z.array(z.string().transform((value) =>
  value.slice(0, MEETING_KNOWLEDGE_REF_LIMITS.SECTION_CHARS_MAX)))
  .transform((items) => items.slice(0, MEETING_KNOWLEDGE_REF_LIMITS.SECTION_MAX));

export const meetingKnowledgeRefSchema = z.object({
  kind: z.literal('knowledge'),
  documentId: id,
  documentName,
  pageNo: z.number().int().min(1).max(100_000).nullable().optional(),
  sectionPath: sectionPath.optional(),
  grantVersion: z.number().int().min(1),
  turnId: z.string().max(160).optional(),
}).strict();

export const meetingKnowledgeRefsSchema = z.array(meetingKnowledgeRefSchema)
  .max(MEETING_KNOWLEDGE_REF_LIMITS.MAX_REFS);

/** 非法附属来源只降级为空，不阻断合法会议转录；不保留未知字段。 */
export function normalizeMeetingKnowledgeRefs(value: unknown): MeetingKnowledgeRef[] {
  const parsed = meetingKnowledgeRefsSchema.safeParse(value);
  if (!parsed.success) return [];
  const seen = new Set<string>();
  const refs: MeetingKnowledgeRef[] = [];
  for (const ref of parsed.data) {
    const key = `${ref.documentId}:${ref.pageNo ?? ''}:${(ref.sectionPath ?? []).join('/')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push(ref);
  }
  return refs;
}

export type MeetingKnowledgeRefInvalidReason = 'too-long' | 'invalid-json' | 'invalid-shape';

export function parseMeetingKnowledgeRefsJson(
  raw: string | null | undefined,
  onInvalid?: (diagnostic: { reason: MeetingKnowledgeRefInvalidReason; rawLength: number }) => void,
): MeetingKnowledgeRef[] {
  if (!raw || raw === '[]') return [];
  const rawLength = raw.length;
  if (rawLength > MEETING_KNOWLEDGE_REF_LIMITS.JSON_MAX_CHARS) {
    onInvalid?.({ reason: 'too-long', rawLength });
    return [];
  }
  try {
    const parsed = meetingKnowledgeRefsSchema.safeParse(JSON.parse(raw) as unknown);
    if (!parsed.success) {
      onInvalid?.({ reason: 'invalid-shape', rawLength });
      return [];
    }
    return normalizeMeetingKnowledgeRefs(parsed.data);
  } catch {
    onInvalid?.({ reason: 'invalid-json', rawLength });
    return [];
  }
}

export function serializeMeetingKnowledgeRefs(refs: MeetingKnowledgeRef[] | undefined): string {
  const normalized = normalizeMeetingKnowledgeRefs(refs ?? []);
  const json = JSON.stringify(normalized);
  return json.length > MEETING_KNOWLEDGE_REF_LIMITS.JSON_MAX_CHARS ? '[]' : json;
}

export const meetingKnowledgeGrantUpdateSchema = z.object({
  enabled: z.boolean(),
  knowledgeBaseId: z.string().trim().min(1).max(120).nullable().optional(),
  expectedVersion: z.number().int().min(0),
}).strict().superRefine((value, ctx) => {
  if (value.enabled && !value.knowledgeBaseId) {
    ctx.addIssue({ code: 'custom', path: ['knowledgeBaseId'], message: '启用时必须选择知识库' });
  }
});

export type MeetingKnowledgeGrantUpdateInput = z.infer<typeof meetingKnowledgeGrantUpdateSchema>;
