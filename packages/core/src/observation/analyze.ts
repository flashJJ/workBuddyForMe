/**
 * v7.67 M2：观察分析服务（授权复核 → 本地优先视觉解析 → 云端双锁 → 不可信输入 strict 解析 → 降级/审计）。
 * 仅服务端 core 使用；不持有桌面窗口对象，不落盘帧，不产生任何工具调用或写动作。
 */
import type { ChatContentPart } from '@wbfm/ai';
import {
  OBSERVATION_ANALYZE_TIMEOUT_MS,
  evaluateObservationRequest,
  observationAuditEvent,
  type ObservationAnalyzeRequest,
  type ObservationAnalyzeResponse,
  type ObservationAuditEventPayload,
} from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../services/base/service-deps';
import {
  OBSERVATION_VISION_OUTPUT_MAX_LEN,
  OBSERVATION_VISION_OUTPUT_WRAPPER_SLACK,
  OBSERVATION_VISION_SYSTEM_PROMPT,
  OBSERVATION_VISION_USER_PROMPT,
  parseObservationVisionOutput,
} from './prompt';
import { buildFallbackScene, buildVisionScene } from './scene';
import {
  resolveObservationVisionTarget,
  type ObservationVisionTarget,
} from './vision-target';

const AUDIT_PROVIDER = 'observation';
/** 视觉失败原因集合：桌面端据此触发失败退避 */
export const OBSERVATION_ANALYSIS_FAILURE_REASONS: ReadonlySet<string> = new Set([
  'analysis-timeout', 'analysis-failed', 'invalid-output',
]);

export interface ObservationVisionInvokeInput {
  system: string;
  user: string;
  dataUrl: string;
  signal: AbortSignal;
}

export interface ObservationAnalyzerOptions {
  now?: () => number;
  timeoutMs?: number;
  /** 测试注入：替换本地优先解析（默认走数据库 provider/model 仓库） */
  resolveTarget?: (
    deps: Partial<Pick<ServiceDeps, 'db' | 'cipher'>>,
  ) => ObservationVisionTarget | null;
  /** 测试注入：替换真实视觉模型调用（默认走 provider.chatStream 聚合文本） */
  invokeVision?: (
    target: ObservationVisionTarget,
    input: ObservationVisionInvokeInput,
  ) => Promise<string>;
}

export type ObservationAnalyzer = (
  request: ObservationAnalyzeRequest,
) => Promise<ObservationAnalyzeResponse>;

async function defaultInvokeVision(
  target: ObservationVisionTarget,
  input: ObservationVisionInvokeInput,
): Promise<string> {
  const content: ChatContentPart[] = [
    { type: 'text', text: input.user },
    { type: 'image_url', image_url: { url: input.dataUrl, detail: 'auto' } },
  ];
  const stream = target.provider.chatStream({
    model: target.model.modelId,
    temperature: 0,
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content },
    ],
    signal: input.signal,
  });
  let raw = '';
  const maxChars = OBSERVATION_VISION_OUTPUT_MAX_LEN + OBSERVATION_VISION_OUTPUT_WRAPPER_SLACK;
  for await (const chunk of stream) {
    if (raw.length + chunk.delta.length > maxChars) {
      // 超限即截断并跳出 for-await（触发流的 return/取消），由 parse 快速判 invalid-output
      raw += chunk.delta.slice(0, maxChars + 1 - raw.length);
      break;
    }
    raw += chunk.delta;
  }
  return raw;
}

function isAbortLike(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  const code = (error as { code?: unknown }).code;
  return name === 'AbortError' || name === 'TimeoutError' || code === 'ABORT_ERR';
}

function makeAudit(input: {
  at: number;
  kind: ObservationAuditEventPayload['kind'];
  decision: { allowed: boolean; reason: string };
  result: ObservationAuditEventPayload['result'];
}): ObservationAuditEventPayload {
  return observationAuditEvent({
    at: input.at,
    provider: AUDIT_PROVIDER,
    kind: input.kind,
    decision: input.decision,
    result: input.result,
  }) as ObservationAuditEventPayload;
}

