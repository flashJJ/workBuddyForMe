import type { SkillVersionsResponse, SkillVersionDeleteResult } from '@wbfm/shared/schemas';
import type { SkillManifest } from '@wbfm/shared/types';

/** 快照体积超限时的健康问题码（不阻断技能加载，仅跳过快照） */
export const SKILL_VERSION_SNAPSHOT_TOO_LARGE = 'SKILL_VERSION_SNAPSHOT_TOO_LARGE';

export interface SkillVersionCaptureInput {
  stateId: string;
  name: string;
  directoryPath: string;
  manifest: SkillManifest;
}

export interface SkillVersionCaptureResult {
  snapshot: boolean;
  issue: string | null;
}

export interface SkillVersionServiceOptions {
  /** 技能目录（默认数据根 skills/）；快照默认放在其同级 skill-versions/ */
  skillsDir: string;
  /** 测试注入：快照根目录 */
  versionsDir?: string;
  /** 自动保留版本数（默认 5，永不删除 active） */
  keep?: number;
  /** 单技能目录快照上限（默认 50 MB） */
  maxSnapshotBytes?: number;
}

export interface SkillVersionService {
  /** 扫描确认后记录快照；同版本内容变化覆盖，checksum 相同只更新 active */
  capture(input: SkillVersionCaptureInput): SkillVersionCaptureResult;
  /** 版本列表（按创建时间倒序，标记 active） */
  list(name: string): SkillVersionsResponse;
  /** 原子回退到指定版本快照；成功后 active_version 指向该版本 */
  rollback(name: string, version: string): SkillVersionsResponse;
  /** v2.15：删除非启用版本的全部状态行与无引用快照目录 */
  delete(name: string, version: string): SkillVersionDeleteResult;
}
