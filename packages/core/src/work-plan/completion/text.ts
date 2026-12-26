import type { createTaskRunRepository } from '@wbfm/database';
import type { AgentRunView, SubagentRunView, TaskRunView } from '@wbfm/shared/schemas';
import type { TaskEvidenceSummary, TaskOutcomeKind } from '../../agent/loop/task-evidence';

/** 完成回投文案与 final 步结果解析（从 run-completion.ts 外提，守 260 行预警） */

const GOAL_MAX = 60;
/** 回投正文中的证据/未竟项单项上限与条数上限（避免刷屏） */
const DETAIL_ITEM_MAX = 120;
const DETAIL_MAX_ITEMS = 5;

function shortGoal(goal: string): string {
  const trimmed = goal.trim();
  return trimmed.length > GOAL_MAX ? `${trimmed.slice(0, GOAL_MAX)}…` : trimmed;
}

function clipDetail(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > DETAIL_ITEM_MAX ? `${trimmed.slice(0, DETAIL_ITEM_MAX)}…` : trimmed;
}

export interface TaskFinalResult {
  message: string | null;
  outcomeKind?: TaskOutcomeKind;
  evidenceSummary?: TaskEvidenceSummary;
}

/** 从 task_steps 的 final 步取模型收尾正文与 v7.36 结果元数据 */
export function taskFinalResult(
  tasks: ReturnType<typeof createTaskRunRepository>,
  runId: string,
): TaskFinalResult {
  const finalStep = [...tasks.listSteps(runId)].reverse().find((step) => step.kind === 'final');
  if (!finalStep?.resultJson) return { message: null };
  try {
    const parsed = JSON.parse(finalStep.resultJson) as {
      message?: string;
      outcomeKind?: TaskOutcomeKind;
      evidenceSummary?: TaskEvidenceSummary;
    };
    const outcomeKind =
      parsed.outcomeKind === 'executed' ||
      parsed.outcomeKind === 'answered' ||
      parsed.outcomeKind === 'qa'
        ? parsed.outcomeKind
        : undefined;
    return {
      message: parsed.message?.trim() || null,
      ...(outcomeKind ? { outcomeKind } : {}),
      ...(parsed.evidenceSummary ? { evidenceSummary: parsed.evidenceSummary } : {}),
    };
  } catch {
    return { message: null };
  }
}

function resolveOutcomeKind(run: TaskRunView, final: TaskFinalResult): TaskOutcomeKind | null {
  if (final.outcomeKind) return final.outcomeKind;
  if (run.status === 'stopped' && run.stopReason === 'answered') return 'answered';
  if (run.status === 'completed') return 'executed';
  return null;
}

function taskEvidenceSuffix(
  evidence: TaskEvidenceSummary | undefined,
  lang: 'zh-CN' | 'en-US',
): string {
  if (!evidence || evidence.successfulActionCount <= 0) return '';
  const count = evidence.successfulActionCount;
  const tools = (evidence.successfulTools ?? []).slice(0, DETAIL_MAX_ITEMS);
  if (lang === 'en-US') {
    const detail =
      tools.length > 0
        ? `${tools.join(', ')} (${count})`
        : `${count} successful action${count === 1 ? '' : 's'}`;
    return ` Evidence: ${detail}.`;
  }
  const detail = tools.length > 0 ? `${tools.join('、')}（${count} 步）` : `${count} 步成功动作`;
  return ` 执行证据：${detail}。`;
}

