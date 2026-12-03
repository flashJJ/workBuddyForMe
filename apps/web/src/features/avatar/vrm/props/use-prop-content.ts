'use client';

import { useEffect, useMemo, useState } from 'react';
import { BUILTIN_VRM_MODELS } from '@wbfm/shared/constants';
import {
  validatePerformanceRefs,
  type GuestCard,
  type SceneSetSpec,
} from '@wbfm/shared/schemas';
import { apiGet } from '@/lib/api/client';
import { recordPropContentVersion } from '../../content-version';
import { AVATAR_MODELS } from '../../ui/avatar-models';
import { PROPS, type PropRegistry, type PropSpec } from './prop-manifest';
import { SCENE_SETS, registerSceneSets } from './scene/scene-sets';
import { registerGuestCards } from './scene/guest-cards';

interface PropContentPayload {
  version: string;
  props: PropSpec[];
  /** v6.14 M1：已启用包来源（旧服务不返回时按空处理） */
  packs?: PropContentPack[];
  /** v6.13 M1：内容包场景组与客串角色卡（旧服务不返回时按空处理） */
  sceneSets?: SceneSetSpec[];
  guests?: GuestCard[];
}

/** v6.14 M1：内容包来源（体检面板展示 id@version） */
export interface PropContentPack {
  id: string;
  version: string;
}

/** 客串角色卡可用的形象：内置 VRM + 内置 Live2D（导入模型留给后续版本） */
export const GUEST_MODELS: readonly string[] = [
  ...BUILTIN_VRM_MODELS.map((model) => model.modelId),
  ...Object.keys(AVATAR_MODELS),
];

/**
 * v4.3 M3：内置道具 + 已启用 prop-pack 的运行时注册表。
 * 读取失败只保留内置表，不阻塞角色渲染；安装/停用后下一次挂载生效。
 * v6.13 M1：同一份快照携带场景组与客串角色卡，加载期用统一校验器拒绝非法引用。
 */
export function usePropContent(): {
  props: PropRegistry;
  version: string;
  ready: boolean;
  /** v6.14 M1：已启用包来源（id + version） */
  packs: readonly PropContentPack[];
  sceneSets: readonly SceneSetSpec[];
  guests: readonly GuestCard[];
  problems: readonly string[];
} {
  const [packs, setPacks] = useState<PropRegistry>({});
  const [sources, setSources] = useState<readonly PropContentPack[]>([]);
  const [version, setVersion] = useState('none');
  const [ready, setReady] = useState(false);
  const [sceneSets, setSceneSets] = useState<readonly SceneSetSpec[]>([]);
  const [guests, setGuests] = useState<readonly GuestCard[]>([]);
  const [problems, setProblems] = useState<readonly string[]>([]);

  useEffect(() => {
    let cancelled = false;
    apiGet<PropContentPayload>('/api/prop-content')
      .then((value) => {
        if (cancelled || !isPropContent(value)) return;
        const next: Record<string, PropSpec> = {};
        for (const prop of value.props) next[prop.id] = prop;
        const registry = { ...PROPS, ...next };
        const accepted = acceptPackContent(value, registry);
        registerSceneSets(accepted.sceneSets);
        registerGuestCards(accepted.guests);
        setPacks(next);
        setVersion(value.version);
        setSources(value.packs ?? []);
        setSceneSets(accepted.sceneSets);
        setGuests(accepted.guests);
        setProblems(accepted.problems);
        recordPropContentVersion(value.version);
      })
      .catch(() => {
        // 内容服务不可用时保持内置道具；v6.13 M2：原因可见，不阻塞渲染（面板在 M4 消费）
        console.warn('[prop-content] 内容包加载失败，使用内置道具');
        setProblems(['content:unavailable']);
        recordPropContentVersion('unavailable');
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const props = useMemo(() => ({ ...PROPS, ...packs }), [packs]);
  return { props, version, ready, packs: sources, sceneSets, guests, problems };
}

/** 加载期统一校验：只保留全部引用可解析的场景组与角色卡，其余记问题 */
function acceptPackContent(
  value: PropContentPayload,
  registry: PropRegistry,
): { sceneSets: SceneSetSpec[]; guests: GuestCard[]; problems: string[] } {
  const incomingScenes = value.sceneSets ?? [];
  const incomingGuests = value.guests ?? [];
  const problems: string[] = [];
  const sceneSets: SceneSetSpec[] = [];
  const guests: GuestCard[] = [];
  const sceneIds = Object.keys(SCENE_SETS);
  const guestIds = incomingGuests.map((card) => card.id);

  for (const spec of incomingScenes) {
    const found = validatePerformanceRefs(
      { sceneSets: [spec] },
      { props: registry, sceneSets: sceneIds, guests: guestIds, models: GUEST_MODELS },
    );
    if (found.length === 0) {
      sceneSets.push(spec);
      sceneIds.push(spec.id);
    } else {
      problems.push(...found.map((item) => `${item.id}: ${item.reason}`));
    }
  }
  for (const card of incomingGuests) {
    const found = validatePerformanceRefs(
      { guests: [card] },
      { props: registry, sceneSets: sceneIds, guests: guestIds, models: GUEST_MODELS },
    );
    if (found.length === 0) guests.push(card);
    else problems.push(...found.map((item) => `${item.id}: ${item.reason}`));
  }
  return { sceneSets, guests, problems };
}

function isPropContent(value: unknown): value is PropContentPayload {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.version === 'string' && Array.isArray(record.props);
}
