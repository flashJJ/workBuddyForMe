'use client';

import * as React from 'react';
import {
  assignSceneCast,
  selectShowCast,
  type PetScriptGenerationResult,
  type Scene,
  type ShowCastCandidate,
} from '@wbfm/shared/schemas';
import { apiGet, apiPost } from '@/lib/api/client';

const FALLBACK_SCENE = 'show.dialogue.sample';

/** v6.1 L5：按天轮换演出类型，让「来一场」覆盖四种 ShowType */
const SHOW_ROTATION = ['dialogue', 'skit', 'song', 'dance'] as const;

function showTypeForToday(now: Date): (typeof SHOW_ROTATION)[number] {
  const day = Math.floor(now.getTime() / 86_400_000);
  return SHOW_ROTATION[day % SHOW_ROTATION.length]!;
}

/** M5 三席默认候选；实际出场次数在 M5.1 由剧场日记回填 */
const DEFAULT_CAST: ShowCastCandidate[] = [
  { id: 'actor:xuetuan', recentCount: 0, relationship: 1, moodAffinity: 0.5 },
  { id: 'actor:rankaluli', recentCount: 0, relationship: 1, moodAffinity: 0.5 },
  { id: 'actor:feibi', recentCount: 0, relationship: 1, moodAffinity: 0.5 },
];

function seedOf(id: string): number {
  let value = 0;
  for (let index = 0; index < id.length; index += 1) value += id.charCodeAt(index);
  return value;
}

/** 旧生成剧本没有 cast/actor：补三席并按台词轮流分配，让舞台能派给不同角色 */
function withCast(scene: Scene): Scene {
  if (scene.cast?.length) return scene;
  const cast = selectShowCast(DEFAULT_CAST, { size: 3, seed: seedOf(scene.id) });
  return assignSceneCast(scene, cast);
}

/**
 * v6.0 M5：今晚有戏的剧本来源。
 *
 * 深链 `?stage=script&scene=id` 先按 id 取剧本（生成队列 → 日记 → M4 样例）；
 * 「来一场」走手动生成，失败或无模型时回落到内置样例，保证入口永远能开演。
 */
export function useStageScriptSource(enabled: boolean, sceneId: string | null) {
  const [scene, setScene] = React.useState<Scene | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!enabled) return;
    if (!sceneId) {
      setScene(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void apiGet<{ scene: Scene | null }>(
      `/api/pet/script/scene?id=${encodeURIComponent(sceneId)}`,
    )
      .then((result) => {
        if (!cancelled) setScene(result.scene ? withCast(result.scene) : null);
      })
      .catch(() => {
        if (!cancelled) setScene(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, sceneId]);

  const startTonight = React.useCallback(async () => {
    let id = FALLBACK_SCENE;
    try {
      // v6.1 L5：按 ShowType 生成——LLM 只出主题与台词，动作交给模板
      const result = await apiPost<PetScriptGenerationResult>('/api/pet/script', {
        showType: showTypeForToday(new Date()),
      });
      id = result.scenes[0]?.id ?? id;
    } catch {
      // 无模型/离线：用内置样例开演，入口不报错
    }
    window.location.assign(`/stage?stage=script&scene=${encodeURIComponent(id)}`);
  }, []);

  return { scene, loading, startTonight };
}
