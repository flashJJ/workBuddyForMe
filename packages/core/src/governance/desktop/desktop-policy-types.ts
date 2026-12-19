import type {
  ActionPolicyLayer,
  ActionPolicyOutcome,
  ActionRisk,
} from '@wbfm/shared/schemas';

/** 策略求值中间结果（尚未附加 server/toolName/argsHash/binding/policyHash）。 */
export interface DesktopPolicyEval {
  decision: ActionPolicyOutcome;
  risk: ActionRisk;
  reasonCode: string;
  layer: ActionPolicyLayer;
  matchedRule?: string;
  actionId: string;
  mode: string;
  paths?: string[];
  origin?: string;
  requiresExecutionChain: boolean;
  skipsHitl: boolean;
}

export type DesktopPathFailureLike = {
  decision: 'deny';
  reasonCode: string;
  layer: 'path';
  matchedRule?: string;
};
