'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import type { StageMode } from '../stage-runtime/use-stage-controller';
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
 * 首帧返回空目标，水合后跟随 Next query；同路由切会也要更新世代与 SSE。
 */
export function useStageTarget(): StageTarget {
  const searchParams = useSearchParams();
  const [hydrated, setHydrated] = React.useState(false);
  React.useEffect(() => setHydrated(true), []);
  if (!hydrated) return EMPTY_TARGET;
  // v6.0 M5：剧本 id 含点号（show.*.sample / gen.*），只拦空白与非法字符
  const clean = (v: string | null) => (v && /^[a-zA-Z0-9._-]{1,120}$/.test(v) ? v : null);
  const stage = searchParams.get('stage');
  return {
    runId: clean(searchParams.get('run')),
    meetingId: clean(searchParams.get('meeting')),
    theater: stage === 'play',
    episodeId: clean(searchParams.get('ep')),
    script: stage === 'script',
    sceneId: clean(searchParams.get('scene')),
  };
}

const EMPTY_TARGET: StageTarget = {
  runId: null, meetingId: null, theater: false, episodeId: null, script: false, sceneId: null,
};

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
