import { z } from 'zod';

/** v5.3 复核负载：correct / promote / refute 共用；v5.4 增加反驳目标。 */
export const reviewPayloadSchema = z.object({
  content: z.string().min(1),
  kind: z.enum(['fact', 'preference', 'rule']).optional(),
  /** v5.4：反驳复核指向的规则记忆 id */
  memoryId: z.string().min(1).max(64).optional(),
  evidenceMessageIds: z.array(z.string()).min(1).max(5),
  confidence: z.number().min(0).max(1),
  sourceConversationId: z.string().nullable().optional(),
});

export interface ReviewActionInput {
  assistantId: string;
  content: string;
  evidenceMessageIds: string[];
  confidence: number;
  sourceConversationId?: string | null;
}
