import {
  createAssistantRepository,
  createMeetingConclusionRepository,
  createMeetingRepository,
  type DatabaseInstance,
  type WorkflowRepository,
} from '@wbfm/database';
import type {
  MeetingActionItemReminderInput,
  MeetingActionItemRunFlowInput,
  ScheduledTaskCreateInput,
  ScheduledTaskView,
} from '@wbfm/shared/schemas';
import { ApiError } from '@wbfm/shared/errors';
import type {
  MeetingActionItemRecord,
  MeetingConclusionView,
  MeetingRecord,
} from '@wbfm/shared/types';
import type { FlowRunService } from '../flow/index';
import type { SchedulesService } from '../scheduler/index';
import {
  clipReminderText,
  renderMarkdown,
  zonedParts,
  type MeetingExportLocale,
} from './closure/meeting-closure-export';

export type { MeetingExportLocale } from './closure/meeting-closure-export';

export interface MeetingClosureService {
  toReminder(
    meetingId: string,
    itemId: string,
    input: MeetingActionItemReminderInput,
  ): { reminder: ScheduledTaskView; actionItem: MeetingActionItemRecord };
  runFlow(
    meetingId: string,
    itemId: string,
    input: MeetingActionItemRunFlowInput,
  ): { runId: string; workflowId: string; actionItem: MeetingActionItemRecord };
  exportMarkdown(
    meetingId: string,
    locale?: MeetingExportLocale,
  ): { filename: string; markdown: string };
}

export interface MeetingClosureDeps {
  db: DatabaseInstance;
  workflows: WorkflowRepository;
  flowRunner: Pick<FlowRunService, 'createRun' | 'enqueueRun'>;
  schedules: Pick<SchedulesService, 'create'>;
}

export function createMeetingClosureService(deps: MeetingClosureDeps): MeetingClosureService {
  const meetings = createMeetingRepository(deps.db);
  const conclusions = createMeetingConclusionRepository(deps.db);
  const assistants = createAssistantRepository(deps.db);

  function requireFinishedMeeting(meetingId: string): MeetingRecord {
    const meeting = meetings.findById(meetingId);
    if (!meeting) throw ApiError.notFound('会议', meetingId);
    if (meeting.status !== 'finished') throw ApiError.conflict('会议结束后才能转换行动项');
    return meeting;
  }

  function requireItem(meetingId: string, itemId: string): MeetingActionItemRecord {
    const item = conclusions.getActionItem(meetingId, itemId);
    if (!item) throw ApiError.notFound('行动项', itemId);
    return item;
  }

  return {
    toReminder(meetingId, itemId, input) {
      const meeting = requireFinishedMeeting(meetingId);
      const item = requireItem(meetingId, itemId);
      if (item.linkedReminderId) throw ApiError.conflict('该行动项已转提醒');
      if (!item.dueAt) throw ApiError.validation('行动项没有截止时间，不能转提醒');
      if (!meeting.memberIds.includes(input.assistantId)) {
        throw ApiError.validation('提醒助手必须是本会议成员');
      }
      const { atDate, hour, minute } = zonedParts(item.dueAt, input.timezone);
      const payload: ScheduledTaskCreateInput = {
        assistantId: input.assistantId,
        kind: 'once',
        hour,
        minute,
        atDate,
        timezone: input.timezone,
        text: clipReminderText(item.content),
      };
      const reminder = deps.schedules.create(payload);
      const linked = conclusions.linkReminder(meetingId, itemId, reminder.id);
      if (!linked) throw ApiError.notFound('行动项', itemId);
      return { reminder, actionItem: linked };
    },

    runFlow(meetingId, itemId, input) {
      requireFinishedMeeting(meetingId);
      const item = requireItem(meetingId, itemId);
      if (item.linkedFlowRunId) throw ApiError.conflict('该行动项已运行过 Flow');
      const workflow = deps.workflows.getWorkflow(input.workflowId);
      if (!workflow) throw ApiError.notFound('工作流', input.workflowId);
      if (workflow.status === 'disabled' || (workflow.publishedVersion === null && workflow.status !== 'published')) {
        throw ApiError.validation('只能运行已发布 Flow');
      }
      const runInput = input.input ?? {
        actionItem: item.content,
        query: item.content,
        topic: item.content,
        question: item.content,
      };
      const runId = deps.flowRunner.createRun({
        workflowId: input.workflowId,
        input: runInput,
        trigger: 'manual',
      });
      deps.flowRunner.enqueueRun(runId);
      const linked = conclusions.linkFlowRun(meetingId, itemId, runId);
      if (!linked) throw ApiError.notFound('行动项', itemId);
      return { runId, workflowId: input.workflowId, actionItem: linked };
    },

    exportMarkdown(meetingId, locale = 'zh') {
      const meeting = meetings.findById(meetingId);
      if (!meeting) throw ApiError.notFound('会议', meetingId);
      const messages = meetings.listMessages(meetingId);
      const view: MeetingConclusionView = {
        conclusion: conclusions.getConclusion(meetingId),
        actionItems: conclusions.listActionItems(meetingId),
      };
      const memberNames = new Map<string, string>(
        meeting.memberIds.map((id) => [id, assistants.findById(id)?.name ?? id]),
      );
      return {
        filename: `meeting-${meetingId}.md`,
        markdown: renderMarkdown(meeting, messages, view, memberNames, locale),
      };
    },
  };
}
