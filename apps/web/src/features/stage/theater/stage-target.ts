'use client';

import * as React from 'react';
import type { StageMode } from '../use-stage-controller';
import {
  THEATER_EPISODES,
  findTheaterEpisode,
  localizeTheaterEpisode,
  type TheaterEpisode,
} from './theater-script';

export interface StageTarget {
  runId: string | null;
  meetingId: string | null;
  theater: boolean;
  episodeId: string | null;
  /** v6.0 M5：?stage=script&scene=id */
  script: boolean;
  sceneId: string | null;
}

/** 目标优先级：script > theater > meeting > run > mock */
export function resolveStageMode(target: StageTarget): StageMode {
  if (target.script) return 'script';
  if (target.theater) return 'theater';
  if (target.meetingId) return 'meeting';
  if (target.runId) return 'run';
  return 'mock';
}

/**
 * 舞台深链解析：run / meeting / play（M4）/ script（M5）。
 * effect 内读 window，首帧恒等于 SSR 避免水合错配。
 */
export function useStageTarget(): StageTarget {
  const [target, setTarget] = React.useState<StageTarget>({
    runId: null,
    meetingId: null,
    theater: false,
    episodeId: null,
    script: false,
    sceneId: null,
  });
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // v6.0 M5：剧本 id 含点号（show.*.sample / gen.*），只拦空白与非法字符
    const clean = (v: string | null) => (v && /^[a-zA-Z0-9._-]{1,120}$/.test(v) ? v : null);
    const stage = params.get('stage');
    setTarget({
      runId: clean(params.get('run')),
      meetingId: clean(params.get('meeting')),
      theater: stage === 'play',
      episodeId: clean(params.get('ep')),
      script: stage === 'script',
      sceneId: clean(params.get('scene')),
    });
  }, []);
  return target;
}

/**
 * v6.17：剧场剧集选择。未手动选择时回落到深链 `?ep=` 或默认集；
 * 切换只改本地状态，不重载页面。
 */
export function useTheaterEpisode(
  deepLinkId: string | null,
  locale: string,
): {
  episode: TheaterEpisode;
  options: { id: string; title: string }[];
  select: (id: string) => void;
} {
  const [picked, setPicked] = React.useState<string | null>(null);
  const activeId = picked ?? deepLinkId;
  const episode = React.useMemo(
    () => localizeTheaterEpisode(findTheaterEpisode(activeId), locale),
    [activeId, locale],
  );
  const options = React.useMemo(
    () =>
      THEATER_EPISODES.map((item) => ({
        id: item.id,
        title: localizeTheaterEpisode(item, locale).title,
      })),
    [locale],
  );
  return { episode, options, select: setPicked };
}
