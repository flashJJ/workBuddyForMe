import { z } from 'zod';
import {
  MEETING_MEMORY_BATCH_STATUSES,
  MEETING_MEMORY_CANDIDATE_STATUSES,
  MEETING_MEMORY_EVENT_TYPES,
  MEMORY_KINDS,
  type MemoryKind,
} from '@wbfm/shared/types';

const id = z.string().min(1);
const timestamp = z.string().min(1);
const nullableId = z.string().nullable().optional();
const evidence = z.array(z.unknown()).optional();
const memoryId = z.string().regex(/^\d+$/);

/** v11：旧负载缺确认动作等后加字段时使用安全默认值。 */
export const meetingMemorySettingSchema = z.object({
  meetingId: id,
  readEnabled: z.boolean(),
  captureEnabled: z.boolean(),
  storyRecallEnabled: z.boolean().optional().default(false),
  updatedAt: timestamp.optional(),
});

export const meetingMemoryBatchSchema = z.object({
  id,
  meetingId: id,
  status: z.enum(MEETING_MEMORY_BATCH_STATUSES),
  trigger: z.enum(['auto', 'manual']),
  resultVersion: z.number().int().min(1),
  sourceFingerprint: z.string(),
  error: z.string().nullable().optional(),
  createdAt: timestamp,
  completedAt: z.string().nullable().optional(),
});

export const meetingMemoryCandidateSchema = z.object({
  id,
  batchId: id,
  meetingId: id,
  sourceEventKey: id,
  sourceEventId: id,
  eventType: z.enum(MEETING_MEMORY_EVENT_TYPES),
  kind: z.enum([...MEMORY_KINDS] as [MemoryKind, ...MemoryKind[]]),
  content: z.string().min(1),
  importance: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  subjectKey: nullableId,
  evidence,
  selected: z.boolean().optional(),
  recipientIds: z.array(z.string().min(1)).optional(),
  status: z.enum(MEETING_MEMORY_CANDIDATE_STATUSES).optional(),
  editVersion: z.number().int().min(1).optional(),
  confirmedMemoryId: nullableId,
  confirmationKey: nullableId,
  confirmationAction: z.enum(['create', 'merge', 'supersede']).nullable().optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const meetingMemorySourceSchema = z.object({
  // 开发期 v11 旧导出可能缺 id；用稳定唯一键派生，重复恢复仍幂等。
  id: id.optional(),
  memoryId,
  meetingId: id,
  sourceEventKey: id,
  sourceEventId: id,
  eventType: z.enum(MEETING_MEMORY_EVENT_TYPES),
  evidence,
  createdAt: timestamp.optional(),
});

export const meetingMemoryGrantSchema = z.object({
  memoryId,
  assistantId: id,
  createdAt: timestamp.optional(),
});

export type MeetingMemorySettingEntry = z.infer<typeof meetingMemorySettingSchema>;
export type MeetingMemoryBatchEntry = z.infer<typeof meetingMemoryBatchSchema>;
export type MeetingMemoryCandidateEntry = z.infer<typeof meetingMemoryCandidateSchema>;
export type MeetingMemorySourceEntry = z.infer<typeof meetingMemorySourceSchema>;
export type MeetingMemoryGrantEntry = z.infer<typeof meetingMemoryGrantSchema>;
