'use client';

import { useI18n } from '@/lib/i18n/use-i18n';
import { SimpleSelect } from '@/components/ui/simple-select';

const BTN =
  'rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-white/85 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40';

/** v6.0 M5：今晚有戏入口（从 StageToolbar 拆出，守行数门禁） */
export function StageTonightSection(props: { hidden: boolean; onTonight: () => void }) {
  const { t } = useI18n();
  return (
    <section
      className="rounded-lg border border-white/10 bg-white/[0.03] p-1.5"
      data-testid="stage-tonight-section"
      hidden={props.hidden}
    >
      <button
        type="button"
        className={`${BTN} w-full`}
        data-testid="stage-tonight"
        onClick={props.onTonight}
      >
        {t('stage.script.entry')}
      </button>
    </section>
  );
}

export interface StageScriptControls {
  playing: boolean;
  ended: boolean;
  onToggle: () => void;
  onRestart: () => void;
}

/** v6.0 M5：今晚有戏播放控制 */
export function StageScriptSection(props: { hidden: boolean; script?: StageScriptControls }) {
  const { t } = useI18n();
  return (
    <section
      className="space-y-1 rounded-lg border border-white/10 bg-white/[0.03] p-1.5"
      data-testid="stage-script-section"
      hidden={props.hidden}
    >
      {props.script && (
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            className={BTN}
            data-testid="stage-script-toolbar-toggle"
            onClick={props.script.onToggle}
          >
            {props.script.playing ? t('stage.script.pause') : t('stage.script.resume')}
          </button>
          <button
            type="button"
            className={BTN}
            data-testid="stage-script-toolbar-restart"
            onClick={props.script.onRestart}
          >
            {t('stage.script.restart')}
          </button>
        </div>
      )}
    </section>
  );
}

export interface StageTheaterControls {
  index: number;
  total: number;
  playing: boolean;
  shareOpen: boolean;
  /** v6.17：内置剧集清单与当前集 */
  episodes: readonly { id: string; title: string }[];
  episodeId: string;
  onSelectEpisode: (id: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onRestart: () => void;
  onToggle: () => void;
  onShare: () => void;
}

/** M4：内置小剧场控制区 */
export function StageTheaterSection(props: {
  hidden: boolean;
  theater?: StageTheaterControls;
  onExitTheater: () => void;
}) {
  const { t } = useI18n();
  return (
    <section
      className="space-y-1 rounded-lg border border-white/10 bg-white/[0.03] p-1.5"
      data-testid="stage-theater-section"
      hidden={props.hidden}
    >
      {props.theater && (
        <>
          <SimpleSelect
            aria-label={t('stage.theater.episode')}
            className="h-7 w-full min-w-0 rounded-md border-white/10 bg-white/5 px-2 py-0 text-[11px] text-white [&>option]:text-black"
            data-testid="stage-theater-episode"
            value={props.theater.episodeId}
            onValueChange={props.theater.onSelectEpisode}
          >
            {props.theater.episodes.map((episode) => (
              <option key={episode.id} value={episode.id}>
                {episode.title}
              </option>
            ))}
          </SimpleSelect>
          <p className="text-[10px] uppercase tracking-wider text-white/45">
            {t('stage.theater.title')} · {props.theater.index + 1}/{props.theater.total}
          </p>
          <div className="grid grid-cols-3 gap-1">
            <button type="button" className={BTN} data-testid="stage-theater-prev" onClick={props.theater.onPrev}>
              {t('stage.theater.prev')}
            </button>
            <button type="button" className={BTN} data-testid="stage-theater-next" onClick={props.theater.onNext}>
              {t('stage.theater.next')}
            </button>
            <button
              type="button"
              className={BTN}
              data-testid="stage-theater-restart"
              onClick={props.theater.onRestart}
            >
              {t('stage.theater.restart')}
            </button>
          </div>
          <button
            type="button"
            className={`${BTN} w-full`}
            data-testid="stage-theater-toggle"
            aria-pressed={!props.theater.playing}
            onClick={props.theater.onToggle}
          >
            {props.theater.playing ? t('stage.theater.pause') : t('stage.theater.resume')}
          </button>
          <button
            type="button"
            className={`${BTN} w-full`}
            data-testid="stage-theater-share"
            aria-pressed={props.theater.shareOpen}
            onClick={props.theater.onShare}
          >
            {t('stage.theater.share')}
          </button>
          <button
            type="button"
            className={`${BTN} w-full`}
            data-testid="stage-exit-theater"
            onClick={props.onExitTheater}
          >
            {t('stage.theater.exit')}
          </button>
        </>
      )}
    </section>
  );
}
