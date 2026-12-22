/** 自我纪念日与时间线类型（从 types/self/self.ts 外提，守 260 行预警） */
import type { Timestamped } from '../domain';

/** v5.10 纪念日类别：生日 / 纪念日 / 自定义 */
export const SELF_DATE_KINDS = ['birthday', 'anniversary', 'custom'] as const;
export type SelfDateKind = (typeof SELF_DATE_KINDS)[number];

/** v5.10 纪念日：公历月日，按年重复 */
export interface SelfDate extends Timestamped {
  id: string;
  selfKey: string;
  kind: SelfDateKind;
  title: string;
  month: number;
  day: number;
  /** 起始年；为空时只记月日，不算第 N 个 */
  year: number | null;
  leadDays: number;
  enabled: boolean;
  /** 最近一次提醒对应的发生日（本地 YYYY-MM-DD） */
  lastAnnouncedOn: string | null;
}

/** 面板视图：附带下一次发生信息 */
export interface SelfDateView extends SelfDate {
  /** 距离下一次发生日的自然日差；停用或未来起始年为 null */
  daysUntil: number | null;
  /** 第 N 个；无 year 时 null */
  ordinal: number | null;
  /** 下一次发生日（本地 YYYY-MM-DD）；停用或未来起始年为 null */
  nextOn: string | null;
}

export interface SelfDateInput {
  kind?: SelfDateKind;
  title: string;
  month: number;
  day: number;
  year?: number | null;
  leadDays?: number;
  enabled?: boolean;
}

/** 时间线来源：档案 / 关系里程碑 / 自我记忆 / 纪念日 */
export type SelfTimelineKind = 'profile' | 'milestone' | 'memory' | 'date';

export interface SelfTimelineEntry {
  id: string;
  kind: SelfTimelineKind;
  at: string;
  title: string;
  refKind: string | null;
  refId: string | null;
}

/** 面板时间信息：相处天数、上次聊天、下一个日子、本周统计 */
export interface SelfTemporalOverview {
  daysTogether: number;
  lastChatAt: string | null;
  nextDate: SelfDateView | null;
  weekly: {
    memories: number;
    milestones: number;
    initiatives: number;
    replies: number;
  };
}
