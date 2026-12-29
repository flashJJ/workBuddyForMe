import type { Assistant } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import type { ToolContext } from '../types';
import { recallStory, renderStoryRecall } from '../../story-line/review';

export function createStoryRecallContext(
  deps: ServiceDeps,
  assistant: Assistant,
): Pick<ToolContext, 'recallStory'> {
  return {
    recallStory: (input) => {
      const result = recallStory(deps.db, { assistantId: assistant.id }, input);
      return {
        output: renderStoryRecall(result),
        count: result.reviews.length + result.events.length,
      };
    },
  };
}
