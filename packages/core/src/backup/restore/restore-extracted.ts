/**
 * v7.70 REL-06：已解包归档的恢复主流程（内存/文件流共用）。
 * 事务包裹 DB 元数据写入；附件写入在事务外完成——内存路径直接写，
 * 文件流路径在完整解压通过安全校验后从 staging rename 到 attachments。
 */
import {
  CURRENT_BACKUP_SCHEMA_VERSION,
  type BackupManifest,
  type BackupTrack,
  type BackupProgressEvent,
} from '@wbfm/shared/backup';
import type { ServiceDeps } from '../../services/base/deps';
import { ApiError } from '@wbfm/shared/errors';
import { restoreSettings, restoreKnowledge, restoreConversationsTrack, restoreAttachmentsMeta, restoreSkillsState } from './restore-ops';
import { repairDanglingBindings } from '../../services/lifecycle';
import { repairDanglingModelReferences } from '../../services/settings/model-reference-cleanup';
import { restoreProjects } from './restore-projects';
import { restoreTasks, type TaskTrackEntry } from '../portability/restore-tasks-track';
import {
  writeAttachmentBinaries,
  writeSkillFolders,
  type SkillsTrackPayload,
} from '../portability/restore-post-write';
import { finishRestore } from '../portability/chain/restore-finish';
// v2.34：核对与收尾合并到 restore-finish（差异只告警）
import { chainInfoFromManifest } from '../portability/chain/chain-info';
import { assertIncrementalPredecessor } from '../portability/chain/backup-registry';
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
import { restoreCharacterCards } from './tracks/restore-cards';
import { readEventsOptionalPayloads } from './tracks/restore-events-payloads';
import { restoredSelfKeys } from './tracks/self';
import {
  readAttachmentRefsPayload,
  restoreAttachmentRefs,
} from '../portability/restore-attachment-refs';
import { determineTracks } from './restore-track-select';
import { restoreEventsPhase } from './restore-events-phase';
import { ensureSeedData } from '../../services/base/seed';
import { commitStagedAttachments, type StagedAttachment } from './stream/staging';

export interface BackupRestoreOptions {
  /** 指定恢复轨道；不传则恢复 manifest 中有数据的全部轨道 */
  tracks?: BackupTrack[];
  /** v2.33：加密归档口令（未加密归档忽略） */
  password?: string;
  /** 外部进度回调 */
  onProgress?: (ev: BackupProgressEvent) => void;
}

export type RestoreAttachmentSource =
  | { mode: 'memory'; binaries: Array<{ name: string; data: Buffer }> }
  | { mode: 'staged'; entries: StagedAttachment[] };

export interface RestoreExtractedInput {
  manifest: BackupManifest;
  files: Map<string, Buffer>;
  attachmentSource: RestoreAttachmentSource;
}

/** 正式恢复主流程：事务包裹 DB 写入，附件/技能文件在事务外落盘 */
export async function restoreExtractedArchive(
  deps: ServiceDeps,
  input: RestoreExtractedInput,
  options: BackupRestoreOptions = {},
): Promise<BackupRestoreResult> {
  const { manifest, files, attachmentSource } = input;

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
  const { cardRows, selfPayload } = optional;

  // VRM 引用恢复后在事务外拼 warning（模型文件不在备份中，引用预期悬空）
  let restoredVrmRefs: string[] = [];
  const warnings: string[] = [];

  // v7.70 REL-05：文件先于 DB 事务落盘。失败时事务尚未开始，目标库不会留下
  // “附件行存在但文件缺失”的坏记录；若后续事务失败，仅留下可被孤儿扫描发现的文件。
  // v7.70 REL-06：文件流路径把已完整解压的 staging rename 到 attachments（同盘原子移动）。
  if (tracksToRestore.includes('attachments')) {
    if (attachmentSource.mode === 'memory') {
      if (attachmentSource.binaries.length > 0) writeAttachmentBinaries(attachmentSource.binaries);
    } else {
      commitStagedAttachments(attachmentSource.entries);
    }
  }
  let prewrittenSkills: { imported: number; skipped: number } | null = null;
  if (tracksToRestore.includes('skills') && skillsPayload?.skills?.length) {
    prewrittenSkills = writeSkillFolders(
      skillsPayload,
      manifest.tracks.skills?.entryCount ?? skillsPayload.skills.length,
      onProgress,
    );
  }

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
      // v7.40：项目先于会话恢复（conversations.project_id 外键依赖 projects）；旧档缺文件按空
      if (files.has('projects.json')) restoreProjects(deps.db, files.get('projects.json')!);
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

    if (tracksToRestore.includes('events')) {
      restoredVrmRefs = restoreEventsPhase({
        deps,
        files,
        manifest,
        chain,
        payloads: optional,
        result,
        ...(onProgress ? { onProgress } : {}),
      }).restoredVrmRefs;
    }

    // v7.55：恢复事务末尾统一归一（settings 全局默认/作用域、项目/助手/工作流/检查点/会议 grant 悬空引用）
    repairDanglingBindings(deps.db);
    // v7.70 ARC-01：备份恢复归一——清理目标机不存在的模型引用（模型不入档；设置默认/备用链/阶段计划/工作流图）
    repairDanglingModelReferences(deps.db);
    return result;
  }).immediate();

  if (prewrittenSkills) {
    txResult.imported.skills += prewrittenSkills.imported;
    txResult.skipped.skills += prewrittenSkills.skipped;
  }

  // v5.11：备份含自我档案时提示需要选中对应形象，否则按当前形象读取不到
  const selfKeys = selfPayload ? restoredSelfKeys(selfPayload) : [];
  if (selfKeys.length > 0) {
    warnings.push(
      `备份含 ${selfKeys.length} 份她的自我（记忆/心愿/日子）；恢复后需在设置中选择对应形象，她的自我才会生效`,
    );
  }

  // v2.33/v2.34：事务外收尾 + 只读核对 + 链登记（差异只告警不阻断）
  const attachmentEntries =
    attachmentSource.mode === 'memory' ? attachmentSource.binaries : attachmentSource.entries;
  const finished = finishRestore({
    db: deps.db,
    manifest,
    files,
    binaries: attachmentEntries,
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
