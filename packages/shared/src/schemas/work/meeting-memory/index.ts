export * from './story-refs';
export * from './knowledge-refs';

import { z } from 'zod';
import {
  MEETING_MEMORY_EVENT_TYPES,
  type MeetingMemoryEventType,
} from '../../../types/meeting-memory';

export const meetingMemorySettingsUpdateSchema = z
  .object({
    readEnabled: z.boolean().optional(),
    captureEnabled: z.boolean().optional(),
    storyRecallEnabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, '至少提供一个记忆设置');
export type MeetingMemorySettingsUpdateInput = z.infer<
  typeof meetingMemorySettingsUpdateSchema
>;

export const meetingMemoryEvidenceSchema = z.object({
  type: z.enum([
    'message',
    'document',
    'note',
    'meeting_message',
    'meeting_conclusion',
    'meeting_action_item',
  ]),
  refId: z.string().trim().min(1).max(120),
  excerpt: z.string().max(500).optional(),
  meetingId: z.string().trim().min(1).max(120).optional(),
  seq: z.number().int().positive().optional(),
});

export const meetingMemoryCandidateEditSchema = z
  .object({
    content: z.string().trim().min(1).max(500).optional(),
    kind: z.enum(['fact', 'preference', 'event', 'relationship']).optional(),
    eventType: z.enum(MEETING_MEMORY_EVENT_TYPES).optional(),
    importance: z.number().min(0).max(1).optional(),
    selected: z.boolean().optional(),
    recipientIds: z.array(z.string().trim().min(1).max(80)).min(1).max(4).optional(),
    editVersion: z.number().int().positive(),
  })
  .refine((value) => Object.keys(value).some((key) => key !== 'editVersion'), '没有需要保存的修改');
export type MeetingMemoryCandidateEditInput = z.infer<
  typeof meetingMemoryCandidateEditSchema
>;

export const meetingMemoryCandidateDiscardSchema = z.object({
  editVersion: z.number().int().positive(),
});

export const meetingMemoryConfirmationSchema = z.object({
  requestId: z.string().trim().min(8).max(100),
  candidates: z
    .array(
      z.object({
        candidateId: z.string().trim().min(1).max(120),
        editVersion: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(50),
});
export type MeetingMemoryConfirmationInput = z.infer<typeof meetingMemoryConfirmationSchema>;

export const meetingMemoryGrantUpdateSchema = z.object({
  assistantIds: z.array(z.string().trim().min(1).max(80)).min(1).max(4),
  expectedVersion: z.number().int().positive().optional(),
});

export const meetingMemoryGenerateSchema = z.object({
  force: z.boolean().default(false),
});

export function eventTypeForMemoryKind(
  kind: 'fact' | 'preference' | 'event' | 'relationship',
): MeetingMemoryEventType {
  if (kind === 'relationship') return 'relationship';
  if (kind === 'preference') return 'preference';
  if (kind === 'event') return 'commitment';
  return 'decision';
}
