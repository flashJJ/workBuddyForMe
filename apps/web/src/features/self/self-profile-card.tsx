'use client';

import * as React from 'react';
import type { SelfProfile } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfMutations } from './use-self';

interface Props {
  profile: SelfProfile;
  /** 自我记忆总开关：关闭时不自动触发首次自述 */
  enabled: boolean;
}

const splitList = (value: string): string[] =>
  value
    .split(/[,，、\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);

const joinList = (value: string[]): string => value.join('\n');

/** 自我档案：名字、自称、来历与四组清单；首次进入自动触发一次「觉醒」 */
export function SelfProfileCard({ profile, enabled }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { updateProfile, awaken } = useSelfMutations();
  const [displayName, setDisplayName] = React.useState(profile.displayName);
  const [selfReference, setSelfReference] = React.useState(profile.selfReference ?? '');
  const [origin, setOrigin] = React.useState(profile.origin ?? '');
  const [traits, setTraits] = React.useState(joinList(profile.traits));
  const [likes, setLikes] = React.useState(joinList(profile.likes));
  const [dislikes, setDislikes] = React.useState(joinList(profile.dislikes));
  const [boundaries, setBoundaries] = React.useState(joinList(profile.boundaries));

  React.useEffect(() => {
    setDisplayName(profile.displayName);
    setSelfReference(profile.selfReference ?? '');
    setOrigin(profile.origin ?? '');
    setTraits(joinList(profile.traits));
    setLikes(joinList(profile.likes));
    setDislikes(joinList(profile.dislikes));
    setBoundaries(joinList(profile.boundaries));
  }, [profile]);

  const awakenMutate = awaken.mutate;
  const awakenAttempted = React.useRef(false);
  React.useEffect(() => {
    if (!enabled || profile.originStoryAt || awakenAttempted.current) return;
    awakenAttempted.current = true;
    awakenMutate();
  }, [enabled, profile.originStoryAt, awakenMutate]);

  const save = async () => {
    try {
      await updateProfile.mutateAsync({
        displayName: displayName.trim() || profile.displayName,
        selfReference: selfReference.trim() || null,
        origin: origin.trim() || null,
        traits: splitList(traits),
        likes: splitList(likes),
        dislikes: splitList(dislikes),
        boundaries: splitList(boundaries),
      });
      toast.success(t('self.profile.saved'));
    } catch {
      toast.error(t('self.profile.saveFailed'));
    }
  };

  const paused = profile.status === 'paused';

  const togglePause = async () => {
    if (!paused) {
      const ok = await confirm({
        title: t('self.profile.pauseTitle'),
        description: t('self.profile.pauseConfirm'),
        confirmText: t('self.profile.pause'),
      });
      if (!ok) return;
    }
    try {
      await updateProfile.mutateAsync({ status: paused ? 'active' : 'paused' });
      toast.success(t(paused ? 'self.profile.resumedToast' : 'self.profile.pausedToast'));
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const statusKey =
    profile.status === 'paused'
      ? 'self.profile.statusPaused'
      : profile.status === 'archived'
        ? 'self.profile.statusArchived'
        : 'self.profile.statusActive';

  const listFields = [
    { label: t('self.profile.traits'), value: traits, set: setTraits, testId: 'self-profile-traits' },
    { label: t('self.profile.likes'), value: likes, set: setLikes, testId: 'self-profile-likes' },
    { label: t('self.profile.dislikes'), value: dislikes, set: setDislikes, testId: 'self-profile-dislikes' },
    {
      label: t('self.profile.boundaries'),
      value: boundaries,
      set: setBoundaries,
      testId: 'self-profile-boundaries',
    },
  ];

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-profile-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{t('self.profile.title')}</p>
        <span className="text-xs text-muted-foreground" data-testid="self-profile-status">
          {t('self.profile.status')}：{t(statusKey)} ·{' '}
          {t('self.profile.version', { version: profile.narrativeVersion })}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">{t('self.profile.displayName')}</span>
          <input
            value={displayName}
            maxLength={30}
            data-testid="self-profile-name"
            className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">
            {t('self.profile.selfReference')}
          </span>
          <input
            value={selfReference}
            maxLength={20}
            data-testid="self-profile-reference"
            className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
            onChange={(event) => setSelfReference(event.target.value)}
          />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="block text-xs text-muted-foreground">{t('self.profile.origin')}</span>
        <textarea
          value={origin}
          rows={3}
          maxLength={300}
          data-testid="self-profile-origin"
          placeholder={t('self.profile.originEmpty')}
          className="w-full rounded-lg border bg-ui-control px-2 py-1.5 text-sm"
          onChange={(event) => setOrigin(event.target.value)}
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

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={updateProfile.isPending} onClick={() => void save()}>
          {t('self.profile.save')}
        </Button>
        {!profile.originStoryAt && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="self-awaken"
            disabled={awaken.isPending}
            onClick={() => awaken.mutate()}
          >
            {awaken.isPending ? t('self.profile.awakening') : t('self.profile.awaken')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-testid="self-pause"
          disabled={updateProfile.isPending}
          onClick={() => void togglePause()}
        >
          {paused ? t('self.profile.resume') : t('self.profile.pause')}
        </Button>
        {awaken.isError && <span className="text-xs text-destructive">{t('self.profile.awakenFailed')}</span>}
      </div>
    </div>
  );
}
