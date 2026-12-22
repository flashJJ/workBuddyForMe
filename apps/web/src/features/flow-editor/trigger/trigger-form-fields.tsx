'use client';

import { FolderOpen, Webhook } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/use-i18n';

export type TriggerKind = 'webhook' | 'file';

interface Props {
  kind: TriggerKind;
  name: string;
  path: string;
  extensions: string;
  recursive: boolean;
  published: boolean;
  onKindChange: (kind: TriggerKind) => void;
  onNameChange: (value: string) => void;
  onPathChange: (value: string) => void;
  onExtensionsChange: (value: string) => void;
  onRecursiveChange: (value: boolean) => void;
}

/** 新建触发器表单：类型切换与 Webhook / 文件监听字段（未发布时禁用） */
export function TriggerFormFields({
  kind,
  name,
  path,
  extensions,
  recursive,
  published,
  onKindChange,
  onNameChange,
  onPathChange,
  onExtensionsChange,
  onRecursiveChange,
}: Props) {
  const { t } = useI18n();
  return (
    <div className="space-y-2 rounded border p-3">
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={kind === 'webhook' ? 'default' : 'outline'}
          onClick={() => onKindChange('webhook')}
        >
          <Webhook className="h-3.5 w-3.5" />
          {t('flowEditor.trigger.kindWebhook')}
        </Button>
        <Button
          size="sm"
          variant={kind === 'file' ? 'default' : 'outline'}
          onClick={() => onKindChange('file')}
        >
          <FolderOpen className="h-3.5 w-3.5" />
          {t('flowEditor.trigger.kindFile')}
        </Button>
      </div>

      <label className="block space-y-1">
        <span className="text-xs font-medium">{t('flowEditor.trigger.nameLabel')}</span>
        <Input
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
          placeholder={t('flowEditor.trigger.namePlaceholder')}
          disabled={!published}
        />
      </label>

      {kind === 'file' ? (
        <>
          <label className="block space-y-1">
            <span className="text-xs font-medium">{t('flowEditor.trigger.pathLabel')}</span>
            <Input
              value={path}
              onChange={(event) => onPathChange(event.target.value)}
              placeholder={t('flowEditor.trigger.pathPlaceholder')}
              disabled={!published}
              spellCheck={false}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">{t('flowEditor.trigger.extensionsLabel')}</span>
            <Input
              value={extensions}
              onChange={(event) => onExtensionsChange(event.target.value)}
              placeholder="md,txt"
              disabled={!published}
              spellCheck={false}
            />
            <span className="block text-[11px] text-muted-foreground">
              {t('flowEditor.trigger.extensionsHint')}
            </span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={recursive}
              disabled={!published}
              onChange={(event) => onRecursiveChange(event.target.checked)}
            />
            {t('flowEditor.trigger.recursive')}
          </label>
        </>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {t('flowEditor.trigger.webhookHint')}
        </p>
      )}
    </div>
  );
}
