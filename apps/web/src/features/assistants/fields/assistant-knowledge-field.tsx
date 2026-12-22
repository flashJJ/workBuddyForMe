'use client';

import type { KnowledgeBase } from '@wbfm/shared/types';
import { ASSISTANT_KNOWLEDGE_BASES_MAX } from '@wbfm/shared/constants';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  knowledgeBases: KnowledgeBase[];
  selectedIds: string[];
  onToggle: (kbId: string) => void;
}

/** 助手知识库关联：多选上限提示与空态 */
export function AssistantKnowledgeField({ knowledgeBases, selectedIds, onToggle }: Props) {
  const { t } = useI18n();
  const atLimit = selectedIds.length >= ASSISTANT_KNOWLEDGE_BASES_MAX;
  return (
    <div className="space-y-1.5">
      <Label>{t('assistants.form.kbLabel')}</Label>
      {knowledgeBases.length > 0 ? (
        <div
          className="space-y-1 rounded-md border bg-ui-row p-2.5"
          role="group"
          aria-label={t('assistants.form.kbLabel')}
        >
          {knowledgeBases.map((kb) => {
            const checked = selectedIds.includes(kb.id);
            const disabled = atLimit && !checked;
            return (
              <label
                key={kb.id}
                className={`flex items-center gap-2 text-sm ${
                  disabled ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer'
                }`}
                data-testid={`assistant-kb-option-${kb.id}`}
              >
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onToggle(kb.id)}
                />
                <span>{kb.name}</span>
              </label>
            );
          })}
          <p className="pt-0.5 text-[11px] text-muted-foreground">
            {t('assistants.form.kbMultiHint')}
          </p>
          {atLimit && (
            <p className="text-[11px] text-muted-foreground">
              {t('assistants.form.kbLimitHint', { max: ASSISTANT_KNOWLEDGE_BASES_MAX })}
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t('assistants.form.kbEmpty')}</p>
      )}
    </div>
  );
}
