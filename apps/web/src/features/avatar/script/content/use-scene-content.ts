'use client';

import { useEffect, useState } from 'react';
import type { SceneContent } from '@wbfm/core/services';
import type { ContentPackInteraction, Scene } from '@wbfm/shared/schemas';
import { apiGet } from '@/lib/api/client';
import { recordSceneContentVersion } from '../../content-version';

const EMPTY: SceneContent = { version: 'none', scenes: [] };
const EMPTY_INTERACTIONS: readonly ContentPackInteraction[] = [];

/** v4.3 M2：每次挂载读取一次场景包快照；安装/停用后下一次挂载生效 */
/** v6.14 M1：加载失败/格式非法写 problems，供体检面板展示 */
/** v7.71 U6-2：统一内容包声明的交互链随同一快照下发 */
export function useSceneContent(enabled: boolean): {
  scenes: readonly Scene[];
  interactions: readonly ContentPackInteraction[];
  version: string;
  ready: boolean;
  problems: readonly string[];
} {
  const [content, setContent] = useState<SceneContent | null>(null);
  const [problems, setProblems] = useState<readonly string[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    apiGet<SceneContent>('/api/scene-content')
      .then((value) => {
        if (cancelled) return;
        if (isSceneContent(value)) {
          setContent(value);
          setProblems([]);
          recordSceneContentVersion(value.version);
          return;
        }
        setContent(EMPTY);
        setProblems(['content:invalid']);
        recordSceneContentVersion('invalid');
      })
      .catch(() => {
        // v6.13 M2：场景包加载失败只回退内置，原因可见（v6.14 面板消费）
        console.warn('[scene-content] 场景包加载失败，仅使用内置场景');
        if (cancelled) return;
        setContent(EMPTY);
        setProblems(['content:unavailable']);
        recordSceneContentVersion('unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const current = content ?? EMPTY;
  return {
    scenes: current.scenes,
    interactions: current.interactions ?? EMPTY_INTERACTIONS,
    version: current.version,
    ready: content !== null,
    problems,
  };
}

function isSceneContent(value: unknown): value is SceneContent {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.version === 'string' && Array.isArray(record.scenes);
}
