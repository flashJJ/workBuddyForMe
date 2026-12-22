'use client';

import * as React from 'react';
import type { SelfProfile } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfMutations } from './use-self';
import { SelfProfileFields } from './profile-card/self-profile-fields';
import { joinList, splitList, summarizeImport } from './profile-card/self-profile-utils';

interface Props {
  profile: SelfProfile;
  /** 自我记忆总开关：关闭时不自动触发首次自述 */
  enabled: boolean;
}

/** 自我档案：名字、自称、来历与四组清单；首次进入自动触发一次「觉醒」 */
export function SelfProfileCard({ profile, enabled }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { updateProfile, awaken, importSelf } = useSelfMutations();
  const fileRef = React.useRef<HTMLInputElement>(null);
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

  const importFile = async (file: File) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text()) as unknown;
    } catch {
      toast.error(t('self.import.invalid'));
      return;
    }
    const summary = summarizeImport(parsed);
    if (!summary) {
      toast.error(t('self.import.invalid'));
      return;
    }
    const ok = await confirm({
      title: t('self.import.title'),
      description: t('self.import.summary', summary),
      confirmText: t('self.import.confirm'),
    });
    if (!ok) return;
    try {
      const { result } = await importSelf.mutateAsync(parsed);
      toast.success(
        t('self.import.done', {
          memories: result.imported.memories,
          desires: result.imported.desires,
          strategies: result.imported.strategies,
          dates: result.imported.dates,
        }),
      );
    } catch {
      toast.error(t('self.import.failed'));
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

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-profile-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{t('self.profile.title')}</p>
        <span className="text-xs text-muted-foreground" data-testid="self-profile-status">
          {t('self.profile.status')}：{t(statusKey)} ·{' '}
          {t('self.profile.version', { version: profile.narrativeVersion })}
        </span>
      </div>

      <SelfProfileFields
        values={{ displayName, selfReference, origin, traits, likes, dislikes, boundaries }}
        onChange={(patch) => {
          if (patch.displayName !== undefined) setDisplayName(patch.displayName);
          if (patch.selfReference !== undefined) setSelfReference(patch.selfReference);
          if (patch.origin !== undefined) setOrigin(patch.origin);
          if (patch.traits !== undefined) setTraits(patch.traits);
          if (patch.likes !== undefined) setLikes(patch.likes);
          if (patch.dislikes !== undefined) setDislikes(patch.dislikes);
          if (patch.boundaries !== undefined) setBoundaries(patch.boundaries);
        }}
      />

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
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="self-import"
          disabled={importSelf.isPending}
          onClick={() => fileRef.current?.click()}
        >
          {t('self.import.button')}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          data-testid="self-import-file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void importFile(file);
          }}
        />
        {awaken.isError && <span className="text-xs text-destructive">{t('self.profile.awakenFailed')}</span>}
      </div>
    </div>
  );
}
