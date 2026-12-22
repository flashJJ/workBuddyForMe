/** 自定义触发器表单模型（从 custom-trigger-form-dialog.tsx 外提，守 260 行预警） */
import type { EventTriggerView } from '@wbfm/shared/schemas';
import { BUILT_IN_EVENTS } from '@wbfm/shared/events';

export interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: EventTriggerView | null;
  defaultAssistantId?: string;
}

export interface FormState {
  assistantId: string;
  eventId: string;
  /** 短语用换行编辑 */
  phrasesText: string;
  cooldownMinutes: number;
  startHour: number;
  endHour: number;
  maxPerDay: number;
  minIntimacy: number;
  enabled: boolean;
}

export const COOLDOWN_OPTIONS = [5, 10, 30, 60, 180, 360, 720];

export function toForm(trigger: EventTriggerView | null, defaultAssistantId: string): FormState {
  if (trigger) {
    return {
      assistantId: trigger.assistantId,
      eventId: trigger.eventId,
      phrasesText: trigger.phrases.join('\n'),
      cooldownMinutes: Math.round(trigger.cooldownMs / 60_000),
      startHour: trigger.startHour,
      endHour: trigger.endHour,
      maxPerDay: trigger.maxPerDay,
      minIntimacy: trigger.minIntimacy,
      enabled: trigger.enabled,
    };
  }
  return {
    assistantId: defaultAssistantId,
    eventId: BUILT_IN_EVENTS[0]?.id ?? '',
    phrasesText: '',
    cooldownMinutes: 30,
    startHour: 0,
    endHour: 23,
    maxPerDay: 3,
    minIntimacy: 0,
    enabled: true,
  };
}
