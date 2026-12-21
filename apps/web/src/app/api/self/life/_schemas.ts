import { z } from 'zod';
import {
  LIFE_ACTION_IDS,
  LIFE_DECISION_OUTCOMES,
  type LifeActionId,
  type LifeDecisionOutcome,
} from '@wbfm/shared/pet-life';

const selfKey = z.string().trim().min(1).max(160).optional();
const shortText = (max: number) => z.string().trim().max(max);

const trait = z.object({
  name: z.string().trim().min(1).max(40),
  intensity: z.number().min(1).max(5).optional(),
});

export const lifeBiblePatchSchema = z.object({
  selfKey,
  displayName: z.string().trim().min(1).max(40).optional(),
  selfReference: z.string().trim().min(1).max(20).optional(),
  origin: shortText(200).optional(),
  voice: shortText(120).optional(),
  quirks: z.array(z.string().trim().max(60)).max(8).optional(),
  traits: z.array(trait).max(6).optional(),
  abilities: z.array(z.string().trim().max(60)).max(10).optional(),
  likes: z.array(z.string().trim().max(60)).max(10).optional(),
  dislikes: z.array(z.string().trim().max(60)).max(10).optional(),
  boundaries: z.array(z.string().trim().max(60)).max(10).optional(),
  want: shortText(120).optional(),
  need: shortText(120).optional(),
  fear: shortText(120).optional(),
});

const chapterId = z.string().trim().min(1).max(60);
const threadId = z.string().trim().min(1).max(60);

export const lifeBookActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('rename-book'),
    title: z.string().trim().min(1).max(80).optional(),
    premise: z.string().trim().min(1).max(240).optional(),
  }),
  z.object({
    type: z.literal('open-chapter'),
    title: z.string().trim().min(1).max(80),
    theme: shortText(40).optional(),
    phase: shortText(40).optional(),
    goals: z.array(z.string().trim().max(80)).max(6).optional(),
  }),
  z.object({
    type: z.literal('close-chapter'),
    chapterId,
    summary: shortText(200).optional(),
  }),
  z.object({
    type: z.literal('add-thread'),
    title: z.string().trim().min(1).max(80),
    promise: shortText(200).optional(),
    chapterId: chapterId.nullable().optional(),
    priority: z.number().min(1).max(5).optional(),
    dueAt: z.string().trim().max(40).nullable().optional(),
  }),
  z.object({ type: z.literal('advance-thread'), threadId }),
  z.object({ type: z.literal('resolve-thread'), threadId, payoff: z.boolean().optional() }),
  z.object({
    type: z.literal('append-event'),
    kind: shortText(40).optional(),
    summary: z.string().trim().min(1).max(200),
    chapterId: chapterId.nullable().optional(),
    threadId: threadId.nullable().optional(),
    sourceId: z.string().trim().max(80).nullable().optional(),
  }),
]);

export const lifeBookRequestSchema = z.object({
  selfKey,
  action: lifeBookActionSchema,
});

export const lifeDecisionRecordSchema = z.object({
  selfKey,
  actionId: z.enum(LIFE_ACTION_IDS as unknown as [LifeActionId, ...LifeActionId[]]),
  outcome: z.enum(LIFE_DECISION_OUTCOMES as unknown as [LifeDecisionOutcome, ...LifeDecisionOutcome[]]),
  score: z.number().finite().min(-10).max(10).optional(),
  reasons: z.array(z.string().trim().max(40)).max(12).optional(),
  note: shortText(120).optional(),
});