export function taskText(run: TaskRunView, lang: 'zh-CN' | 'en-US', final: TaskFinalResult): string {
  const goal = shortGoal(run.goal);
  const finalMessage = final.message;
  const outcomeKind = resolveOutcomeKind(run, final);
  const evidenceSuffix = outcomeKind === 'executed' ? taskEvidenceSuffix(final.evidenceSummary, lang) : '';
  if (lang === 'en-US') {
    if (run.status === 'completed') {
      if (outcomeKind === 'qa') {
        return finalMessage
          ? `Task "${goal}" completed (Q&A): ${clipDetail(finalMessage)}`
          : `Task "${goal}" completed (Q&A) in ${run.stepCount} steps.`;
      }
      return finalMessage
        ? `Task "${goal}" finished: ${clipDetail(finalMessage)}${evidenceSuffix}`
        : `Task "${goal}" finished in ${run.stepCount} steps.${evidenceSuffix}`;
    }
    if (run.status === 'stopped' && run.stopReason === 'answered') {
      return finalMessage
        ? `Task "${goal}" answered without executing actions: ${clipDetail(finalMessage)}`
        : `Task "${goal}" answered without executing actions.`;
    }
    if (run.status === 'stopped' && run.stopReason === 'interrupted') {
      return `Task "${goal}" was interrupted by an app restart.`;
    }
    if (run.status === 'stopped') return `Task "${goal}" was stopped (${run.stopReason ?? 'user'}).`;
    return finalMessage
      ? `Task "${goal}" failed: ${clipDetail(finalMessage)}`
      : `Task "${goal}" failed after ${run.stepCount} steps.`;
  }
  if (run.status === 'completed') {
    if (outcomeKind === 'qa') {
      return finalMessage
        ? `任务「${goal}」已完成（问答）：${clipDetail(finalMessage)}`
        : `任务「${goal}」已完成（问答），共 ${run.stepCount} 步。`;
    }
    return finalMessage
      ? `任务「${goal}」已完成：${clipDetail(finalMessage)}${evidenceSuffix}`
      : `任务「${goal}」已完成，共 ${run.stepCount} 步。${evidenceSuffix}`;
  }
  if (run.status === 'stopped' && run.stopReason === 'answered') {
    return finalMessage
      ? `任务「${goal}」已回复（未执行操作）：${clipDetail(finalMessage)}`
      : `任务「${goal}」已回复（未执行操作）。`;
  }
  if (run.status === 'stopped' && run.stopReason === 'interrupted') {
    return `任务「${goal}」因应用重启被中断，可重新发起。`;
  }
  if (run.status === 'stopped') return `任务「${goal}」已停止（${run.stopReason ?? '用户终止'}）。`;
  return finalMessage
    ? `任务「${goal}」执行失败：${clipDetail(finalMessage)}`
    : `任务「${goal}」执行失败，共 ${run.stepCount} 步。`;
}

/** 证据名称 + 未竟事项（协作回投完整化） */
function agentDetails(run: AgentRunView, lang: 'zh-CN' | 'en-US'): string {
  const evidence = (run.finalOutcome?.evidence ?? [])
    .map((c) => c.documentName?.trim())
    .filter((name): name is string => Boolean(name))
    .slice(0, DETAIL_MAX_ITEMS);
  const unfinished = (run.finalOutcome?.unfinished ?? [])
    .map(clipDetail)
    .filter(Boolean)
    .slice(0, DETAIL_MAX_ITEMS);
  const lines = [
    evidence.length > 0
      ? `${lang === 'en-US' ? 'Evidence' : '证据'}：${[...new Set(evidence)].join('、')}`
      : '',
    unfinished.length > 0
      ? `${lang === 'en-US' ? 'Unfinished' : '未竟事项'}：${unfinished.join('；')}`
      : '',
  ].filter(Boolean);
  return lines.length > 0 ? `\n${lines.join('\n')}` : '';
}

export function agentText(run: AgentRunView, lang: 'zh-CN' | 'en-US'): string {
  const goal = shortGoal(run.goal);
  const summary = run.finalOutcome?.summary?.trim();
  const details = agentDetails(run, lang);
  if (lang === 'en-US') {
    if (run.status === 'done') {
      return summary
        ? `Collaboration "${goal}" finished: ${summary}${details}`
        : `Collaboration "${goal}" finished.`;
    }
    return `Collaboration "${goal}" ended (${run.status}).${details}`;
  }
  if (run.status === 'done') {
    return summary ? `协作「${goal}」已完成：${summary}${details}` : `协作「${goal}」已完成。${details}`;
  }
  return `协作「${goal}」已结束（${run.status}）。${details}`;
}

export function subagentText(run: SubagentRunView, lang: 'zh-CN' | 'en-US'): string {
  const goal = shortGoal(run.goal);
  const summary = run.summary?.trim();
  const reason = run.errorMessage?.trim() || run.errorCode || null;
  if (lang === 'en-US') {
    if (run.status === 'done') {
      return summary
        ? `External agent "${goal}" finished: ${summary}`
        : `External agent "${goal}" finished.`;
    }
    if (run.status === 'cancelled') return `External agent "${goal}" was cancelled.`;
    return reason
      ? `External agent "${goal}" failed: ${reason}`
      : `External agent "${goal}" failed.`;
  }
  if (run.status === 'done') {
    return summary ? `外部代理「${goal}」已完成：${summary}` : `外部代理「${goal}」已完成。`;
  }
  if (run.status === 'cancelled') return `外部代理「${goal}」已取消。`;
  return reason ? `外部代理「${goal}」失败：${reason}` : `外部代理「${goal}」失败。`;
}
