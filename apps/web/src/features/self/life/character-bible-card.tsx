'use client';

import * as React from 'react';
import type { CharacterBible, CharacterBiblePatch } from '@wbfm/shared/pet-life';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useCharacterBible, useLifeMutations } from './use-life';

function linesToList(value: string): string[] {
  return value.split(/[,，、\n]/).map((item) => item.trim()).filter(Boolean);
}

interface Draft {
  displayName: string;
  selfReference: string;
  voice: string;
  quirks: string;
  traits: string;
  abilities: string;
  likes: string;
  dislikes: string;
  boundaries: string;
  want: string;
  need: string;
  fear: string;
}

function toDraft(bible: CharacterBible): Draft {
  return {
    displayName: bible.identity.displayName,
    selfReference: bible.identity.selfReference,
    voice: bible.identity.voice,
    quirks: bible.identity.quirks.join('，'),
    traits: bible.traits.map((trait) => trait.name).join('，'),
    abilities: bible.abilities.join('，'),
    likes: bible.likes.join('，'),
    dislikes: bible.dislikes.join('，'),
    boundaries: bible.boundaries.join('，'),
    want: bible.want,
    need: bible.need,
    fear: bible.fear,
  };
}

/** v7.12 角色圣经编辑：性格/能力/口癖/Want-Need-Fear，保存后参与后续决策。 */
export function CharacterBibleCard() {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { data } = useCharacterBible();
  const { saveBible, resetBible } = useLifeMutations();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const bible = data?.bible;

  React.useEffect(() => {
    if (bible) setDraft(toDraft(bible));
  }, [bible]);
  if (!bible || !draft) return null;

  const set = (key: keyof Draft, value: string) => setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  const save = async () => {
    const traitNames = linesToList(draft.traits);
    const patch: CharacterBiblePatch = {
      displayName: draft.displayName,
      selfReference: draft.selfReference,
      voice: draft.voice,
      quirks: linesToList(draft.quirks),
      traits: traitNames.map((name) => ({
        name,
        intensity: bible.traits.find((item) => item.name === name)?.intensity ?? 3,
      })),
      abilities: linesToList(draft.abilities),
      likes: linesToList(draft.likes),
      dislikes: linesToList(draft.dislikes),
      boundaries: linesToList(draft.boundaries),
      want: draft.want,
      need: draft.need,
      fear: draft.fear,
    };
    try {
      await saveBible.mutateAsync(patch);
      toast.success(t('self.life.saved'));
    } catch {
      toast.error(t('self.life.saveFailed'));
    }
  };
  const reset = async () => {
    const ok = await confirm({
      title: t('self.life.resetTitle'),
      description: t('self.life.resetConfirm'),
      confirmText: t('self.life.reset'),
    });
    if (!ok) return;
    try {
      await resetBible.mutateAsync();
      toast.success(t('self.life.resetDone'));
    } catch {
      toast.error(t('self.life.saveFailed'));
    }
  };

  const field = (id: keyof Draft, label: string) => (
    <label className="space-y-1 text-xs" htmlFor={`self-life-${id}`}>
      <span className="block text-muted-foreground">{label}</span>
      <input
        id={`self-life-${id}`}
        data-testid={`self-life-${id}`}
        className="h-8 w-full rounded-md border px-2 text-sm"
        value={draft[id]}
        onChange={(event) => set(id, event.target.value)}
      />
    </label>
  );

  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="self-life-bible">
      <div>
        <h3 className="text-sm font-semibold">{t('self.life.bibleTitle')}</h3>
        <p className="text-xs text-muted-foreground">{t('self.life.bibleHint')}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('displayName', t('self.life.displayName'))}
        {field('selfReference', t('self.life.selfReference'))}
        {field('voice', t('self.life.voice'))}
        {field('quirks', t('self.life.quirks'))}
        {field('traits', t('self.life.traits'))}
        {field('abilities', t('self.life.abilities'))}
        {field('likes', t('self.life.likes'))}
        {field('dislikes', t('self.life.dislikes'))}
        {field('boundaries', t('self.life.boundaries'))}
        {field('want', t('self.life.want'))}
        {field('need', t('self.life.need'))}
        {field('fear', t('self.life.fear'))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" data-testid="self-life-save" disabled={saveBible.isPending} onClick={() => void save()}>
          {t('self.life.save')}
        </Button>
        <Button type="button" variant="outline" size="sm" data-testid="self-life-reset" disabled={resetBible.isPending || data?.defaulted === true} onClick={() => void reset()}>
          {t('self.life.reset')}
        </Button>
      </div>
    </section>
  );
}
