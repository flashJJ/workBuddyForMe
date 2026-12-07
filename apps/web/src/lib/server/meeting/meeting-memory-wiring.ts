import { createMemoryService, type MemoryService } from '@wbfm/core/memory';
import { createMeetingService, type MeetingService } from '@wbfm/core/meeting';
import type { ServiceDeps } from '@wbfm/core/services';
import type { AssistantsService } from '@wbfm/core/services';
import { createMeetingDeps } from './meeting-provider';

export interface MeetingServices {
  memories: MemoryService;
  meetings: MeetingService;
}

/** 会议与普通聊天共享同一个记忆服务实例，避免各自维护不同的进程内状态。 */
export function createMeetingServices(
  deps: ServiceDeps,
  assistants: AssistantsService,
): MeetingServices {
  const memories = createMemoryService(deps);
  const holder: { current?: MeetingService } = {};
  const meetingDeps = createMeetingDeps(deps, assistants, memories, () => holder.current!);
  const meetings = createMeetingService(meetingDeps);
  holder.current = meetings;
  return { memories, meetings };
}
