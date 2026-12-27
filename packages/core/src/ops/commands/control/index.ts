import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import type { Args } from '../automation/shared';
import {
  previewRecipeAssistantSetup,
  previewRecipeReminder,
  runFlowDescribeRead,
  runOpsMcpStatusRead,
  runRecipeAssistantSetup,
  runRecipeReminder,
} from './flows-recipes';
import {
  previewEventScriptSetEnabled,
  previewTriggerSetEnabled,
  runEventScriptListRead,
  runEventScriptSetEnabled,
  runTriggerListRead,
  runTriggerSetEnabled,
} from './triggers';

/** v7.63：自动化治理与复合场景命令分发（automation 分发器 default 转发到这里） */

export function runAutomationControlRead(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | null {
  switch (commandId) {
    case 'trigger.list':
      return runTriggerListRead(deps, commandId, args);
    case 'script.list':
      return runEventScriptListRead(deps, commandId);
    case 'flow.describe':
      return runFlowDescribeRead(deps, commandId, args);
    case 'opsmcp.status':
      return runOpsMcpStatusRead(deps, commandId);
    default:
      return null;
  }
}

export function previewAutomationControlCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | null {
  switch (commandId) {
    case 'trigger.set-enabled':
      return previewTriggerSetEnabled(deps, commandId, args);
    case 'script.set-enabled':
      return previewEventScriptSetEnabled(deps, commandId, args);
    case 'recipe.assistant-setup':
      return previewRecipeAssistantSetup(deps, commandId, args);
    case 'recipe.reminder':
      return previewRecipeReminder(deps, commandId, args);
    default:
      return null;
  }
}

export function runAutomationControlCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | null {
  switch (commandId) {
    case 'trigger.set-enabled':
      return runTriggerSetEnabled(deps, commandId, args);
    case 'script.set-enabled':
      return runEventScriptSetEnabled(deps, commandId, args);
    case 'recipe.assistant-setup':
      return runRecipeAssistantSetup(deps, commandId, args);
    case 'recipe.reminder':
      return runRecipeReminder(deps, commandId, args);
    default:
      return null;
  }
}
