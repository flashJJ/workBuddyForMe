'use client';

import { useI18n } from '@/lib/i18n/use-i18n';

export interface SelfProfileFieldValues {
  displayName: string;
  selfReference: string;
  origin: string;
  traits: string;
  likes: string;
  dislikes: string;
  boundaries: string;
}

interface Props {
  values: SelfProfileFieldValues;
  onChange: (patch: Partial<SelfProfileFieldValues>) => void;
}

/** 自我档案基础字段：名字/自称/来历与四组清单 */
export function SelfProfileFields({ values, onChange }: Props) {
  const { t } = useI18n();
  const listFields = [
    {
      label: t('self.profile.traits'),
      value: values.traits,
      set: (value: string) => onChange({ traits: value }),
      testId: 'self-profile-traits',
    },
    {
      label: t('self.profile.likes'),
      value: values.likes,
      set: (value: string) => onChange({ likes: value }),
      testId: 'self-profile-likes',
    },
    {
      label: t('self.profile.dislikes'),
      value: values.dislikes,
      set: (value: string) => onChange({ dislikes: value }),
      testId: 'self-profile-dislikes',
    },
    {
      label: t('self.profile.boundaries'),
      value: values.boundaries,
      set: (value: string) => onChange({ boundaries: value }),
      testId: 'self-profile-boundaries',
    },
  ];

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">{t('self.profile.displayName')}</span>
          <input
            value={values.displayName}
            maxLength={30}
            data-testid="self-profile-name"
            className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
            onChange={(event) => onChange({ displayName: event.target.value })}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">
            {t('self.profile.selfReference')}
          </span>
          <input
            value={values.selfReference}
            maxLength={20}
            data-testid="self-profile-reference"
            className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
            onChange={(event) => onChange({ selfReference: event.target.value })}
          />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="block text-xs text-muted-foreground">{t('self.profile.origin')}</span>
        <textarea
          value={values.origin}
          rows={3}
          maxLength={300}
          data-testid="self-profile-origin"
          placeholder={t('self.profile.originEmpty')}
          className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
          onChange={(event) => onChange({ origin: event.target.value })}
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        {listFields.map((field) => (
          <label key={field.testId} className="space-y-1">
            <span className="block text-xs text-muted-foreground">{field.label}</span>
            <textarea
              value={field.value}
              rows={2}
              data-testid={field.testId}
              placeholder={t('self.profile.listHint')}
              className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
              onChange={(event) => field.set(event.target.value)}
            />
          </label>
        ))}
      </div>
    </>
  );
}
