import type { WbfmOpsResult } from '@wbfm/shared/ops';
import type { ServiceDeps } from '../../../services/base/deps';
import type { Args } from '../automation/shared';
import {
  runMemoryConsolidate,
  runMemoryStatsRead,
  runSelfDesiresRead,
  runSelfProfileUpdate,
  runSelfStatusRead,
  previewMemoryConsolidate,
  previewSelfProfileUpdate,
} from './memory-self';
import {
  describePetStatus,
  previewPetAct,
  previewPetComfort,
  previewPetSay,
  previewPetStop,
  runPetAct,
  runPetCapabilitiesRead,
  runPetComfort,
  runPetSay,
  runPetStop,
} from './pet';
import {
  previewVrmActivate,
  runVoiceProfileListRead,
  runVrmActivate,
  runVrmListRead,
} from './pet-appearance';
import {
  previewBackgroundSet,
  previewStagePreferences,
  runBackgroundListRead,
  runBackgroundSet,
  runStagePreferences,
  runStageSceneListRead,
} from './stage';

/** v7.62：桌宠自操控/舞台/记忆/自我命令分发（automation 分发器 default 转发到这里） */

export function runAutomationPetRead(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | Promise<WbfmOpsResult> | null {
  switch (commandId) {
    case 'pet.status':
      return describePetStatus(deps, commandId);
    case 'pet.capabilities':
      return runPetCapabilitiesRead(deps, commandId);
    case 'stage.scenes':
      return runStageSceneListRead(deps, commandId);
    case 'background.list':
      return runBackgroundListRead(deps, commandId);
    case 'vrm.list':
      return runVrmListRead(deps, commandId);
    case 'voice.profiles':
      return runVoiceProfileListRead(deps, commandId);
    case 'memory.stats':
      return runMemoryStatsRead(deps, commandId);
    case 'self.status':
      return runSelfStatusRead(deps, commandId);
    case 'self.desires':
      return runSelfDesiresRead(deps, commandId, args);
    default:
      return null;
  }
}

export function previewAutomationPetCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | null {
  switch (commandId) {
    case 'pet.say':
      return previewPetSay(deps, commandId, args);
    case 'pet.act':
      return previewPetAct(deps, commandId, args);
    case 'pet.stop':
      return previewPetStop(deps, commandId);
    case 'pet.comfort':
      return previewPetComfort(deps, commandId, args);
    case 'background.set':
      return previewBackgroundSet(deps, commandId, args);
    case 'stage.set-preferences':
      return previewStagePreferences(deps, commandId, args);
    case 'vrm.activate':
      return previewVrmActivate(deps, commandId, args);
    case 'memory.consolidate':
      return previewMemoryConsolidate(deps, commandId, args);
    case 'self.update-profile':
      return previewSelfProfileUpdate(deps, commandId, args);
    default:
      return null;
  }
}

export function runAutomationPetCommand(
  deps: ServiceDeps,
  commandId: string,
  args: Args,
): WbfmOpsResult | Promise<WbfmOpsResult> | null {
  switch (commandId) {
    case 'pet.say':
      return runPetSay(deps, commandId, args);
    case 'pet.act':
      return runPetAct(deps, commandId, args);
    case 'pet.stop':
      return runPetStop(deps, commandId);
    case 'pet.comfort':
      return runPetComfort(deps, commandId, args);
    case 'background.set':
      return runBackgroundSet(deps, commandId, args);
    case 'stage.set-preferences':
      return runStagePreferences(deps, commandId, args);
    case 'vrm.activate':
      return runVrmActivate(deps, commandId, args);
    case 'memory.consolidate':
      return runMemoryConsolidate(deps, commandId, args);
    case 'self.update-profile':
      return runSelfProfileUpdate(deps, commandId, args);
    default:
      return null;
  }
}
