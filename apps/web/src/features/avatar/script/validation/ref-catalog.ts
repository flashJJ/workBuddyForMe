import { BUILTIN_VRM_MODELS } from '@wbfm/shared/constants';
import type { PerformanceRefCatalog } from '@wbfm/shared/schemas';
import { AVATAR_MODELS } from '../../ui/avatar-models';
import { PROPS, type PropRegistry } from '../../vrm/props/prop-manifest';
import { guestCardIds } from '../../vrm/props/scene/guest-cards';
import { sceneSetIds } from '../../vrm/props/scene/scene-sets';

/**
 * v6.13 M2：生成期统一引用校验的目录（与加载期、运行期共用
 * `validatePerformanceRefs`）。
 *
 * 常驻演员取内置 VRM 形象（`actor:<modelId 末段>`），避免生成器再手写一份白名单；
 * 客串模型额外允许内置 Live2D 形象。
 */
export function performanceRefCatalog(registry: PropRegistry = PROPS): PerformanceRefCatalog {
  return {
    props: Object.fromEntries(
      Object.entries(registry).map(([id, spec]) => [id, { kind: spec.kind }]),
    ),
    sceneSets: sceneSetIds(),
    guests: guestCardIds(),
    models: [...BUILTIN_VRM_MODELS.map((model) => model.modelId), ...Object.keys(AVATAR_MODELS)],
    actors: BUILTIN_VRM_MODELS.map((model) => `actor:${model.modelId.split(':').pop()}`),
  };
}
