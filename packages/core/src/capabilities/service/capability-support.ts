/** v2.12 能力包服务签名/视图辅助与依赖契约（批次 16 从 capability-service.ts 外提，守 260 行预警） */
import type {
  DatabaseInstance,
  InstalledEventScriptRepository,
  ReportWidgetRepository,
  WorkflowRepository,
} from '@wbfm/database';
import type {
  CapabilityManifest,
  CapabilitySignaturePolicy,
  CapabilityTrustedKey,
  CapabilityView,
} from '@wbfm/shared/schemas';
import type { AppSettings } from '@wbfm/shared/types';
import type { AuditService } from '../../governance/audit';
import type { McpRegistry } from '../../mcp/registry';
import type { SkillService } from '../../skills/skill-service';
import type { MotionService } from '../../services/media/motion-service';
import {
  assertCapabilitySignatureAllowed,
  verifyCapabilitySignature,
} from '../signature';

export interface CapabilityServiceDeps {
  db: DatabaseInstance;
  skills: SkillService;
  mcp: McpRegistry;
  /** v2.11：workflow effect 使用 */
  workflows: WorkflowRepository;
  /** v2.11：pet-action effect 使用 */
  motions: MotionService;
  /** v2.11：event-script / report-widget effect 使用 */
  eventScripts: InstalledEventScriptRepository;
  reportWidgets: ReportWidgetRepository;
  /** v2.12：签名策略与信任库（按请求实时读取 settings，不做进程内缓存） */
  settings: {
    get(): Pick<AppSettings, 'capabilitySignaturePolicy' | 'capabilityTrustedKeys'>;
  };
  /** 测试注入：能力包根目录（默认 <dataDir>/capabilities） */
  rootDir?: string;
  /** 测试注入：技能目录（默认 <dataDir>/skills） */
  skillsDir?: string;
  /** v2.11：示例动作素材读取器（缺失时示例包返回 422） */
  sampleMotionAsset?: () => Uint8Array | null;
  /** v7.70 SEC-02：安装成功写 capability_installed 审计 */
  audit?: AuditService;
}

/** v7.70 SEC-02：安装选项（普通安装默认停用；仅用户在审批后由目录代理显式启用） */
export interface CapabilityInstallOptions {
  /** 安装成功后立即启用；HTTP 安装路由不传，只有已获人工审批的目录代理可以传 */
  enable?: boolean;
  /** 高风险类型（mcp/skill）安装前预览拿到的 ZIP sha256 */
  confirmedFingerprint?: string;
  /** 审计来源标识：manual（上传）/ catalog（目录代理） */
  source?: string;
}

export interface SignatureContext {
  policy: CapabilitySignaturePolicy;
  keys: CapabilityTrustedKey[];
}

export function signatureContext(deps: CapabilityServiceDeps): SignatureContext {
  const settings = deps.settings.get();
  return {
    policy: settings.capabilitySignaturePolicy ?? 'warn',
    keys: settings.capabilityTrustedKeys ?? [],
  };
}

/** 安装/启用入口的 fail-closed 签名裁决（off 跳过计算） */
export function assertManifestSignature(manifest: CapabilityManifest, context: SignatureContext): void {
  if (context.policy === 'off') return;
  assertCapabilitySignatureAllowed(
    verifyCapabilitySignature(manifest, context.keys),
    context.policy,
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** v2.12：给视图补签名徽章；off 策略显示「未校验」 */
export function annotateCapabilityView(
  view: CapabilityView,
  context: SignatureContext,
  manifest: CapabilityManifest | null,
): CapabilityView {
  if (context.policy === 'off') return { ...view, signatureStatus: 'unchecked' };
  if (!manifest) return view;
  return {
    ...view,
    signatureStatus: verifyCapabilitySignature(manifest, context.keys).status,
  };
}
