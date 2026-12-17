import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { getDataDir } from '@wbfm/config';
import { createCapabilityRepository, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type {
  ContentPackInteraction,
  Scene,
  ScenePackPayload,
} from '@wbfm/shared/schemas';
import { readContentPackPayload } from '../../capabilities/effects/content-pack';
import { readScenePackPayload } from '../../capabilities/effects/scene-pack';

/** v4.3 M2：聚合已启用的 scene-pack，生成会话级场景快照 */

export interface ScenePackSource {
  id: string;
  version: string;
  payload: ScenePackPayload;
}

/** v7.71 U6-2：统一内容包声明的场景与交互链 */
export interface ContentPackContentSource {
  id: string;
  version: string;
  scenes: readonly Scene[];
  interactions?: readonly ContentPackInteraction[];
}

export interface SceneContent {
  /** 无包为 'none'；有包为 packs:<sha256(sorted id@version)[:12]> */
  version: string;
  scenes: Scene[];
  /** v7.71 U6-2：已启用 content-pack 声明的交互链 */
  interactions?: ContentPackInteraction[];
}

function appendUnique<T extends { id: string }>(
  target: T[],
  items: readonly T[],
  label: string,
): void {
  const seen = new Set(target.map((item) => item.id));
  for (const item of items) {
    if (seen.has(item.id)) throw ApiError.validation(`${label} id 冲突：${item.id}`);
    seen.add(item.id);
    target.push(item);
  }
}

/** 已启用包按能力行顺序聚合；跨包重复 id fail-closed（含统一内容包场景/交互链） */
export function mergeSceneContent(
  sources: readonly ScenePackSource[],
  contentPacks: readonly ContentPackContentSource[] = [],
): SceneContent {
  if (sources.length === 0 && contentPacks.length === 0) {
    return { version: 'none', scenes: [] };
  }
  const scenes: Scene[] = [];
  const interactions: ContentPackInteraction[] = [];
  for (const source of sources) appendUnique(scenes, source.payload.scenes, '场景');
  for (const source of contentPacks) {
    appendUnique(scenes, source.scenes, '场景');
    appendUnique(interactions, source.interactions ?? [], '交互链');
  }
  const signature = [
    ...sources.map((source) => `${source.id}@${source.version}`),
    ...contentPacks.map((source) => `${source.id}@${source.version}`),
  ]
    .sort()
    .join(',');
  const version = `packs:${createHash('sha256').update(signature).digest('hex').slice(0, 12)}`;
  return {
    version,
    scenes,
    ...(interactions.length > 0 ? { interactions } : {}),
  };
}

export interface SceneContentServiceDeps {
  db: DatabaseInstance;
  /** 测试注入：能力包根目录（默认 <dataDir>/capabilities） */
  rootDir?: string;
}

export function createSceneContentService(deps: SceneContentServiceDeps) {
  const repo = createCapabilityRepository(deps.db);
  const rootDir = deps.rootDir ?? getDataDir('capabilities');

  return {
    /** 每次读取磁盘上的已启用包；安装/停用后下一次请求自然生效 */
    get(): SceneContent {
      const enabled = repo.listEnabled();
      const sources = enabled
        .filter((view) => view.manifest?.kind === 'scene-pack')
        .map((view) => ({
          id: view.id,
          version: view.version,
          payload: readScenePackPayload(join(rootDir, view.id)),
        }));
      const contentPacks: ContentPackContentSource[] = enabled
        .filter((view) => view.manifest?.kind === 'content-pack')
        .map((view) => {
          const payload = readContentPackPayload(join(rootDir, view.id));
          return {
            id: view.id,
            version: view.version,
            scenes: payload.scenes,
            interactions: payload.interactions,
          };
        });
      return mergeSceneContent(sources, contentPacks);
    },
  };
}
