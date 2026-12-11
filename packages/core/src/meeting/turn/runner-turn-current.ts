import type { MeetingKnowledgeContext, MeetingServiceDeps, MeetingStoryRecallContext } from '../meeting-types';

/** runner 每一代 speaker 的迟到结果守卫；成员删除与 turn 换代都必须停止落库。 */
export function createRunnerTurnCurrent(
  deps: Pick<MeetingServiceDeps, 'getMemberName'>,
  speakerId: string,
  isTurnCurrent?: () => boolean,
): () => boolean {
  return () => {
    try {
      return (isTurnCurrent?.() ?? true) && Boolean(deps.getMemberName(speakerId));
    } catch {
      return false;
    }
  };
}

export function runnerContextsCurrent(
  turnCurrent: () => boolean,
  story: MeetingStoryRecallContext | null,
  knowledge: MeetingKnowledgeContext | null,
): boolean {
  // policy 只决定是否提供/采用知识工具；普通回答开始后不因策略变化中断。
  return turnCurrent() && story?.isCurrent() !== false && knowledge?.isCurrent() !== false;
}
