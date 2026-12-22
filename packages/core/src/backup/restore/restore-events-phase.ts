import type { BackupChainInfo, BackupManifest, BackupProgressEvent } from '@wbfm/shared/backup';
import type { ServiceDeps } from '../../services/base/deps';
import type { BackupRestoreResult } from '../export-types';
import { eventsTotal } from '../portability/export/incremental-filter';
import { resolveSelfKey } from '../../self/self-key';
import type { EventsOptionalPayloads } from './tracks/restore-events-payloads';
import { readEventsTrackPayload, restoreEventsTrack } from './tracks/restore-events';
import { nullifyDanglingCardRefs } from './tracks/restore-cards';
import { restoreV19TrackData, v19TrackTotal } from './tracks/restore-meetings';
import { restoreProvenance, provenanceTotal } from './tracks/restore-provenance';
import { restoreRelationshipMilestones } from './tracks/restore-milestones';
import { restoreModInstalls, restoreVrmAvatars } from './tracks/restore-mod-installs';
import { restoreMotionAssets } from './tracks/restore-motion-assets';
import { restoreSelfTrack, selfTrackImported, selfTrackTotal } from './tracks/self';

/**
 * v1.8–v5.11：events 轨恢复阶段（从 restore.ts 拆出守行数门禁）。
 * 处理旧档可选负载（角色卡/舞台会议/来源记忆/里程碑/mod/VRM/自我）的恢复、计数汇总与进度。
 */

export type RestoreCountsResult = Omit<
  BackupRestoreResult,
  'manifest' | 'warnings' | 'verification' | 'chain'
>;

export interface RestoreEventsPhaseParams {
  deps: ServiceDeps;
  files: Map<string, Buffer>;
  manifest: BackupManifest;
  chain: BackupChainInfo;
  payloads: EventsOptionalPayloads;
  result: RestoreCountsResult;
  onProgress?: (ev: BackupProgressEvent) => void;
}

export function restoreEventsPhase(params: RestoreEventsPhaseParams): { restoredVrmRefs: string[] } {
  const { deps, files, manifest, chain, payloads, result, onProgress } = params;
  // 顺序：自定义助手 → 提醒 → 流水 → 触发器（后三类外键依赖助手；全部 INSERT OR IGNORE）
  // v11：仅有会议记忆加法文件的精简归档也可恢复，events.json 缺省为空负载。
  const eventsPayload = files.has('events.json')
    ? readEventsTrackPayload(files.get('events.json')!)
    : {};
  const counts = restoreEventsTrack(deps.db, eventsPayload);
  // 用户可见计数：提醒 + 自定义触发器（助手/流水为附属数据，不单列）
  result.imported.events = counts.schedules.imported + counts.triggers.imported;
  result.skipped.events = counts.schedules.skipped + counts.triggers.skipped;
  // v1.8：助手机行恢复后清理悬挂 card_id（卡未随档恢复/旧档残缺 → 回落默认卡）
  nullifyDanglingCardRefs(deps.db);
  // v1.9：舞台场景/会议/转录（助手行已落库，悬空成员在恢复函数内剔除）
  const v19Counts = payloads.v19Payloads ? restoreV19TrackData(deps.db, payloads.v19Payloads) : null;
  // v2.6：结论/行动项依赖会议已入库；记忆无外键，来源悬空由 UI 降级
  const reconcileMeetingMemory = chain.kind === 'incremental'
    && manifest.tracks.events?.meetingMemorySnapshot === true;
  const provenanceCounts = payloads.provenancePayloads
    ? restoreProvenance(
        deps.db,
        payloads.provenancePayloads,
        {
          reconcileMeetingMemory,
          chainId: chain.chainId,
          fullMeetingMemorySnapshot: chain.kind === 'full'
            && manifest.tracks.events?.meetingMemorySnapshot === true,
          trackExistingGrants: chain.kind === 'full',
        },
      )
    : null;
  // v2.0 M2：共同里程碑最后恢复（外键依赖助手；在会议之后）
  const milestoneCounts = restoreRelationshipMilestones(
    deps.db,
    payloads.milestoneEntries,
    resolveSelfKey(deps),
  );
  // v2.0 M5：mod 安装登记（无外键）与 VRM 形象引用（悬空由调用方提示）
  const modInstallCounts = restoreModInstalls(deps.db, payloads.modInstallEntries);
  const vrmCounts = restoreVrmAvatars(deps.db, payloads.vrmAvatarEntries);
  const restoredVrmRefs = vrmCounts.importedRefs;
  const motionCounts = restoreMotionAssets(deps.db, payloads.motionAssetEntries);
  // v5.11：她的自我（无外键依赖；档案按 self_key 幂等，其余保留 id）
  const selfCounts = payloads.selfPayload ? restoreSelfTrack(deps.db, payloads.selfPayload) : null;
  if (selfCounts) {
    result.imported.self = selfTrackImported(selfCounts);
    result.skipped.self = selfTrackTotal(selfCounts) - selfTrackImported(selfCounts);
  }
  const processedEventsTotal =
    counts.assistants.imported + counts.assistants.skipped +
    counts.schedules.imported + counts.schedules.skipped +
    counts.usage.imported + counts.usage.skipped +
    counts.triggers.imported + counts.triggers.skipped +
    result.imported.cards + result.skipped.cards +
    (v19Counts ? v19TrackTotal(v19Counts) : 0) +
    (provenanceCounts ? provenanceTotal(provenanceCounts) : 0) +
    milestoneCounts.imported + milestoneCounts.skipped +
    modInstallCounts.imported + modInstallCounts.skipped +
    vrmCounts.imported + vrmCounts.skipped +
    motionCounts.imported + motionCounts.skipped +
    (selfCounts ? selfTrackTotal(selfCounts) : 0);
  onProgress?.({
    track: 'events',
    processed: processedEventsTotal,
    total: manifest.tracks.events ? eventsTotal(manifest.tracks.events) : 0,
  });
  return { restoredVrmRefs };
}
