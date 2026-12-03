import type { PerformanceRefCatalog } from '@wbfm/shared/schemas';
import { PROPS, type PropRegistry } from '../../vrm/props/prop-manifest';
import { guestCardIds } from '../../vrm/props/scene/guest-cards';
import { sceneSetIds } from '../../vrm/props/scene/scene-sets';
import { guestModelIds } from './registry';

/**
 * v6.13 M2：生成期统一引用校验的目录（与加载期、运行期共用
 * `validatePerformanceRefs`）。
 *
 * 常驻演员取内置 VRM 形象（`actor:<modelId 末段>`），与 `guestModelIds` 同源；
 * 客串模型额外允许内置 Live2D 形象。
 */
export function performanceRefCatalog(registry: PropRegistry = PROPS): PerformanceRefCatalog {
  const models = guestModelIds();
  return {
    props: Object.fromEntries(
      Object.entries(registry).map(([id, spec]) => [id, { kind: spec.kind }]),
    ),
    sceneSets: sceneSetIds(),
    guests: guestCardIds(),
    models,
    actors: models
      .filter((model) => model.startsWith('vrm:builtin:'))
      .map((model) => `actor:${model.split(':').pop()}`),
  };
}
