import {
  createConversationRepository,
  createTaskRunRepository,
  createWorkPlanRepository,
} from '@wbfm/database';
import type { AgentRunView, SubagentRunView, TaskRunView } from '@wbfm/shared/schemas';
import { recordAgentRunMemory } from './task-memory';
import { createSettingsService } from '../services/settings/settings-service';
import { createConversationService } from '../services/assistant/conversation-service';
import type { ServiceDeps } from '../services/base/deps';
import { agentText, subagentText, taskFinalResult, taskText } from './completion/text';

/**
 * v2.8 完成回投：后台作业终态后向所属会话追加一条助手消息。
 * 幂等键 run_completions(run_id, kind)：重复终态（重启/竞态）只落库一次。
 * 无会话的运行只写状态，不追加消息。
 */

export function createRunCompletionService(deps: ServiceDeps) {
  const completions = createWorkPlanRepository(deps.db);
  const conversations = createConversationRepository(deps.db);
  const tasks = createTaskRunRepository(deps.db);
  const conversationService = createConversationService(deps);
  const settings = createSettingsService(deps);
  const lang = (): 'zh-CN' | 'en-US' =>
    settings.get().language === 'en-US' ? 'en-US' : 'zh-CN';

  const append = (runId: string, kind: string, status: string, conversationId: string, content: string): void => {
    if (!conversationId) return;
    if (!conversations.findById(conversationId)) return;
    if (!completions.claimCompletion(runId, kind, status)) return;
    conversationService.appendMessage({
      conversationId,
      role: 'assistant',
      content,
      status: 'completed',
    });
  };

  return {
    completeTask(run: TaskRunView): void {
      if (run.status !== 'completed' && run.status !== 'failed' && run.status !== 'stopped') return;
      const finalResult = taskFinalResult(tasks, run.id);
      append(run.id, 'task', run.status, run.conversationId, taskText(run, lang(), finalResult));
    },

    completeAgent(run: AgentRunView): void {
      if (run.status === 'running') return;
      append(
        run.id,
        'agent',
        run.status,
        run.conversationId ?? '',
        agentText(run, lang()),
      );
      // v4.7 P2：任务级记忆沉淀（失败不阻断回投）
      void recordAgentRunMemory(deps, run).catch(() => { /* 忽略：任务级记忆沉淀失败不阻断结果回投 */ });
    },

    /** v2.11：外部代理终态回投（幂等键 run_id + kind='subagent'） */
    completeSubagent(run: SubagentRunView): void {
      if (run.status === 'queued' || run.status === 'running') return;
      append(
        run.id,
        'subagent',
        run.status,
        run.conversationId ?? '',
        subagentText(run, lang()),
      );
    },

    /**
     * v2.8 定时跟进：到点（markFired 之后）向会话注入一条助手消息。
     * 幂等键用本次预定时刻，保证「最多一次」。
     */
    completeFollowUp(params: {
      scheduleId: string;
      occurrenceAt: string;
      conversationId: string;
      text: string;
    }): void {
      append(
        `schedule:${params.scheduleId}:${params.occurrenceAt}`,
        'follow_up',
        'fired',
        params.conversationId,
        params.text,
      );
    },
  };
}