export function createObservationAnalyzer(
  deps: Partial<Pick<ServiceDeps, 'db' | 'cipher'>> = {},
  options: ObservationAnalyzerOptions = {},
): ObservationAnalyzer {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? OBSERVATION_ANALYZE_TIMEOUT_MS;
  const resolveTarget = options.resolveTarget ?? ((source) => (
    source.db && source.cipher
      ? resolveObservationVisionTarget({ db: source.db, cipher: source.cipher })
      : null
  ));
  const invokeVision = options.invokeVision ?? defaultInvokeVision;

  return async (request: ObservationAnalyzeRequest): Promise<ObservationAnalyzeResponse> => {
    const at = Math.trunc(now());
    const { mode, frame, settings, context, fallback } = request;
    const degrade = (input: {
      kind: ObservationAuditEventPayload['kind'];
      decision: { allowed: boolean; reason: string };
      result: ObservationAuditEventPayload['result'];
    }): ObservationAnalyzeResponse => {
      const scene = buildFallbackScene({ now: at, frame, ...(fallback ? { fallback } : {}) });
      return {
        status: scene ? 'degraded' : 'unavailable',
        scene,
        audit: makeAudit({ at, ...input }),
      };
    };

    // 1. 截图授权复核（桌面端已判定一次；服务端不信任调用方结论，防御性复核）
    const screenshotDecision = evaluateObservationRequest({
      kind: 'screenshot', mode, settings, ...(context ? { context } : {}),
    });
    if (!screenshotDecision.allowed) {
      return {
        status: 'unavailable',
        scene: null,
        audit: makeAudit({ at, kind: 'screenshot', decision: screenshotDecision, result: 'unavailable' }),
      };
    }

    // 2. 观察专用本地优先 vision 解析；无模型不产生任何外发
    let target: ObservationVisionTarget | null = null;
    try {
      target = resolveTarget(deps);
    } catch {
      target = null;
    }
    if (!target) {
      return degrade({
        kind: 'screenshot',
        decision: { allowed: true, reason: 'no-vision-model' },
        result: 'unavailable',
      });
    }

    // 3. 云端视觉双锁：仅 petCloudVision + screenshot 同时授权才可调用；未授权零请求
    if (target.kind === 'cloud') {
      const cloudDecision = evaluateObservationRequest({
        kind: 'cloud_vision', mode, settings, ...(context ? { context } : {}),
      });
      if (!cloudDecision.allowed) {
        return degrade({
          kind: 'cloud_vision',
          decision: { allowed: false, reason: cloudDecision.reason },
          result: 'unavailable',
        });
      }
    }

    // 4. 调用视觉模型（有界超时；即使 provider 忽略 AbortSignal 也由本地 watchdog 兜底）
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(Object.assign(new Error('observation analysis timeout'), { name: 'AbortError' }));
      }, timeoutMs);
    });
    try {
      const raw = await Promise.race([
        invokeVision(target, {
          system: OBSERVATION_VISION_SYSTEM_PROMPT,
          user: OBSERVATION_VISION_USER_PROMPT,
          dataUrl: `data:${frame.mimeType};base64,${frame.imageBase64}`,
          signal: controller.signal,
        }),
        abortPromise,
      ]);
      const parsed = parseObservationVisionOutput(raw);
      if (!parsed.ok) {
        return degrade({
          kind: 'screenshot',
          decision: { allowed: true, reason: 'invalid-output' },
          result: 'invalid',
        });
      }
      if (parsed.draft.sensitive) {
        return {
          status: 'sensitive',
          scene: null,
          audit: makeAudit({
            at,
            kind: 'screenshot',
            decision: { allowed: true, reason: 'sensitive-scene' },
            result: 'empty',
          }),
        };
      }
      const scene = buildVisionScene({ now: at, frame, draft: parsed.draft, providerKind: target.kind });
      if (!scene) {
        return degrade({
          kind: 'screenshot',
          decision: { allowed: true, reason: 'invalid-output' },
          result: 'invalid',
        });
      }
      return {
        status: 'ok',
        scene,
        audit: makeAudit({
          at,
          kind: 'screenshot',
          decision: { allowed: true, reason: screenshotDecision.reason },
          result: 'success',
        }),
      };
    } catch (error) {
      const isTimeout = timedOut || controller.signal.aborted || isAbortLike(error);
      return degrade({
        kind: 'screenshot',
        decision: { allowed: true, reason: isTimeout ? 'analysis-timeout' : 'analysis-failed' },
        result: 'unavailable',
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}
