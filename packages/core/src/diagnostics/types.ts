/** 诊断包生成类型契约（批次 21 从 collector.ts 外提，守 260 行预警） */
import type {
  CapabilityHealthReport,
  CapabilityView,
  DiagnosticManifest,
} from '@wbfm/shared/schemas';
import type { AppSettings } from '@wbfm/shared/types';
import type { DatabaseInstance, SessionEventView } from '@wbfm/database';

export interface DiagnosticFile {
  path: string;
  content: string;
}

export interface DiagnosticBundle {
  generatedAt: string;
  manifest: DiagnosticManifest;
  files: DiagnosticFile[];
}

export interface DiagnosticsSources {
  db: DatabaseInstance;
  settings: AppSettings;
  audit?: {
    verify(options?: { record?: boolean; maxEvents?: number }): {
      ok: boolean;
      checked: number;
      firstBrokenSeq: number | null;
    };
    count(): number;
  };
  capabilities?: {
    list(): CapabilityView[];
    health(): CapabilityHealthReport;
  };
  sessions?: {
    listAll(filter: { limit?: number }): SessionEventView[];
  };
}

export interface DiagnosticsOptions {
  /** 生成预算（默认 30 秒；<=0 立即超时，仅测试使用） */
  timeoutMs?: number;
}
