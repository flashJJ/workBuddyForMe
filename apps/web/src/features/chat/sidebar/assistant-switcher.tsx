'use client';

import type { Assistant } from '@wbfm/shared/types';
import { useToast } from '@/components/common/toast';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  assistants: Assistant[];
  value: string;
  disabled?: boolean;
  onChange: (assistantId: string) => void;
}

export function AssistantSwitcher({ assistants, value, disabled, onChange }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const current = assistants.find((item) => item.id === value);
  // v7.37：切换角色只换新消息归属，旧任务保留在原角色名下（提示可切回继续或停止）
  const handleChange = (next: string) => {
    if (next !== value && current) toast.info(t('chat.switchAssistantNotice', { name: current.name }));
    onChange(next);
  };
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="shrink-0 text-sm text-muted-foreground">{t('chat.currentAssistant')}</span>
      <SimpleSelect
        aria-label={t('chat.switchAssistantAria')}
        data-testid="assistant-switcher"
        className="h-8 w-full min-w-0 max-w-[12rem]"
        value={value}
        disabled={disabled || assistants.length === 0}
        onValueChange={handleChange}
      >
        {assistants.map((assistant) => (
          <option key={assistant.id} value={assistant.id}>
            {assistant.emoji ? `${assistant.emoji} ` : ''}
            {assistant.name}
          </option>
        ))}
      </SimpleSelect>
    </div>
  );
}
