import type { WorkSource } from '@wbfm/shared';
import type { MessageKey } from '@wbfm/shared/i18n';

/** 工作信号来源 → 工作台列表来源徽标文案 */
export const WORK_SOURCE_KEYS: Record<WorkSource, MessageKey> = {
  task: 'nav.workSourceTask',
  flow: 'nav.workSourceFlow',
  agent: 'nav.workSourceAgent',
  chat: 'nav.workSourceChat',
  meeting: 'nav.workSourceMeeting',
  subagent: 'nav.workSourceSubagent',
};
