'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import { frameConflicts } from '@/features/avatar';
import { performanceSession } from './performance-session';
import { SessionReplayView } from './snapshot/replay-view';
import { SessionSnapshotBar } from './snapshot/snapshot-controls';

/**
 * v6.13 M4：「演出会话」观测面板。
 *
 * 回答「现在谁在台上、场景组/缩放/镜头归谁、谁在降级、帧台账哪里冲突」；
 * 数据来自会话单例（可订阅快照）+ 帧台账冲突汇总，不驱动任何写入。
 */
export interface SessionPanelActor {
  slot: string;
  name: string;
  kind: 'resident' | 'guest';
  failed?: boolean;
}

export interface SessionPanelScene {
  slot: string;
  scene: string | null;
}

export interface SessionPanelScale {
  slot: string;
  scale: number;
}

export interface SessionPanelProps {
  actors: readonly SessionPanelActor[];
  scenes: readonly SessionPanelScene[];
  scales: readonly SessionPanelScale[];
  camera: string;
  /** 舞台本地降级条（motion/behavior/pose 等） */
  degraded: readonly { kind: string; id: string }[];
}

const ROW = 'text-[10px] leading-4 text-white/70';
const LABEL = 'text-[10px] font-medium text-white/50';

export function SessionPanel(props: SessionPanelProps) {
  const { t } = useI18n();
  const snapshot = React.useSyncExternalStore(
    performanceSession.subscribe,
    performanceSession.getSnapshot,
    performanceSession.getSnapshot,
  );
  // v6.15 M0：导入快照的只读回放（诊断槽位，与写路径无关）
  const replay = React.useSyncExternalStore(
    performanceSession.subscribe,
    performanceSession.getReplay,
    performanceSession.getReplay,
  );
  const conflicts = frameConflicts();

  const degradedRows = [
    ...new Set([
      ...props.degraded.map((item) => `${item.kind} · ${item.id}`),
      ...snapshot.entries.filter((entry) => entry.kind === 'degraded').map((entry) => entry.reason),
    ]),
  ];
  const conflictRows = [
    ...snapshot.entries
      .filter((entry) => entry.kind === 'conflict')
      .map((entry) => `${entry.channel}:${entry.owner}${entry.other ? ` / ${entry.other}` : ''}`),
    ...conflicts.map((item) => `${item.region}: ${item.owners.join(' / ')} ×${item.count}`),
  ];
  const sceneRows = props.scenes.filter((item) => item.scene);
  const scaleRows = props.scales.filter((item) => item.scale !== 1);

  return (
    <details
      data-testid="stage-session-panel"
      className="mt-1 border-t border-white/10 pt-1"
    >
      <summary className="cursor-pointer text-[10px] text-white/60">
        {t('stage.script.session.title')}
      </summary>
      <div className="mt-1 space-y-1">
        <p className={LABEL}>{t('stage.script.session.actors')}</p>
        <p className={ROW}>
          {props.actors.length === 0
            ? t('stage.script.session.none')
            : props.actors
                .map((actor) =>
                  [
                    `${actor.name}(${actor.slot})`,
                    actor.kind === 'guest' ? t('stage.script.session.guest') : '',
                    actor.failed ? t('stage.script.session.failed') : '',
                  ]
                    .filter(Boolean)
                    .join(' '),
                )
                .join(', ')}
        </p>
        <p className={LABEL}>{t('stage.script.session.scenes')}</p>
        <p className={ROW}>
          {sceneRows.length === 0
            ? t('stage.script.session.none')
            : sceneRows.map((item) => `${item.slot}: ${item.scene}`).join(', ')}
        </p>
        <p className={LABEL}>{t('stage.script.session.scales')}</p>
        <p className={ROW}>
          {scaleRows.length === 0
            ? t('stage.script.session.none')
            : scaleRows.map((item) => `${item.slot} ×${item.scale}`).join(', ')}
        </p>
        <p className={LABEL}>{t('stage.script.session.camera')}</p>
        <p className={ROW}>{props.camera}</p>
        {snapshot.act && (
          <>
            <p className={LABEL}>{t('stage.script.session.act')}</p>
            <p className={ROW} data-testid="stage-session-act">
              {snapshot.act}
            </p>
          </>
        )}
        <p className={LABEL}>{t('stage.script.session.degraded')}</p>
        <p className={ROW} data-testid="stage-session-degraded">
          {degradedRows.length === 0 ? t('stage.script.session.none') : degradedRows.join(', ')}
        </p>
        <p className={LABEL}>{t('stage.script.session.conflicts')}</p>
        <p className={ROW} data-testid="stage-session-conflicts">
          {conflictRows.length === 0 ? t('stage.script.session.none') : conflictRows.join(', ')}
        </p>
        <SessionSnapshotBar />
        <SessionReplayView replay={replay} />
      </div>
    </details>
  );
}
