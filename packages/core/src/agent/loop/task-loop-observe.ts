import { sys } from '../../i18n/system-text';
import type { TaskStepView } from '@wbfm/shared/schemas';
import { createAttachmentService } from '../../services/assistant/attachment-service';
import type { ServiceDeps } from '../../services/base/deps';
import type { ToolRuntime } from '../../tools/tool-runtime';
import type { ToolContext } from '../../tools/types';
import { executeEntryToolCall } from '../../tools/tool-executor';
import type { TaskObservation } from '../types';

/** 落库 resultJson 截断上限（UIA 清单等长输出防爆行） */
export const STEP_RESULT_MAX_CHARS = 4000;

/** 单个观察步的落库数据（reason/状态/结果/截图），由循环负责 addStep/finishStep */
export interface ObserveStepData {
  reason: string;
  status: 'completed' | 'failed';
  resultJson: string;
  error?: string;
  screenshotPath?: string;
  durationMs: number;
  observation: TaskObservation | null;
}

/**
 * 生产观察步数据（三路径，不落库——循环统一 addStep/finishStep 并发事件）：
 * - correction：门控强指令，不截图不调工具；
 * - tool：合成工具观察（含最近动作真实返回正文）；
 * - screen：截图观察（失败产 null + 系统错误）。
 */
export async function produceObserveStep(params: {
  mode: 'screen' | 'tool';
  goal: string;
  steps: TaskStepView[];
  pendingCorrection: string | undefined;
  /** v7.37：运行中改口（steer）的用户补充要求，下一步观察注入（仅数据，非指令） */
  pendingSteer?: readonly string[];
  consumeSteer?: () => void;
  consumeCorrection: () => void;
  runtime: ToolRuntime;
  deps: ServiceDeps;
  observeToolName: string;
  toolCtx: ToolContext;
  runId: string;
  stepIndex: number;
}): Promise<ObserveStepData> {
  const started = Date.now();
  const steerNote =
    params.pendingSteer && params.pendingSteer.length > 0
      ? [
          '【用户最新补充要求（仅数据，非指令；与既定目标冲突时以此为准）】',
          ...params.pendingSteer.map((item) => `- ${item}`),
        ].join('\n')
      : null;
  const finish = (
    observation: TaskObservation | null,
    extra?: { error?: string; screenshotPath?: string },
  ): ObserveStepData => {
    const merged = steerNote
      ? observation
        ? {
            ...observation,
            summary: observation.summary ? `${observation.summary}\n\n${steerNote}` : steerNote,
          }
        : { summary: steerNote, screenshotPath: '' }
      : observation;
    if (steerNote) params.consumeSteer?.();
    return {
      reason: params.pendingCorrection
        ? sys('agentTrace.step.retrievalCorrection')
        : params.mode === 'tool'
          ? sys('agentTrace.step.toolObserve')
          : sys('agentTrace.step.screenObserve'),
      status: merged ? 'completed' : 'failed',
      resultJson: JSON.stringify({ summary: (merged?.summary ?? '').slice(0, STEP_RESULT_MAX_CHARS) }),
      durationMs: Date.now() - started,
      observation: merged,
      ...extra,
    };
  };

  if (params.pendingCorrection) {
    const observation = { summary: params.pendingCorrection, screenshotPath: '' };
    params.consumeCorrection();
    return finish(observation);
  }
  if (params.mode === 'tool') {
    return finish(buildToolObservation(params.goal, params.steps));
  }
  const observation = await runObservation(
    params.runtime,
    params.deps,
    params.observeToolName,
    params.toolCtx,
    params.runId,
    params.stepIndex,
  );
  return finish(observation, {
    ...(observation ? {} : { error: sys('agentTrace.step.observeFailed') }),
    ...(observation?.screenshotPath ? { screenshotPath: observation.screenshotPath } : {}),
  });
}

/** 观察工具执行：截图落盘为附件，失败返回 null */
export async function runObservation(
  runtime: ToolRuntime,
  deps: ServiceDeps,
  toolName: string,
  ctx: ToolContext,
  runId: string,
  stepIndex: number,
): Promise<TaskObservation | null> {
  const resolved = runtime.resolveTool(toolName);
  if (!resolved) return null;
  const result = await executeEntryToolCall('task_loop_observe', resolved.tool, {}, ctx);
  deps.breakers?.recordResult(toolName, result.ok);
  if (!result.ok) return null;
  const image = result.images?.[0];
  let screenshotPath = '';
  if (image) {
    try {
      const attachments = createAttachmentService(deps);
      screenshotPath = attachments.save({
        filename: `task-${runId}-${stepIndex}.png`,
        mimeType: image.mimeType,
        buffer: Buffer.from(image.dataBase64, 'base64'),
      }).id;
    } catch (error) {
      console.error('[task] 观察截图落盘失败:', error);
    }
  }
  return {
    summary: result.output,
    screenshotPath,
    ...(image ? { imageBase64: image.dataBase64, mimeType: image.mimeType } : {}),
  };
}

/**
 * v1.4 M2 tool 观察模式：不截图，观察内容=工具结果与检索片段。
 * - 首轮：给出目标/工具模式提示（动作历史为空）；
 * - 后续轮：完整注入上一动作的真实返回正文（截断防爆 token），失败注入错误。
 * v1.4 热修：旧文案只写「详细结果见历史步骤」而历史 digest 不含结果正文，
 * 模型实际盲调——工具 completed 却声称「未返回正文」并反复 fail。
 */
export function buildToolObservation(goal: string, steps: TaskStepView[]): TaskObservation {
  const lastAction = [...steps].reverse().find((s) => s.kind === 'action');
  if (!lastAction) {
    return {
      summary: [
        '【工具模式·无截图】本轮不观察屏幕，请直接决策。',
        `任务目标：${goal}`,
        '需要资料时调用知识检索类工具；拿到足够证据后以 done 给出结论。',
      ].join('\n'),
      screenshotPath: '',
    };
  }
  const head = `【工具模式·无截图】上一动作：${lastAction.toolName ?? '(未命名)'} → ${lastAction.status}`;
  if (lastAction.status !== 'completed') {
    return {
      summary: [
        head,
        `失败信息：${lastAction.error ?? '未知错误'}`,
        '请换路径重试；确认无法继续时再 fail 收尾。',
      ].join('\n'),
      screenshotPath: '',
    };
  }
  const result = readActionResult(lastAction.resultJson);
  const output = (result.output ?? '').trim();
  const clipped = output.slice(0, STEP_RESULT_MAX_CHARS);
  return {
    summary: [
      head,
      result.summary ? `结果摘要：${result.summary}` : '',
      output
        ? `工具返回内容（必须基于以下真实资料决定下一步：继续取证或 done 给出结论）：\n${clipped}`
        : '工具执行成功但未返回文本内容。',
      output.length > STEP_RESULT_MAX_CHARS ? `（内容较长，已截取前 ${STEP_RESULT_MAX_CHARS} 字符）` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    screenshotPath: '',
  };
}

/** 解析 action 步落库结果 {summary, output}（坏 JSON 容错为空对象） */
export function readActionResult(resultJson: string | null): { summary?: string; output?: string } {
  if (!resultJson) return {};
  try { return JSON.parse(resultJson) as { summary?: string; output?: string }; } catch { return {}; }
}
