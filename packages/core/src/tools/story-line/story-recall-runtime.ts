import type { Assistant } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import type { Tool, ToolContext } from '../types';
import { recallStory, renderStoryRecall } from '../../story-line/review';
import { storyRecallTool } from './story-recall-tool';

/** 空白名单的旧边界不变：仅记忆助手额外获得只读故事回忆。 */
export function buildEmptyToolMap(assistant: Assistant): Map<string, Tool> {
  return assistant.memoryEnabled
    ? new Map([['story_recall', storyRecallTool]])
    : new Map();
}

export function injectStoryRecall(map: Map<string, Tool>, assistant: Assistant): void {
  if (assistant.memoryEnabled && !map.has('story_recall')) {
    map.set('story_recall', storyRecallTool);
  }
}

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
