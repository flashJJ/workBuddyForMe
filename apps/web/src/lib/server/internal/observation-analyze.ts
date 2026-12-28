/**
 * v7.67 M2：core 内部观察分析端点（仅 desktop main 持内部凭证调用；不走公开 token 断言）。
 * 只接受内存采集帧与白名单元数据；响应仅返回场景摘要与脱敏审计，不写日志/磁盘。
 */
import {
  OBSERVATION_ANALYZE_MAX_BODY_BYTES,
  observationAnalyzeRequestSchema,
} from '@wbfm/shared/schemas';
import { getInternalControlToken } from '@wbfm/core/computer';
import type { ObservationAnalyzer } from '@wbfm/core/observation';
import {
  clearRecentObservationScene,
  recentObservationSceneVersion,
  setRecentObservationScene,
} from '../observation/scene-store';
import { guardInternalRequest, internalJson } from './internal-route';

export interface ObservationAnalyzeDeps {
  /** 测试注入；默认读取 core 启动闭包内部凭证 */
  getExpectedToken?: () => string | null;
  /** 由路由层注入服务容器装配的观察分析器（避免 lib/server 桶与 container 形成反向环） */
  getAnalyzer: () => ObservationAnalyzer;
}

export type ObservationAnalyzeHandler = (request: Request) => Promise<Response>;

export function createObservationAnalyzeHandler(
  deps: ObservationAnalyzeDeps,
): ObservationAnalyzeHandler {
  const getExpectedToken = deps.getExpectedToken ?? getInternalControlToken;
  const getAnalyzer = deps.getAnalyzer;
  return async (request: Request): Promise<Response> => {
    const guarded = await guardInternalRequest(request, getExpectedToken(), {
      maxBodyBytes: OBSERVATION_ANALYZE_MAX_BODY_BYTES,
    });
    if (!guarded.ok) return guarded.response;
    let raw: unknown;
    try {
      raw = JSON.parse(guarded.rawBody);
    } catch {
      return internalJson(422, { errorCode: 'invalid_json' });
    }
    const parsed = observationAnalyzeRequestSchema.safeParse(raw);
    if (!parsed.success) return internalJson(422, { errorCode: 'invalid_args' });
    let analyzer: ObservationAnalyzer;
    try {
      analyzer = getAnalyzer();
    } catch {
      return internalJson(503, { errorCode: 'analyzer_unavailable' });
    }
    try {
      const sceneVersion = recentObservationSceneVersion();
      const result = await analyzer(parsed.data);
      // 分析在途期间若已 clear/暂停/关闭，迟到结果不得把旧场景写回短 TTL store
      if (recentObservationSceneVersion() === sceneVersion) {
        // v7.67 M3：成功（或降级兜底）非敏感场景写入短 TTL store；敏感/不可用清空旧场景
        if ((result.status === 'ok' || result.status === 'degraded') &&
            result.scene && !result.scene.sensitive) {
          setRecentObservationScene(result.scene);
        } else if (result.status === 'sensitive' || result.status === 'unavailable') {
          clearRecentObservationScene();
        }
      }
      return internalJson(200, result);
    } catch {
      return internalJson(500, { errorCode: 'internal_error' });
    }
  };
}

/** v7.67 M3：内部清理短 TTL 场景 store（暂停/清除/关闭/停止时由 desktop main 调用）。 */
export function createObservationClearHandler(
  deps: Pick<ObservationAnalyzeDeps, 'getExpectedToken'> = {},
): (request: Request) => Promise<Response> {
  const getExpectedToken = deps.getExpectedToken ?? getInternalControlToken;
  return async (request: Request): Promise<Response> => {
    const guarded = await guardInternalRequest(request, getExpectedToken());
    if (!guarded.ok) return guarded.response;
    clearRecentObservationScene();
    return internalJson(200, { cleared: true });
  };
}
