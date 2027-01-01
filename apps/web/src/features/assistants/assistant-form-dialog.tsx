'use client';

import * as React from 'react';
import type { Assistant } from '@wbfm/shared/types';
import {
  ASSISTANT_ENABLED_TOOLS_MAX,
  ASSISTANT_SKILL_NAMES_MAX,
} from '@wbfm/shared/constants';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useAllModels } from '@/lib/hooks/provider';
import { useKnowledgeBases } from '@/lib/hooks/knowledge';
import { useAssistantMutations } from '@/lib/hooks/assistant';
import { useMcpTools } from '@/lib/hooks/capability';
import { useDirtyFormGuard } from '@/lib/hooks/use-dirty-form-guard';
import { useI18n } from '@/lib/i18n/use-i18n';
import { AssistantToolsField } from './assistant-tools-field';
import { AssistantSkillsField } from './assistant-skills-field';
import { AssistantMemoryField } from './assistant-memory-field';
import { AssistantExpressionField } from './assistant-expression-field';
import { AssistantPersonalityField } from './assistant-personality-field';
import { buildAssistantBody, type AssistantFormShape } from './assistant-form-body';
import { toForm, presetToForm, type AssistantPreset } from './assistant-form-state';
import { AssistantIdentityFields } from './assistant-identity-fields';
import { AssistantCardField } from './assistant-card-field';
import { AssistantGenerationFields } from './fields/assistant-generation-fields';
import { AssistantKnowledgeField } from './fields/assistant-knowledge-field';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assistant?: Assistant | null;
  /** v2.4 P0-2：模板预填（仅新建，编辑时忽略） */
  preset?: AssistantPreset | null;
}

type FormState = AssistantFormShape;

export function AssistantFormDialog({ open, onOpenChange, assistant, preset }: Props) {
  const { t } = useI18n();
  const isEdit = Boolean(assistant);
  const mutations = useAssistantMutations();
  const { data: models } = useAllModels();
  const { data: knowledgeBases } = useKnowledgeBases();
  const { data: mcpTools } = useMcpTools();
  const toast = useToast();
  const [form, setForm] = React.useState<FormState>(() => toForm(assistant));
  const [submitting, setSubmitting] = React.useState(false);
  const { captureBaseline, handleOpenChange, requestClose, closeWithoutGuard } =
    useDirtyFormGuard({ open, value: form, onOpenChange });

  React.useEffect(() => {
    if (!open) return;
    const next = preset && !assistant ? presetToForm(preset) : toForm(assistant);
    setForm(next);
    captureBaseline(next);
  }, [open, assistant, preset, captureBaseline]);

  const update = (patch: Partial<FormState>) => setForm((prev) => ({ ...prev, ...patch }));
  const chatModels = (models ?? []).filter((model) => model.capabilities.includes('chat'));

  const toggleTool = (tool: string) => {
    setForm((prev) => {
      const has = prev.enabledTools.includes(tool);
      return {
        ...prev,
        enabledTools: has
          ? prev.enabledTools.filter((t) => t !== tool)
          : [...prev.enabledTools, tool],
      };
    });
  };

  const toggleKnowledgeBase = (kbId: string) => {
    setForm((prev) => {
      const has = prev.knowledgeBaseIds.includes(kbId);
      const knowledgeBaseIds = has
        ? prev.knowledgeBaseIds.filter((id) => id !== kbId)
        : [...prev.knowledgeBaseIds, kbId];
      return {
        ...prev,
        knowledgeBaseIds,
        // 全部取消关联时，连带移除知识库检索工具
        enabledTools:
          knowledgeBaseIds.length > 0
            ? prev.enabledTools
            : prev.enabledTools.filter((tool) => tool !== 'knowledge_search'),
      };
    });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) return;
    setSubmitting(true);
    try {
      if (isEdit && assistant) {
        await mutations.update.mutateAsync({ id: assistant.id, body: buildAssistantBody(form) });
        toast.success(t('assistants.form.updated'));
      } else {
        await mutations.create.mutateAsync(buildAssistantBody(form));
        toast.success(t('assistants.form.created'));
      }
      closeWithoutGuard();
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'toast.saveFailed', withDetail: true }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? t('assistants.form.editTitle') : t('assistants.form.createTitle')}</DialogTitle>
          <DialogDescription>{t('assistants.form.description')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <AssistantIdentityFields
            emoji={form.emoji}
            name={form.name}
            color={form.color}
            onUpdate={update}
          />

          <AssistantCardField value={form.cardId} onChange={(cardId) => update({ cardId })} />

          <div className="space-y-1.5">
            <Label htmlFor="assistant-prompt">{t('assistants.form.promptLabel')}</Label>
            <Textarea
              id="assistant-prompt"
              value={form.systemPrompt}
              onChange={(e) => update({ systemPrompt: e.target.value })}
              rows={5}
              maxLength={8000}
              disabled={Boolean(form.cardId)}
              placeholder={t('assistants.form.promptPlaceholder')}
            />
          </div>

          <AssistantGenerationFields
            values={{
              temperature: form.temperature,
              topP: form.topP,
              maxTokens: form.maxTokens,
              modelId: form.modelId,
              fallbackModelIds: form.fallbackModelIds,
            }}
            models={chatModels}
            onUpdate={update}
          />

          <AssistantKnowledgeField
            knowledgeBases={knowledgeBases ?? []}
            selectedIds={form.knowledgeBaseIds}
            onToggle={toggleKnowledgeBase}
          />

          <AssistantToolsField
            enabledTools={form.enabledTools}
            hasKnowledgeBases={form.knowledgeBaseIds.length > 0}
            retrieveAlways={form.retrieveAlways}
            mcpTools={mcpTools ?? []}
            toolLimit={ASSISTANT_ENABLED_TOOLS_MAX}
            onToggleTool={toggleTool}
            onRetrieveAlwaysChange={(value) => update({ retrieveAlways: value })}
          />

          <AssistantSkillsField
            value={form.skillNames}
            limit={ASSISTANT_SKILL_NAMES_MAX}
            onChange={(skillNames) => update({ skillNames })}
          />

          <AssistantMemoryField
            checked={form.memoryEnabled}
            onChange={(value) => update({ memoryEnabled: value })}
          />

          <AssistantExpressionField
            checked={form.expressionEnabled}
            onChange={(value) => update({ expressionEnabled: value })}
          />

          <AssistantPersonalityField
            values={{
              personalityFrankness: form.personalityFrankness,
              personalityTsundere: form.personalityTsundere,
              personalityShy: form.personalityShy,
              personalityTolerance: form.personalityTolerance,
            }}
            onChange={(patch) => update(patch)}
          />

          <DialogFooter>
            <Button type="button" variant="outline" onClick={requestClose}>
              {t('common.actions.cancel')}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? t('assistants.form.saving') : t('common.actions.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
