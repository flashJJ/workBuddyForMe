'use client';

import type { MotionAsset } from '@wbfm/shared/schemas';
import type { UnifiedMotionCatalog } from '@/features/avatar/motion/catalog';
import { summarizeIdlePool, type IdlePoolRig } from './idle-pool';

export interface IdlePoolPanelProps {
  motions: readonly MotionAsset[];
  catalogs: Partial<Record<IdlePoolRig, UnifiedMotionCatalog>>;
  onReview(motion: MotionAsset): void;
}

/** U3-2：待机池管理面板（只读汇总 + 打开评审）；自动轮播只加载通过 idlePool 门的动作。 */
export function IdlePoolPanel({ motions, catalogs, onReview }: IdlePoolPanelProps) {
  const summaries = summarizeIdlePool(catalogs, motions);
  return (
    <section
      className="space-y-2 rounded border bg-ui-row p-2 text-xs"
      data-testid="idle-pool-panel"
    >
      <div>
        <div className="font-medium">待机池管理</div>
        <p className="text-muted-foreground">
          只有通过 idlePool 门的动作才会参与自动轮播；显式“设为待机动作”仍按旧行为优先加载。
        </p>
      </div>
      {summaries.map((summary) => (
        <div key={summary.rig} data-testid={`idle-pool-${summary.rig}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{summary.rig}</span>
            <span className="text-muted-foreground">
              {!summary.loaded
                ? '目录未就绪'
                : summary.eligible.length > 0
                  ? `${summary.eligible.length} 个可进入待机池`
                  : '无动作通过待机池门'}
            </span>
          </div>
          {summary.eligible.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {summary.eligible.map(({ motion }) => (
                <button
                  key={`${summary.rig}-${motion.id}`}
                  type="button"
                  className="rounded border px-1.5 py-0.5 hover:bg-muted"
                  data-testid={`idle-pool-item-${summary.rig}-${motion.id}`}
                  onClick={() => onReview(motion)}
                >
                  {motion.name}
                </button>
              ))}
            </div>
          )}
          {summary.loaded && summary.eligible.length === 0 && (
            <p className="mt-1 text-muted-foreground">
              需 usage=idle、reviewStatus=approved、loopQuality 合格、许可明确且该 rig 动态通过；
              可在各行“评审”维护元数据与 access（本地不能自审 approved）。
            </p>
          )}
        </div>
      ))}
    </section>
  );
}
