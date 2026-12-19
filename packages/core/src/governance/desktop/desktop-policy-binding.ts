import { createHash } from 'node:crypto';
import {
  DESKTOP_ACTION_POLICY_VERSION,
  canonicalJson,
  type ActionPolicyBinding,
  type ActionPolicyDecision,
  type AgentPolicy,
} from '@wbfm/shared/schemas';
import { agentPolicyHash } from '../policy';
import type { DesktopPolicyEval } from './desktop-policy-types';

/** v7.10 Task 1：稳定 policy binding / policyHash（按 canonicalJson 排序，键序无关）。 */

export interface DesktopTargetSummary {
  targetId?: string;
  generation?: number;
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function safePolicyFingerprint(policy: AgentPolicy): string {
  try {
    return agentPolicyHash(policy);
  } catch {
    return 'invalid-policy';
  }
}

function bindingPaths(evalResult: DesktopPolicyEval): Pick<ActionPolicyBinding, 'path' | 'paths'> {
  const paths = evalResult.paths;
  if (!paths || paths.length === 0) return {};
  const path = paths.length === 1 ? paths[0] : paths.join(' | ');
  return { path, paths: Object.freeze([...paths]) };
}

export function buildActionPolicyDecision(input: {
  server: string;
  toolName: string;
  argsHash: string;
  target?: DesktopTargetSummary | null;
  policyFingerprint: string;
  evalResult: DesktopPolicyEval;
}): ActionPolicyDecision {
  const { evalResult } = input;
  const targetId =
    typeof input.target?.targetId === 'string' && input.target.targetId.length > 0
      ? input.target.targetId
      : undefined;
  const targetGeneration =
    typeof input.target?.generation === 'number' &&
    Number.isSafeInteger(input.target.generation) &&
    input.target.generation >= 0
      ? input.target.generation
      : undefined;
  const binding: ActionPolicyBinding = Object.freeze({
    server: input.server,
    toolName: input.toolName,
    actionId: evalResult.actionId,
    mode: evalResult.mode,
    risk: evalResult.risk,
    ...bindingPaths(evalResult),
    ...(evalResult.origin !== undefined ? { origin: evalResult.origin } : {}),
    ...(targetId !== undefined ? { targetId } : {}),
    ...(targetGeneration !== undefined ? { targetGeneration } : {}),
    argsHash: input.argsHash,
    policyVersion: DESKTOP_ACTION_POLICY_VERSION,
    policyFingerprint: input.policyFingerprint,
  });
  const policyHash = sha256Hex(
    canonicalJson({
      binding,
      decision: evalResult.decision,
      reasonCode: evalResult.reasonCode,
    }),
  );
  return Object.freeze({
    decision: evalResult.decision,
    risk: evalResult.risk,
    reasonCode: evalResult.reasonCode,
    layer: evalResult.layer,
    ...(evalResult.matchedRule ? { matchedRule: evalResult.matchedRule } : {}),
    policyVersion: DESKTOP_ACTION_POLICY_VERSION,
    policyHash,
    binding,
    requiresExecutionChain: evalResult.requiresExecutionChain,
    skipsHitl: evalResult.skipsHitl,
  });
}
