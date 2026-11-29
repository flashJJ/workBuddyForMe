import {
  CURRENT_BACKUP_SCHEMA_VERSION,
  type BackupTrack,
  type BackupProgressEvent,
} from '@wbfm/shared/backup';
import type { ServiceDeps } from '../../services/base/deps';
import { ApiError } from '@wbfm/shared/errors';
import { restoreSettings, restoreKnowledge, restoreConversationsTrack, restoreAttachmentsMeta, restoreSkillsState } from './restore-ops';
import { restoreTasks, type TaskTrackEntry } from '../portability/restore-tasks-track';
import type { SkillsTrackPayload } from '../portability/restore-post-write';
import { finishRestore } from '../portability/chain/restore-finish';
// v2.34：核对与收尾合并到 restore-finish（差异只告警）
import { chainInfoFromManifest } from '../portability/chain/chain-info';
import {
  assertIncrementalPredecessor,
} from '../portability/chain/backup-registry';
import {
  backfillTaskAgentRunIds,
  readAgentHandoffsPayload,
  readAgentRunsPayload,
  restoreAgentHandoffs,
  restoreAgentRuns,
} from '../portability/restore-agent-runs';
import { emptyCounts, type BackupRestoreResult } from '../export-types';
import { restoreEmotionStates, readEmotionTrackPayload } from './tracks/restore-emotion';
import { resolveSelfKey } from '../../self/self-key';
import { restoreEventsTrack, readEventsTrackPayload } from './tracks/restore-events';
import { restoreV19TrackData, v19TrackTotal } from './tracks/restore-meetings';
import { restoreProvenance, provenanceTotal } from './tracks/restore-provenance';
import { restoreRelationshipMilestones } from './tracks/restore-milestones';
import { restoreModInstalls, restoreVrmAvatars } from './tracks/restore-mod-installs';
import { nullifyDanglingCardRefs, restoreCharacterCards } from './tracks/restore-cards';
import { readEventsOptionalPayloads } from './tracks/restore-events-payloads';
import {
  restoreSelfTrack,
  restoredSelfKeys,
  selfTrackImported,
  selfTrackTotal,
} from './tracks/self';
import {
  readAttachmentRefsPayload,
  restoreAttachmentRefs,
} from '../portability/restore-attachment-refs';
import { determineTracks } from './restore-track-select';
import { extractArchiveFull } from './restore-archive';
import { ensureSeedData } from '../../services/base/seed';

export interface BackupRestoreOptions {
  /** 指定恢复轨道；不传则恢复 manifest 中有数据的全部轨道 */
  tracks?: BackupTrack[];
  /** v2.33：加密归档口令（未加密归档忽略） */
  password?: string;
  /** 外部进度回调 */
  onProgress?: (ev: BackupProgressEvent) => void;
}

export type { BackupRestoreResult } from '../export-types';

