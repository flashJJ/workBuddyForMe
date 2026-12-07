'use client';

import * as React from 'react';

const QUERY = '(max-width: 640px)';

/** 舞台窄屏布局开关；只影响 DOM 排版，不改变模型姿态基准。 */
export function useNarrowStage(): boolean {
  const [narrow, setNarrow] = React.useState(false);
  React.useEffect(() => {
    const media = window.matchMedia(QUERY);
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
}
