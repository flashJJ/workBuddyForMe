import { createHash } from 'node:crypto';
import type { StoryReviewSource } from '@wbfm/shared/types';

export const REVIEW_SOURCE_DIGEST_ALGORITHM = 'sha256';

/** 只承诺发现依赖集合被删改，不是抵御整档一致伪造的签名。 */
export function digestReviewSources(sources: StoryReviewSource[]): string {
  const canonical = [...sources]
    .map((source) => [
      source.eventId, source.memoryId ?? null,
      source.sourceKey, source.meetingId ?? null,
    ])
    .sort((left, right) => {
      const a = String(left[0]);
      const b = String(right[0]);
      return a < b ? -1 : a > b ? 1 : 0;
    })
    .map((row) => JSON.stringify(row));
  return createHash('sha256').update(canonical.join('\n'), 'utf8').digest('hex');
}

export interface ReviewSourceIntegrity {
  sourceCount: number;
  sourceDigest: string;
  sourceDigestAlgorithm: typeof REVIEW_SOURCE_DIGEST_ALGORITHM;
}

export function reviewSourceIntegrity(
  sources: StoryReviewSource[],
): ReviewSourceIntegrity {
  return {
    sourceCount: sources.length,
    sourceDigest: digestReviewSources(sources),
    sourceDigestAlgorithm: REVIEW_SOURCE_DIGEST_ALGORITHM,
  };
}

/** 旧开发数据/旧档没有完整性摘要；活动回顾不能据此证明原依赖集合完整。 */
export function matchesReviewSourceIntegrity(
  expected: Partial<ReviewSourceIntegrity> | null | undefined,
  actual: StoryReviewSource[],
): boolean {
  if (!expected || expected.sourceDigestAlgorithm !== REVIEW_SOURCE_DIGEST_ALGORITHM
    || !Number.isInteger(expected.sourceCount) || typeof expected.sourceDigest !== 'string') return false;
  return expected.sourceCount === actual.length && expected.sourceDigest === digestReviewSources(actual);
}
