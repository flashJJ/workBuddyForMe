import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import type { Args } from './shared';
import {
  previewAssistantCreateCommand,
  previewAssistantReorderCommand,
  previewAssistantUpdateCommand,
  runAssistantCreateCommand,
  runAssistantReorderCommand,
  runAssistantUpdateCommand,
} from './assistant';
import {
  previewMemorySettingsCommand,
  previewPetSettingsCommand,
  previewSoundSettingsCommand,
  runMemorySettingsCommand,
  runPetSettingsCommand,
  runSoundSettingsCommand,
} from './config';
import {
  previewDocumentDelete,
  previewDocumentReparse,
  previewKnowledgeUpdate,
  runDocumentDelete,
  runDocumentReparse,
  runKnowledgeUpdate,
} from './content';
import {
  previewConversationArchive,
  previewConversationAssignProject,
  previewConversationRename,
  runConversationArchive,
  runConversationAssignProject,
  runConversationRename,
} from './conversation';
import { runAutomationRead } from './read';
import { previewAutomationPetCommand, runAutomationPetCommand, runAutomationPetRead } from '../pet';
import {
  previewAutomationControlCommand,
  runAutomationControlCommand,
  runAutomationControlRead,
} from '../control';
import {
  previewScheduleCreate,
  previewScheduleRemove,
  previewScheduleSetEnabled,
  previewScheduleUpdate,
  previewStopAllTasks,
  runScheduleCreate,
  runScheduleRemove,
  runScheduleSetEnabled,
  runScheduleUpdate,
  runStopAllTasks,
} from './schedule';

/** v7.61：日常代办命令分发（handlers/writes 仅各加一层薄接线，守行数门禁） */

export function runAutomationReadCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | Promise<WbfmOpsResult> | null {
  const automation = runAutomationRead(deps, commandId, args);
  if (automation) return automation;
  return runAutomationPetRead(deps, commandId, args) ?? runAutomationControlRead(deps, commandId, args);
}

export function previewAutomationCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | null {
  switch (commandId) {
    case 'schedule.create':
      return previewScheduleCreate(deps, commandId, args);
    case 'schedule.update':
      return previewScheduleUpdate(deps, commandId, args);
    case 'schedule.set-enabled':
      return previewScheduleSetEnabled(deps, commandId, args);
    case 'schedule.remove':
      return previewScheduleRemove(deps, commandId, args);
    case 'assistant.create':
      return previewAssistantCreateCommand(deps, commandId, args);
    case 'assistant.reorder':
      return previewAssistantReorderCommand(deps, commandId, args);
    case 'knowledge.update':
      return previewKnowledgeUpdate(deps, commandId, args);
    case 'document.reparse':
      return previewDocumentReparse(deps, commandId, args);
    case 'document.delete':
      return previewDocumentDelete(deps, commandId, args);
    case 'conversation.rename':
      return previewConversationRename(deps, commandId, args);
    case 'conversation.assign-project':
      return previewConversationAssignProject(deps, commandId, args);
    case 'conversation.archive':
      return previewConversationArchive(deps, commandId, args);
    case 'task.stop-all':
      return previewStopAllTasks(deps, commandId);
    case 'config.set-pet':
      return previewPetSettingsCommand(deps, commandId, args);
    case 'config.set-sound':
      return previewSoundSettingsCommand(deps, commandId, args);
    case 'config.set-memory':
      return previewMemorySettingsCommand(deps, commandId, args);
    default:
      return previewAutomationPetCommand(deps, commandId, args) ?? previewAutomationControlCommand(deps, commandId, args);
  }
}

export function runAutomationCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | Promise<WbfmOpsResult> | null {
  switch (commandId) {
    case 'schedule.create':
      return runScheduleCreate(deps, commandId, args);
    case 'schedule.update':
      return runScheduleUpdate(deps, commandId, args);
    case 'schedule.set-enabled':
      return runScheduleSetEnabled(deps, commandId, args);
    case 'schedule.remove':
      return runScheduleRemove(deps, commandId, args);
    case 'assistant.create':
      return runAssistantCreateCommand(deps, commandId, args);
    case 'assistant.reorder':
      return runAssistantReorderCommand(deps, commandId, args);
    case 'knowledge.update':
      return runKnowledgeUpdate(deps, commandId, args);
    case 'document.reparse':
      return runDocumentReparse(deps, commandId, args);
    case 'document.delete':
      return runDocumentDelete(deps, commandId, args);
    case 'conversation.rename':
      return runConversationRename(deps, commandId, args);
    case 'conversation.assign-project':
      return runConversationAssignProject(deps, commandId, args);
    case 'conversation.archive':
      return runConversationArchive(deps, commandId, args);
    case 'task.stop-all':
      return runStopAllTasks(deps, commandId);
    case 'config.set-pet':
      return runPetSettingsCommand(deps, commandId, args);
    case 'config.set-sound':
      return runSoundSettingsCommand(deps, commandId, args);
    case 'config.set-memory':
      return runMemorySettingsCommand(deps, commandId, args);
    default:
      return runAutomationPetCommand(deps, commandId, args) ?? runAutomationControlCommand(deps, commandId, args);
  }
}

export { previewAssistantUpdateCommand, runAssistantUpdateCommand };
