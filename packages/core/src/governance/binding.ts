import { createHash } from 'node:crypto';
import { ApiError } from '@wbfm/shared/errors';
import type { ActionRisk, OperationBinding } from '@wbfm/shared/schemas';
import { canonicalJson } from '@wbfm/shared/schemas';

/** v2.13 M2：审批绑定计算与比对（只存哈希，不落完整参数 / 环境变量） */

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export interface ComputeBindingActionMeta {
  actionId?: string;
  mode?: string;
  risk?: ActionRisk;
  targetId?: string;
  targetGeneration?: number;
  origin?: string;
  paths?: readonly string[];
}

export interface ComputeBindingInput {
  tool: string;
  /** 桌面工具必须传 normalizeDesktopAction 后的 normalized 参数，保证 argsHash 与规范化单源一致 */
  args?: unknown;
  cwd?: string | null;
  env?: Record<string, string> | null;
  fileOperands?: string[];
  target?: { windowId?: string; processName?: string } | null;
  policyHash?: string | null;
  /** v7.10 Task 2：桌面动作策略绑定字段（可选；不改变 argsHash 计算对象） */
  actionBinding?: ComputeBindingActionMeta | null;
}

export function computeOperationBinding(input: ComputeBindingInput): OperationBinding {
  const binding: OperationBinding = {
    tool: input.tool,
    argsHash: sha256(canonicalJson(input.args ?? {})),
  };
  if (input.cwd) binding.cwd = input.cwd;
  if (input.env) binding.envHash = sha256(canonicalJson(input.env));
  if (input.fileOperands && input.fileOperands.length > 0) {
    binding.fileOperands = [...input.fileOperands].sort();
  }
  if (input.target && (input.target.windowId || input.target.processName)) {
    binding.target = {
      ...(input.target.windowId ? { windowId: input.target.windowId } : {}),
      ...(input.target.processName ? { processName: input.target.processName } : {}),
    };
  }
  if (input.policyHash) binding.policyHash = input.policyHash;
  const ab = input.actionBinding;
  if (ab) {
    if (ab.actionId) binding.actionId = ab.actionId;
    if (ab.mode) binding.mode = ab.mode;
    if (ab.risk) binding.risk = ab.risk;
    if (ab.targetId) binding.targetId = ab.targetId;
    if (ab.targetGeneration !== undefined) binding.targetGeneration = ab.targetGeneration;
    if (ab.origin) binding.origin = ab.origin;
    if (ab.paths && ab.paths.length > 0) binding.paths = [...ab.paths];
  }
  return binding;
}

function stable(value: unknown): string {
  return canonicalJson(value);
}

/** 执行前比对：任一字段漂移抛 409 APPROVAL_BINDING_DRIFT */
export function assertBindingMatches(
  expected: OperationBinding,
  actual: OperationBinding,
): void {
  if (stable(expected) === stable(actual)) return;
  throw new ApiError('CONFLICT', '审批绑定已变化，操作被拒绝', {
    code: 'APPROVAL_BINDING_DRIFT',
  });
}

/** 供 409 错误 details 使用（调用方可在 catch 中读取） */
export function bindingDriftDetails(): { code: 'APPROVAL_BINDING_DRIFT' } {
  return { code: 'APPROVAL_BINDING_DRIFT' };
}

/** 审批中心展示摘要：目标窗口 / 目录 / 策略来源，不含完整参数 */
export function summarizeBinding(binding: OperationBinding, argsSummary: string): string {
  const parts = [binding.tool, argsSummary];
  if (binding.cwd) parts.push(`cwd=${binding.cwd}`);
  if (binding.target?.processName) parts.push(`process=${binding.target.processName}`);
  if (binding.target?.windowId) parts.push(`window=${binding.target.windowId}`);
  if (binding.actionId) parts.push(`action=${binding.actionId}`);
  if (binding.mode) parts.push(`mode=${binding.mode}`);
  if (binding.targetId) parts.push(`target=${binding.targetId}#${binding.targetGeneration ?? 0}`);
  if (binding.origin) parts.push(`origin=${binding.origin}`);
  return parts.join(' · ').slice(0, 240);
}
