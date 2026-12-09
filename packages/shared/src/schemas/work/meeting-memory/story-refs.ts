import { z } from 'zod';
import {
  MEETING_STORY_REF_LIMITS,
  MEETING_STORY_REF_KINDS,
  type MeetingStoryRef,
} from '../../../types/meeting';

const id = z.string().trim().min(1).max(160);

export const meetingStoryRefSchema = z.object({
  kind: z.enum(MEETING_STORY_REF_KINDS),
  id,
  weekKey: z.string().max(20).optional(),
  occurredAt: z.string().max(80).optional(),
  sourceType: z.string().max(80).optional(),
});

export const meetingStoryRefsSchema = z.array(meetingStoryRefSchema)
  .max(MEETING_STORY_REF_LIMITS.MAX_REFS);

/** 仅保留白名单字段并按 kind+id 去重；非法输入由调用方降级为空数组。 */
export function normalizeMeetingStoryRefs(value: unknown): MeetingStoryRef[] {
  const parsed = meetingStoryRefsSchema.safeParse(value);
  if (!parsed.success) return [];
  const seen = new Set<string>();
  const refs: MeetingStoryRef[] = [];
  for (const ref of parsed.data) {
    const key = `${ref.kind}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push(ref);
  }
  return refs;
}

export type MeetingStoryRefInvalidReason = 'too-long' | 'invalid-json' | 'invalid-shape';

/** 数据库/归档中的坏引用不能拖垮会议详情；超长 JSON 直接视为不可用。 */
export function parseMeetingStoryRefsJson(
  raw: string | null | undefined,
  onInvalid?: (diagnostic: { reason: MeetingStoryRefInvalidReason; rawLength: number }) => void,
): MeetingStoryRef[] {
  if (!raw || raw === '[]') return [];
  const rawLength = raw.length;
  if (rawLength > MEETING_STORY_REF_LIMITS.JSON_MAX_CHARS) {
    onInvalid?.({ reason: 'too-long', rawLength });
    return [];
  }
  try {
    const parsed = meetingStoryRefsSchema.safeParse(JSON.parse(raw) as unknown);
    if (!parsed.success) {
      onInvalid?.({ reason: 'invalid-shape', rawLength });
      return [];
    }
    return normalizeMeetingStoryRefs(parsed.data);
  } catch {
    onInvalid?.({ reason: 'invalid-json', rawLength });
    return [];
  }
}

export function serializeMeetingStoryRefs(refs: MeetingStoryRef[] | undefined): string {
  const normalized = normalizeMeetingStoryRefs(refs ?? []);
  const json = JSON.stringify(normalized);
  if (json.length > MEETING_STORY_REF_LIMITS.JSON_MAX_CHARS) return '[]';
  return json;
}

export { MEETING_STORY_REF_LIMITS };
