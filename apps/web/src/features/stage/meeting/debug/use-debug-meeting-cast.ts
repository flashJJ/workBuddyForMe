'use client';

import * as React from 'react';
import { isVrmAvatarId, type StageScenePayload } from '@wbfm/shared/schemas';

type CastOverrides = StageScenePayload['cast'];

/** v7.5 M0：仅 dev、仅 meeting、仅左席的测量模型覆盖；不写会议成员或场景。 */
export function useDebugMeetingCast(enabled: boolean, cast: CastOverrides): CastOverrides | undefined {
  const [debugVrm] = React.useState<string | null>(() => {
    if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return null;
    const value = new URLSearchParams(window.location.search).get('debugVrm');
    return value && isVrmAvatarId(value) ? value : null;
  });
  return React.useMemo(() => debugVrm && enabled ? { ...cast, left: debugVrm } : undefined,
    [debugVrm, enabled, cast]);
}
