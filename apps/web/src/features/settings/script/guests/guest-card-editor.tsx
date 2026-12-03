'use client';

import * as React from 'react';
import {
  guestPackPayloadSchema,
  KOKORO_VOICE_OPTIONS,
  type GuestCard,
  type GuestPackPayload,
} from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  buildGuestCard,
  buildGuestPack,
  EMPTY_GUEST_DRAFT,
  type GuestCardDraft,
} from './guest-card-model';

/**
 * v6.15 M2：客串角色卡编辑器（产出 guests.json 草案）。
 *
 * 只做草稿与预检：模型来自已登记形象，添加时跑统一校验器；
 * 导出下载 JSON，不写入注册表、不自动安装。
 */
const INPUT =
  'h-8 rounded-md border border-input bg-ui-control px-2 text-sm text-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

export interface GuestCardEditorProps {
  /** 已登记形象 id（内置 VRM + 内置 Live2D） */
  modelOptions: readonly string[];
  /** 已存在的客串 id（内容包） */
  existingIds?: readonly string[];
  /** 导出回调；缺省下载 guests.json（测试注入捕获） */
  onExport?: (payload: GuestPackPayload) => void;
}

function downloadJson(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function GuestCardEditor(props: GuestCardEditorProps) {
  const { t } = useI18n();
  const [draft, setDraft] = React.useState<GuestCardDraft>(EMPTY_GUEST_DRAFT);
  const [cards, setCards] = React.useState<GuestCard[]>([]);
  const [errors, setErrors] = React.useState<readonly string[]>([]);
  const [exported, setExported] = React.useState(false);

  const patch = (key: keyof GuestCardDraft, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setExported(false);
  };

  const add = () => {
    const result = buildGuestCard({
      draft,
      models: props.modelOptions,
      existingIds: [...(props.existingIds ?? []), ...cards.map((card) => card.id)],
    });
    if (!result.ok) {
      setErrors(result.errors);
      setExported(false);
      return;
    }
    setCards((prev) => [...prev, result.card]);
    // 保留形象选择，连续添加同一形象的多个客串更顺手
    setDraft({ ...EMPTY_GUEST_DRAFT, model: draft.model });
    setErrors([]);
    setExported(false);
  };

  const remove = (index: number) => {
    setCards((prev) => prev.filter((_, item) => item !== index));
    setExported(false);
  };

  const exportPack = () => {
    if (cards.length === 0) {
      setErrors(['guest:empty']);
      return;
    }
    const parsed = guestPackPayloadSchema.safeParse(buildGuestPack(cards));
    if (!parsed.success) {
      setErrors(
        parsed.error.issues.map((issue) => `guest:pack:${issue.path.join('.') || 'root'}`),
      );
      return;
    }
    setErrors([]);
    setExported(true);
    if (props.onExport) props.onExport(parsed.data);
    else downloadJson('guests.json', JSON.stringify(parsed.data, null, 2));
  };

  return (
    <section className="space-y-2 border-t pt-3" data-testid="guest-card-editor">
      <div>
        <p className="text-sm font-medium">{t('settings.script.guestEditor.title')}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('settings.script.guestEditor.hint')}
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{t('settings.script.guestEditor.id')}</span>
          <input
            className={INPUT}
            value={draft.id}
            placeholder={t('settings.script.guestEditor.idPlaceholder')}
            onChange={(event) => patch('id', event.target.value)}
            data-testid="guest-card-id"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{t('settings.script.guestEditor.model')}</span>
          <select
            className={INPUT}
            value={draft.model}
            onChange={(event) => patch('model', event.target.value)}
            data-testid="guest-card-model"
          >
            <option value="">{t('settings.script.guestEditor.modelPlaceholder')}</option>
            {props.modelOptions.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{t('settings.script.guestEditor.name')}</span>
          <input
            className={INPUT}
            value={draft.name}
            placeholder={t('settings.script.guestEditor.namePlaceholder')}
            onChange={(event) => patch('name', event.target.value)}
            data-testid="guest-card-name"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{t('settings.script.guestEditor.voice')}</span>
          <select
            className={INPUT}
            value={draft.voiceSid}
            onChange={(event) => patch('voiceSid', event.target.value)}
            data-testid="guest-card-voice"
          >
            <option value="">{t('settings.script.guestEditor.voiceDefault')}</option>
            {KOKORO_VOICE_OPTIONS.map((option) => (
              <option key={option.sid} value={option.sid}>
                {`${option.sid} · ${option.voice}`}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted-foreground">{t('settings.script.guestEditor.scale')}</span>
          <input
            className={INPUT}
            inputMode="decimal"
            value={draft.scaleTo}
            placeholder={t('settings.script.guestEditor.scalePlaceholder')}
            onChange={(event) => patch('scaleTo', event.target.value)}
            data-testid="guest-card-scale"
          />
        </label>
      </div>

      <div>
        <Button type="button" size="sm" onClick={add} data-testid="guest-card-add">
          {t('settings.script.guestEditor.add')}
        </Button>
      </div>

      {errors.length > 0 && (
        <ul className="space-y-0.5 text-xs text-destructive" data-testid="guest-card-errors">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}

      <div>
        <p className="text-xs font-medium">{t('settings.script.guestEditor.cards')}</p>
        {cards.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground" data-testid="guest-card-empty">
            {t('settings.script.guestEditor.empty')}
          </p>
        ) : (
          <ul className="mt-1 space-y-1">
            {cards.map((card, index) => (
              <li
                key={card.id}
                className="flex items-center justify-between gap-2 rounded-md border bg-ui-row px-2.5 py-1.5 text-xs"
                data-testid={`guest-card-item-${card.id}`}
              >
                <span>
                  {card.name ? `${card.name} (${card.id})` : card.id} · {card.model}
                  {card.voice?.speakerSid !== undefined
                    ? ` · sid ${card.voice.speakerSid}`
                    : ''}
                  {card.scale?.to !== undefined ? ` · ×${card.scale.to}` : ''}
                </span>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => remove(index)}
                  data-testid={`guest-card-remove-${card.id}`}
                >
                  {t('settings.script.guestEditor.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={exportPack}
          disabled={cards.length === 0}
          data-testid="guest-card-export"
        >
          {t('settings.script.guestEditor.export')}
        </Button>
        {exported && (
          <span className="text-xs text-muted-foreground" data-testid="guest-card-exported">
            {t('settings.script.guestEditor.exported')}
          </span>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {t('settings.script.guestEditor.readonlyHint')}
      </p>
    </section>
  );
}
