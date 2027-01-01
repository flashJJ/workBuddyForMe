/**
 * 备份恢复预检查（从 restore.ts 抽离）：读归档清单、判兼容性、汇总各轨条数与
 * 非致命提醒。不写库。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CURRENT_BACKUP_SCHEMA_VERSION,
  backupPrecheckSchema,
  type BackupManifest,
  type BackupPrecheck,
} from '@wbfm/shared/backup';
import { extractArchiveFull } from './restore-archive';
import { openArchiveToFile } from '../portability/archive-cipher';
import { extractArchiveFile } from './stream/extract-archive-file';
import { hasRedactedPlaceholder } from './restore-track-select';
import { buildPrecheckVerification } from '../portability/restore-verification';
import { chainInfoFromManifest } from '../portability/chain/chain-info';

function readJsonArray(
  files: ReadonlyMap<string, Buffer>,
  name: string,
): unknown[] | null {
  const buffer = files.get(name);
  if (!buffer) return null;
  try {
    const parsed: unknown = JSON.parse(buffer.toString('utf-8'));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * v5.15：情绪/里程碑归档条目的形象归属。
 * - 新档（schema 10）条目带 selfKey；
 * - 旧档条目只有 assistantId，恢复时会归入当前形象。
 */
function collectOwnership(files: ReadonlyMap<string, Buffer>): {
  selfKeys: string[];
  legacy: boolean;
} {
  const selfKeys = new Set<string>();
  let legacy = false;
  for (const name of ['emotion.json', 'relationshipMilestones.json']) {
    for (const raw of readJsonArray(files, name) ?? []) {
      if (!raw || typeof raw !== 'object') continue;
      const selfKey = (raw as Record<string, unknown>).selfKey;
      if (typeof selfKey === 'string' && selfKey.trim()) selfKeys.add(selfKey);
      else legacy = true;
    }
  }
  return { selfKeys: [...selfKeys], legacy };
}

/**
 * 预检查：先于正式恢复调用，告知兼容性与将导入多少条目。
 * 版本不兼容时 compatible=false；settings 有 [REDACTED] 值或备份含 VRM 引用时给 warnings。
 */
export async function precheckBackup(
  archiveBuffer: Buffer,
  options: { password?: string } = {},
): Promise<BackupPrecheck> {
  const extracted = await extractArchiveFull(archiveBuffer, options.password);
  return precheckExtractedArchive({
    manifest: extracted.manifest,
    files: extracted.files,
    attachments: extracted.binaries,
  });
}