/** 正式恢复：事务包裹 DB 写入，附件二进制在事务外落盘 */
export async function restoreBackup(
  deps: ServiceDeps,
  archiveBuffer: Buffer,
  options: BackupRestoreOptions = {},
): Promise<BackupRestoreResult> {
  const { manifest, files, binaries } = await extractArchiveFull(archiveBuffer, options.password);

  if (manifest.backupSchemaVersion > CURRENT_BACKUP_SCHEMA_VERSION) {
    throw new ApiError('VALIDATION_ERROR', `备份 schema 版本 ${manifest.backupSchemaVersion} 高于当前支持的 ${CURRENT_BACKUP_SCHEMA_VERSION}，请升级应用后再恢复`);
  }

  // v2.34：增量归档必须接在本地已应用的前置段之后；全量总是允许并重置链
  const chain = chainInfoFromManifest(manifest);
  if (chain.kind === 'incremental') {
    assertIncrementalPredecessor(deps.db, chain);
  }

  // 恢复前先确保目标库有内置助手（conversations 依赖 assistants 的 FK）
  ensureSeedData(deps.db);

  const { tracks, onProgress } = options;
  const tracksToRestore = tracks ?? determineTracks(manifest, files);

  // 技能轨负载在事务外解析一次：状态行进事务，文件夹落盘在事务后
  let skillsPayload: SkillsTrackPayload | null = null;
  if (tracksToRestore.includes('skills') && files.has('skills.json')) {
    try {
      skillsPayload = JSON.parse(files.get('skills.json')!.toString('utf-8')) as SkillsTrackPayload;
    } catch {
      throw new ApiError('VALIDATION_ERROR', 'skills.json 解析失败，归档可能已损坏');
    }
  }

  // v1.8–v5.11：events 轨可选负载（角色卡/舞台会议/来源记忆/里程碑/mod/VRM/自我）；
  // 旧归档缺文件时对应字段为空，不报错
  const optional = readEventsOptionalPayloads(files, tracksToRestore.includes('events'));
  const cardRows = optional.cardRows;
  const v19Payloads = optional.v19Payloads;
  const provenancePayloads = optional.provenancePayloads;
  const milestoneEntries = optional.milestoneEntries;
  const modInstallEntries = optional.modInstallEntries;
  const vrmAvatarEntries = optional.vrmAvatarEntries;
  const selfPayload = optional.selfPayload;

  // VRM 引用恢复后在事务外拼 warning（模型文件不在备份中，引用预期悬空）
  let restoredVrmRefs: string[] = [];
  const warnings: string[] = [];

  // --- 事务内：DB 写入 ---
  const txResult = deps.db.transaction(() => {
    const result: Omit<BackupRestoreResult, 'manifest' | 'warnings' | 'verification' | 'chain'> = { imported: emptyCounts(), skipped: emptyCounts() };

    // v1.8：卡先于助手机行恢复，使 card_id 引用恢复后即对上
    if (cardRows.length > 0) {
      const cardCounts = restoreCharacterCards(deps.db, cardRows);
      result.imported.cards = cardCounts.imported;
      result.skipped.cards = cardCounts.skipped;
    }

    if (tracksToRestore.includes('settings') && files.has('settings.json')) {
      restoreSettings(deps.db, files.get('settings.json')!);
      result.imported.settings = 1;
      onProgress?.({ track: 'settings', processed: 1, total: 1 });
    }

    if (tracksToRestore.includes('knowledge') && files.has('knowledge.json')) {
      const { kb, doc, chunk } = restoreKnowledge(deps.db, files.get('knowledge.json')!);
      result.imported.knowledgeBases = kb.imported; result.skipped.knowledgeBases = kb.skipped;
      result.imported.documents = doc.imported; result.skipped.documents = doc.skipped;
      result.imported.chunks = chunk;
      onProgress?.({ track: 'knowledge', processed: kb.imported + doc.imported, total: manifest.tracks.knowledge.knowledgeBaseCount + manifest.tracks.knowledge.documentCount });
    }

    if (tracksToRestore.includes('conversations') && files.has('conversations.json')) {
      const { convs, msgs, branches, branchEvents } = restoreConversationsTrack(
        deps.db,
        files.get('conversations.json')!,
        files.get('branches.json'),
        files.get('branch-events.json'),
        chain.kind,
      );
      result.imported.conversations = convs.imported; result.skipped.conversations = convs.skipped; result.imported.messages = msgs;
      result.imported.branches = branches.imported; result.skipped.branches = branches.skipped;
      result.imported.branchEvents = branchEvents.imported; result.skipped.branchEvents = branchEvents.skipped;
      onProgress?.({ track: 'conversations', processed: convs.imported, total: manifest.tracks.conversations.entryCount });
    }

    if (tracksToRestore.includes('attachments') && files.has('attachments.json')) {
      const { imported, skipped } = restoreAttachmentsMeta(deps.db, files.get('attachments.json')!);
      result.imported.attachments = imported; result.skipped.attachments = skipped;
      // v2.33：引用清单在消息与附件行之后恢复（旧归档缺文件由事务外回填补齐）
      if (files.has('refs.json')) {
        const refCounts = restoreAttachmentRefs(
          deps.db,
          readAttachmentRefsPayload(files.get('refs.json')!),
        );
        result.imported.attachmentRefs = refCounts.imported;
        result.skipped.attachmentRefs = refCounts.skipped;
      }
      onProgress?.({ track: 'attachments', processed: imported, total: manifest.tracks.attachments.entryCount });
    }

    if (tracksToRestore.includes('skills') && skillsPayload?.states?.length) {
      // 启停偏好按 name upsert（含内置技能）；计数不入 result，imported.skills 以文件夹落盘数为准
      restoreSkillsState(deps.db, skillsPayload.states);
    }

    if (tracksToRestore.includes('tasks') && files.has('tasks.json')) {
      let taskPayload: TaskTrackEntry[];
      try {
        taskPayload = JSON.parse(files.get('tasks.json')!.toString('utf-8')) as TaskTrackEntry[];
      } catch {
        throw new ApiError('VALIDATION_ERROR', 'tasks.json 解析失败，归档可能已损坏');
      }
      // v2.32 顺序：runs → handoffs → task_runs/task_steps 回填（v7 归档缺文件按空数组）
      const agentRuns = readAgentRunsPayload(files.get('agentRuns.json'));
      const agentHandoffs = readAgentHandoffsPayload(files.get('agentHandoffs.json'));
      const runCounts = restoreAgentRuns(deps.db, agentRuns);
      const handoffCounts = restoreAgentHandoffs(deps.db, agentHandoffs);
      result.imported.agentRuns = runCounts.imported;
      result.skipped.agentRuns = runCounts.skipped;
      result.imported.agentHandoffs = handoffCounts.imported;
      result.skipped.agentHandoffs = handoffCounts.skipped;

      const { imported, skipped } = restoreTasks(deps.db, taskPayload);
      result.imported.tasks = imported;
      result.skipped.tasks = skipped;
      backfillTaskAgentRunIds(deps.db, taskPayload);
      onProgress?.({ track: 'tasks', processed: imported + skipped, total: manifest.tracks.tasks?.entryCount ?? taskPayload.length });
    }

    if (tracksToRestore.includes('emotion') && files.has('emotion.json')) {
      const emotionPayload = readEmotionTrackPayload(files.get('emotion.json')!);
      const { imported, skipped } = restoreEmotionStates(deps.db, emotionPayload, resolveSelfKey(deps));
      result.imported.emotion = imported;
      result.skipped.emotion = skipped;
      onProgress?.({ track: 'emotion', processed: imported + skipped, total: manifest.tracks.emotion?.entryCount ?? emotionPayload.length });
    }

    if (tracksToRestore.includes('events') && files.has('events.json')) {
      // 顺序：自定义助手 → 提醒 → 流水 → 触发器（后三类外键依赖助手；全部 INSERT OR IGNORE）
      const eventsPayload = readEventsTrackPayload(files.get('events.json')!);
      const counts = restoreEventsTrack(deps.db, eventsPayload);
      // 用户可见计数：提醒 + 自定义触发器（助手/流水为附属数据，不单列）
      result.imported.events = counts.schedules.imported + counts.triggers.imported;
      result.skipped.events = counts.schedules.skipped + counts.triggers.skipped;
      // v1.8：助手机行恢复后清理悬挂 card_id（卡未随档恢复/旧档残缺 → 回落默认卡）
      nullifyDanglingCardRefs(deps.db);
      // v1.9：舞台场景/会议/转录（助手行已落库，悬空成员在恢复函数内剔除）
      const v19Counts = v19Payloads ? restoreV19TrackData(deps.db, v19Payloads) : null;
      // v2.6：结论/行动项依赖会议已入库；记忆无外键，来源悬空由 UI 降级
      const provenanceCounts = provenancePayloads
        ? restoreProvenance(deps.db, provenancePayloads)
        : null;
      // v2.0 M2：共同里程碑最后恢复（外键依赖助手；在会议之后）
      const milestoneCounts = restoreRelationshipMilestones(
        deps.db,
        milestoneEntries,
        resolveSelfKey(deps),
      );
      // v2.0 M5：mod 安装登记（无外键）与 VRM 形象引用（悬空由调用方提示）
      const modInstallCounts = restoreModInstalls(deps.db, modInstallEntries);
      const vrmCounts = restoreVrmAvatars(deps.db, vrmAvatarEntries);
      restoredVrmRefs = vrmCounts.importedRefs;
      // v5.11：她的自我（无外键依赖；档案按 self_key 幂等，其余保留 id）
      const selfCounts = selfPayload ? restoreSelfTrack(deps.db, selfPayload) : null;
      if (selfCounts) {
        result.imported.self = selfTrackImported(selfCounts);
        result.skipped.self = selfTrackTotal(selfCounts) - selfTrackImported(selfCounts);
      }
      const eventsTotal =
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
        (selfCounts ? selfTrackTotal(selfCounts) : 0);
      onProgress?.({
        track: 'events',
        processed: eventsTotal,
        total:
          (manifest.tracks.events?.assistantCount ?? 0) +
          (manifest.tracks.events?.scheduleCount ?? 0) +
          (manifest.tracks.events?.usageCount ?? 0) +
          (manifest.tracks.events?.triggerCount ?? 0) +
          (manifest.tracks.events?.cardCount ?? 0) +
          (manifest.tracks.events?.stageSceneCount ?? 0) +
          (manifest.tracks.events?.meetingCount ?? 0) +
          (manifest.tracks.events?.meetingMessageCount ?? 0) +
          (manifest.tracks.events?.relationshipMilestoneCount ?? 0) +
          (manifest.tracks.events?.modInstallCount ?? 0) +
          (manifest.tracks.events?.vrmAvatarCount ?? 0) +
          (manifest.tracks.events?.memoryCount ?? 0) +
          (manifest.tracks.events?.meetingConclusionCount ?? 0) +
          (manifest.tracks.events?.meetingActionItemCount ?? 0) +
          (manifest.tracks.events?.selfProfileCount ?? 0) +
          (manifest.tracks.events?.selfMemoryCount ?? 0) +
          (manifest.tracks.events?.selfDesireCount ?? 0) +
          (manifest.tracks.events?.selfReflectionCount ?? 0) +
          (manifest.tracks.events?.selfStrategyCount ?? 0) +
          (manifest.tracks.events?.selfDateCount ?? 0),
      });
    }

    return result;
  }).immediate();

  // v5.11：备份含自我档案时提示需要选中对应形象，否则按当前形象读取不到
  const selfKeys = selfPayload ? restoredSelfKeys(selfPayload) : [];
  if (selfKeys.length > 0) {
    warnings.push(
      `备份含 ${selfKeys.length} 份她的自我（记忆/心愿/日子）；恢复后需在设置中选择对应形象，她的自我才会生效`,
    );
  }

  // v2.33/v2.34：事务外收尾 + 只读核对 + 链登记（差异只告警不阻断）
  const finished = finishRestore({
    db: deps.db,
    manifest,
    files,
    binaries,
    tracksToRestore,
    skillsPayload,
    imported: txResult.imported,
    skipped: txResult.skipped,
    restoredVrmRefs,
    chain,
    ...(onProgress ? { onProgress } : {}),
  });
  warnings.push(...finished.warnings);

  return { manifest, ...txResult, warnings, verification: finished.verification, chain };
}

export { precheckBackup } from './restore-precheck';
