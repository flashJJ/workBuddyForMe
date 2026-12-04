/**
 * v6.15 M3：生成质量报告（纯函数）。
 *
 * 三个问题：最近生成为什么失败、哪些原语从没上过台、演出时最常降级什么。
 * 只读聚合，不联网、不读库；输入由调用方提供，失败只体现在计数，不抛错。
 */

import type { Cue } from '../../cues';
import type { Scene } from '../../scene';
import { validatePerformanceRefs, type PerformanceRefCatalog } from '../registry/validate';
import { STAGING_SCORE_LIMITS, scoreShowStaging } from './staging';

export const GENERATION_FAILURE_CATEGORIES = [
  'actor',
  'prop',
  'scene',
  'guest',
  'timing',
  'rhythm',
  'primitive',
  'provider',
  'other',
] as const;
export type GenerationFailureCategory = (typeof GENERATION_FAILURE_CATEGORIES)[number];

/** 最近一次生成结果（服务端环形缓冲区的只读投影） */
export interface GenerationOutcomeView {
  at: number;
  reason: string;
  issues: readonly string[];
}

export interface GenerationFailureBucket {
  category: GenerationFailureCategory;
  count: number;
  /** 最多 2 条原文，便于定位 */
  samples: string[];
}

export interface PrimitiveCoverage {
  total: number;
  used: number;
  unused: string[];
}

export interface DegradeTopEntry {
  reason: string;
  count: number;
  /** 首个命中的场景 id */
  sample: string;
}

export interface GenerationQualityReport {
  window: { outcomes: number; failed: number; succeeded: number };
  failures: GenerationFailureBucket[];
  coverage: { poses: PrimitiveCoverage; behaviors: PrimitiveCoverage; motions: PrimitiveCoverage };
  degradedTop: DegradeTopEntry[];
  /** v6.16 M2：队列编排评分（导演轨道/多幕/客串利用率） */
  staging: {
    scenes: number;
    avgScore: number;
    /** 低于单幕降级阈值的场景数 */
    lowScore: number;
    cameraSwitches: number;
    actScenes: number;
  };
}

export interface GenerationPrimitiveCatalog {
  poses: readonly string[];
  behaviors: readonly string[];
  motions: readonly string[];
}

export interface GenerationQualityInput {
  outcomes: readonly GenerationOutcomeView[];
  scenes: readonly Scene[];
  primitives: GenerationPrimitiveCatalog;
  /** 与加载期同一份引用目录（道具/场景组/客串/形象） */
  refs: PerformanceRefCatalog;
  /** 降级 Top N（默认 5） */
  top?: number;
}

/** 类别规则按优先级排列：先认客串/场景/道具，再认时间窗与节奏 */
const CATEGORY_RULES: ReadonlyArray<{
  category: GenerationFailureCategory;
  pattern: RegExp;
}> = [
  { category: 'guest', pattern: /客串|guest/i },
  { category: 'scene', pattern: /场景组|scene/i },
  { category: 'prop', pattern: /道具|prop/i },
  { category: 'actor', pattern: /actor|演员/i },
  {
    category: 'timing',
    pattern: /beat at|时长|最后一条 beat|beats 至少|beats 不能超过|入场|退场|entranceAt|exitAt/i,
  },
  { category: 'rhythm', pattern: /重复|cooldown|priority|triggers|节奏|频率|间隔/i },
  { category: 'primitive', pattern: /motion|behavior|pose|手势|表情|cue|原语/i },
  { category: 'provider', pattern: /provider|模型|token|请求|network|api|超时/i },
];

function classify(issue: string): GenerationFailureCategory {
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(issue)) return rule.category;
  }
  return 'other';
}

function visitCue(cue: Cue, visit: (cue: Cue) => void): void {
  if (cue.kind === 'branch') {
    for (const item of cue.then) visitCue(item, visit);
    for (const item of cue.else ?? []) visitCue(item, visit);
    return;
  }
  visit(cue);
}

function coverageOf(
  all: readonly string[],
  used: ReadonlySet<string>,
): PrimitiveCoverage {
  const unused = all.filter((id) => !used.has(id)).sort();
  return { total: all.length, used: all.length - unused.length, unused };
}

export function summarizeGenerationQuality(
  input: GenerationQualityInput,
): GenerationQualityReport {
  const poses = new Set<string>();
  const behaviors = new Set<string>();
  const motions = new Set<string>();

  for (const scene of input.scenes) {
    for (const beat of scene.beats) {
      visitCue(beat.cue, (cue) => {
        if (cue.kind === 'pose') poses.add(cue.preset);
        else if (cue.kind === 'behavior') behaviors.add(cue.behavior);
        else if (cue.kind === 'motion' && !cue.motion.startsWith('motion:')) {
          motions.add(cue.motion);
        } else if (cue.kind === 'sequence') {
          for (const step of cue.steps) {
            if (step.pose) poses.add(step.pose);
            if (step.behavior) behaviors.add(step.behavior);
            if (step.motion && !step.motion.startsWith('motion:')) motions.add(step.motion);
          }
        }
      });
    }
  }

  const failed = input.outcomes.filter(
    (outcome) => outcome.reason === 'invalid' || outcome.reason === 'provider',
  );
  const buckets = new Map<GenerationFailureCategory, { count: number; samples: string[] }>();
  for (const outcome of failed) {
    const issues = outcome.issues.length > 0 ? outcome.issues : [`reason:${outcome.reason}`];
    for (const issue of issues) {
      const category = classify(issue);
      const bucket = buckets.get(category) ?? { count: 0, samples: [] };
      bucket.count += 1;
      if (bucket.samples.length < 2 && !bucket.samples.includes(issue)) bucket.samples.push(issue);
      buckets.set(category, bucket);
    }
  }
  const failures = [...buckets.entries()]
    .map(([category, bucket]) => ({ category, ...bucket }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));

  const degraded = new Map<string, { count: number; sample: string }>();
  for (const problem of validatePerformanceRefs({ scenes: input.scenes }, input.refs)) {
    const entry = degraded.get(problem.reason) ?? { count: 0, sample: problem.id };
    entry.count += 1;
    degraded.set(problem.reason, entry);
  }
  const degradedTop = [...degraded.entries()]
    .map(([reason, entry]) => ({ reason, ...entry }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
    .slice(0, Math.max(0, input.top ?? 5));

  const scores = input.scenes.map((scene) => scoreShowStaging(scene));
  const avgScore =
    scores.length === 0
      ? 0
      : Math.round((scores.reduce((sum, item) => sum + item.score, 0) / scores.length) * 10) / 10;

  return {
    window: {
      outcomes: input.outcomes.length,
      failed: failed.length,
      succeeded: input.outcomes.length - failed.length,
    },
    failures,
    coverage: {
      poses: coverageOf(input.primitives.poses, poses),
      behaviors: coverageOf(input.primitives.behaviors, behaviors),
      motions: coverageOf(input.primitives.motions, motions),
    },
    degradedTop,
    staging: {
      scenes: scores.length,
      avgScore,
      lowScore: scores.filter((item) => item.score < STAGING_SCORE_LIMITS.singleActBelow).length,
      cameraSwitches: scores.reduce((sum, item) => sum + item.cameraSwitches, 0),
      actScenes: input.scenes.filter((scene) => (scene.acts?.length ?? 0) > 0).length,
    },
  };
}
