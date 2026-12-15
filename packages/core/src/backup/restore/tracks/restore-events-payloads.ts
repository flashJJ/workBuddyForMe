import { readCardsTrackPayload } from './restore-cards';
import { readV19TrackPayloads } from './restore-meetings';
import { readProvenancePayloads } from './restore-provenance';
import { readRelationshipMilestonesPayload } from './restore-milestones';
import { readModInstallsPayload, readVrmAvatarsPayload } from './restore-mod-installs';
import { readMotionAssetsPayload } from './restore-motion-assets';
import { readSelfTrackPayload } from './self';

/**
 * v5.11：events 轨的可选负载一次性读取（角色卡/舞台会议/来源记忆/里程碑/
 * mod 安装/VRM 引用/她的自我）。旧归档缺文件时对应字段为空，不报错。
 */
export interface EventsOptionalPayloads {
  cardRows: unknown[];
  v19Payloads: ReturnType<typeof readV19TrackPayloads> | null;
  provenancePayloads: ReturnType<typeof readProvenancePayloads> | null;
  milestoneEntries: ReturnType<typeof readRelationshipMilestonesPayload>;
  modInstallEntries: ReturnType<typeof readModInstallsPayload>;
  vrmAvatarEntries: ReturnType<typeof readVrmAvatarsPayload>;
  motionAssetEntries: ReturnType<typeof readMotionAssetsPayload>;
  selfPayload: ReturnType<typeof readSelfTrackPayload> | null;
}

export function readEventsOptionalPayloads(
  files: Map<string, Buffer>,
  included: boolean,
): EventsOptionalPayloads {
  if (!included) {
    return {
      cardRows: [],
      v19Payloads: null,
      provenancePayloads: null,
      milestoneEntries: [],
      modInstallEntries: [],
      vrmAvatarEntries: [],
      motionAssetEntries: [],
      selfPayload: null,
    };
  }
  return {
    cardRows: files.has('characterCards.json')
      ? readCardsTrackPayload(files.get('characterCards.json')!)
      : [],
    v19Payloads: readV19TrackPayloads(files),
    provenancePayloads: readProvenancePayloads(files),
    milestoneEntries: files.has('relationshipMilestones.json')
      ? readRelationshipMilestonesPayload(files.get('relationshipMilestones.json')!)
      : [],
    modInstallEntries: files.has('modInstalls.json')
      ? readModInstallsPayload(files.get('modInstalls.json')!)
      : [],
    vrmAvatarEntries: files.has('vrmAvatars.json')
      ? readVrmAvatarsPayload(files.get('vrmAvatars.json')!)
      : [],
    motionAssetEntries: files.has('motionAssets.json')
      ? readMotionAssetsPayload(files.get('motionAssets.json')!)
      : [],
    selfPayload: files.has('self.json') ? readSelfTrackPayload(files.get('self.json')!) : null,
  };
}
