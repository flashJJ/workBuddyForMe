import {
  createMeetingMemoryCandidateRepo,
  createMeetingMemorySettingsRepo,
  createMeetingMemorySourceRepo,
  type DatabaseInstance,
} from '@wbfm/database';

/** v6.20：会议记忆五份加法负载；候选接收者内嵌，不单独导出 candidate_grants。 */
export interface MeetingMemoryExportCounts {
  settings: number;
  batches: number;
  candidates: number;
  sources: number;
  grants: number;
}

export function serializeMeetingMemoryTrack(db: DatabaseInstance): {
  files: Record<string, string>;
  counts: MeetingMemoryExportCounts;
} {
  const settings = createMeetingMemorySettingsRepo(db).listAll();
  const candidatesRepo = createMeetingMemoryCandidateRepo(db);
  const batches = candidatesRepo.listBatches();
  const candidates = candidatesRepo.listAllCandidates();
  const sourcesRepo = createMeetingMemorySourceRepo(db);
  const sources = sourcesRepo.listAll();
  const grants = sourcesRepo.listAllGrants();

  return {
    files: {
      'meetingMemorySettings.json': JSON.stringify(settings, null, 2),
      'meetingMemoryBatches.json': JSON.stringify(batches, null, 2),
      'meetingMemoryCandidates.json': JSON.stringify(candidates, null, 2),
      'meetingMemorySources.json': JSON.stringify(sources, null, 2),
      'meetingMemoryGrants.json': JSON.stringify(grants, null, 2),
    },
    counts: {
      settings: settings.length,
      batches: batches.length,
      candidates: candidates.length,
      sources: sources.length,
      grants: grants.length,
    },
  };
}
