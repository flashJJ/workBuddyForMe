'use client';

import * as React from 'react';

export interface StageTarget {
  runId: string | null;
  meetingId: string | null;
  theater: boolean;
  episodeId: string | null;
  /** v6.0 M5：?stage=script&scene=id */
  script: boolean;
  sceneId: string | null;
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
