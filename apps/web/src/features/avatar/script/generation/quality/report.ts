import {
  createMotionContentService,
  createPropContentService,
} from '@wbfm/core/services';
import type { DatabaseInstance } from '@wbfm/database';
import {
  summarizeGenerationQuality,
  type GenerationQualityReport,
  type PerformanceRefCatalog,
  type Scene,
} from '@wbfm/shared/schemas';
import { performanceRefCatalog } from '../../validation/ref-catalog';
import { recentGenerationOutcomes } from './outcomes';

/**
 * v6.15 M3：服务端装配生成质量报告。
 *
 * 原语目录取运行时内容快照；引用目录在内置注册表上补齐已启用内容包的
 * 道具 / 场景组 / 客串，避免把合法的包内容误报成降级。
 */
export function buildGenerationQualityReport(
  db: DatabaseInstance,
  scenes: readonly Scene[],
  top = 5,
): GenerationQualityReport {
  const content = createMotionContentService({ db }).get();
  const packContent = createPropContentService({ db }).get();
  const base = performanceRefCatalog();
  const refs: PerformanceRefCatalog = {
    ...base,
    props: {
      ...base.props,
      ...Object.fromEntries(packContent.props.map((prop) => [prop.id, { kind: prop.kind }])),
    },
    sceneSets: [...base.sceneSets, ...packContent.sceneSets.map((spec) => spec.id)],
    guests: [...base.guests, ...packContent.guests.map((card) => card.id)],
  };

  return summarizeGenerationQuality({
    outcomes: recentGenerationOutcomes(),
    scenes,
    primitives: {
      poses: content.poses.map((pose) => pose.id),
      behaviors: content.behaviors.map((behavior) => behavior.id),
      motions: content.motions.map((motion) => motion.id),
    },
    refs,
    top,
  });
}