/** v7.70 REL-06：从上传临时文件流式预检；附件正文只计数校验，不落盘、不驻留内存 */
export async function precheckBackupFromFile(
  archivePath: string,
  options: { password?: string } = {},
): Promise<BackupPrecheck> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-precheck-'));
  try {
    const opened = await openArchiveToFile(
      archivePath,
      options.password,
      path.join(tempDir, 'plain'),
    );
    return await precheckExtractedArchive(await extractArchiveFile(opened.plainPath));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/** v7.70 REL-06：供文件流恢复在一次解压后复用同一份已提取数据计算预检 */
export async function precheckExtractedArchive(extracted: {
  manifest: BackupManifest;
  files: Map<string, Buffer>;
  attachments: Array<{ name: string }>;
}): Promise<BackupPrecheck> {
  const { manifest, files, attachments } = extracted;
  const warnings: string[] = [];

  if (manifest.backupSchemaVersion > CURRENT_BACKUP_SCHEMA_VERSION) {
    warnings.push(`备份 schema 版本 ${manifest.backupSchemaVersion} 高于当前支持的 ${CURRENT_BACKUP_SCHEMA_VERSION}，请升级应用后再恢复`);
  }

  if (files.has('settings.json')) {
    try {
      const parsed = JSON.parse(files.get('settings.json')!.toString('utf-8'));
      if (hasRedactedPlaceholder(parsed)) warnings.push('检测到敏感字段已被脱敏（[REDACTED]），恢复后需手动重新填写凭证');
    } catch { /* settings 可能为空 */ }
  }

  // v2.0 M5：VRM 备份只带元数据引用，模型文件从不入档——预检阶段即明示
  const vrmRefCount = manifest.tracks.events?.vrmAvatarCount ?? 0;
  if (vrmRefCount > 0) {
    warnings.push(
      `备份含 ${vrmRefCount} 个 VRM 形象引用；出于版权与体积红线，.vrm 模型文件不随备份携带，恢复后需重新导入对应模型文件`,
    );
  }

  const motionAssetCount = manifest.tracks.events?.motionAssetCount ?? 0;
  if (motionAssetCount > 0) {
    warnings.push(
      `备份含 ${motionAssetCount} 个 VRMA 待机动作元数据引用；动作二进制不随备份携带，恢复后需重新导入对应 .vrma 文件`,
    );
  }

  // v5.11：自我数据按形象归属，恢复后需要选中对应形象才会生效
  const selfProfileCount = manifest.tracks.events?.selfProfileCount ?? 0;
  if (selfProfileCount > 0) {
    warnings.push(
      `备份含 ${selfProfileCount} 份她的自我（记忆/心愿/日子）；恢复后需在设置中选择对应形象，她的自我才会生效`,
    );
  }

  // v5.15：情绪/关系也按形象归属；旧档条目恢复时归入当前形象
  const ownership = collectOwnership(files);
  if (ownership.legacy && manifest.backupSchemaVersion <= 9) {
    warnings.push('旧档的情绪/关系按助手保存，恢复时会归入当前形象');
  }
  if (ownership.selfKeys.length > 0) {
    warnings.push(
      `备份含 ${ownership.selfKeys.length} 个形象的情绪/关系记录；恢复后需切换到对应形象查看`,
    );
  }

  const m: BackupManifest = manifest;
  return backupPrecheckSchema.parse({
    compatible: m.backupSchemaVersion <= CURRENT_BACKUP_SCHEMA_VERSION,
    sourceVersion: m.appVersion,
    tracks: {
      conversations: m.tracks.conversations.entryCount,
      knowledgeBases: m.tracks.knowledge.knowledgeBaseCount,
      documents: m.tracks.knowledge.documentCount,
      attachments: m.tracks.attachments.entryCount,
      skills: m.tracks.skills?.entryCount ?? 0,
      tasks: m.tracks.tasks?.entryCount ?? 0,
      emotion: m.tracks.emotion?.entryCount ?? 0,
      schedules: m.tracks.events?.scheduleCount ?? 0,
      eventUsage: m.tracks.events?.usageCount ?? 0,
      cards: m.tracks.events?.cardCount ?? 0,
      stageScenes: m.tracks.events?.stageSceneCount ?? 0,
      meetings: m.tracks.events?.meetingCount ?? 0,
      meetingMessages: m.tracks.events?.meetingMessageCount ?? 0,
      relationshipMilestones: m.tracks.events?.relationshipMilestoneCount ?? 0,
      modInstalls: m.tracks.events?.modInstallCount ?? 0,
      vrmAvatars: m.tracks.events?.vrmAvatarCount ?? 0,
      memories: m.tracks.events?.memoryCount ?? 0,
      meetingConclusions: m.tracks.events?.meetingConclusionCount ?? 0,
      meetingActionItems: m.tracks.events?.meetingActionItemCount ?? 0,
      meetingMemorySettings: m.tracks.events?.meetingMemorySettingCount ?? 0,
      meetingMemoryBatches: m.tracks.events?.meetingMemoryBatchCount ?? 0,
      meetingMemoryCandidates: m.tracks.events?.meetingMemoryCandidateCount ?? 0,
      meetingMemorySources: m.tracks.events?.meetingMemorySourceCount ?? 0,
      meetingMemoryGrants: m.tracks.events?.meetingMemoryGrantCount ?? 0,
      meetingKnowledgeGrants: m.tracks.events?.meetingKnowledgeGrantCount ?? 0,
      storyEvents: m.tracks.events?.storyEventCount ?? 0,
      storyThreads: m.tracks.events?.storyThreadCount ?? 0,
      storyMigrations: m.tracks.events?.storyMigrationCount ?? 0,
      storyReviews: m.tracks.events?.storyReviewCount ?? 0,
      storyReviewSources: m.tracks.events?.storyReviewSourceCount ?? 0,
      projects: m.tracks.conversations.projectCount ?? 0,
      branches: m.tracks.conversations.branchCount ?? 0,
      branchEvents: m.tracks.conversations.branchEventCount ?? 0,
      agentRuns: m.tracks.tasks?.agentRunCount ?? 0,
      agentHandoffs: m.tracks.tasks?.agentHandoffCount ?? 0,
      selfProfiles: m.tracks.events?.selfProfileCount ?? 0,
      selfMemories: m.tracks.events?.selfMemoryCount ?? 0,
      selfDesires: m.tracks.events?.selfDesireCount ?? 0,
      selfReflections: m.tracks.events?.selfReflectionCount ?? 0,
      selfStrategies: m.tracks.events?.selfStrategyCount ?? 0,
      selfDates: m.tracks.events?.selfDateCount ?? 0,
    },
    warnings,
    // v2.33：预检为只读——写入/跳过为 0，但可提前提示归档内缺失的附件
    verification: buildPrecheckVerification(m, files, attachments),
    // v2.34：链信息供前端多选排序与连续性校验
    chain: chainInfoFromManifest(m),
  });
}
