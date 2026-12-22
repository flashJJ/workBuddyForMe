/** v5.3：工作区笔记片段召回（批次 21 从 turn-context-assembly.ts 外提，失败静默） */
import type { ServiceDeps } from '../../../services/base/deps';
import { createMemoryWorkspaceService } from '../../../workspace/memory';
import type { OrchestratorEvent } from '../../base/types';

export async function* recallWorkspaceSnippets(
  deps: ServiceDeps,
  assistantId: string,
  userContent: string,
): AsyncGenerator<OrchestratorEvent, string | null> {
  let workspaceSnippetsBlock: string | null = null;
  try {
    const workspace = createMemoryWorkspaceService(deps);
    const workspaceRecall = workspace.recall(assistantId, userContent);
    workspaceSnippetsBlock = workspaceRecall.block;
    if (workspaceRecall.items.length > 0) {
      yield {
        event: 'workspaceMemories',
        data: {
          memories: workspaceRecall.items.map((item) => ({
            path: item.path,
            title: item.title,
            snippet: item.snippet,
            score: item.score,
          })),
        },
      };
    }
  } catch (error) {
    console.warn(
      `[wbfm] 工作区片段召回失败，本轮不注入：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  return workspaceSnippetsBlock;
}
