import { createHash } from 'node:crypto';
import type { SpatialTargetRegistry } from '@wbfm/shared/schemas';
import type { ComputerChannelClient } from '../../computer/channel-client';
import type { DesktopTargetRevalidator } from '../../tools/guard/desktop-execution-authorizer';
import type { DesktopActionTargetRevalidatorOptions } from '../../tools/computer/target-guard/target-revalidator';
import {
  createChannelDesktopActionTargetRevalidator,
  type ReadOnlyDesktopTargetChannel,
} from '../../tools/computer/target-guard/channel-revalidator';
import {
  createChannelDesktopActionVerifier,
  type DesktopActionVerifyPlan,
  type DesktopActionVerifyPlanResolver,
  type ReadOnlyDesktopVerifyChannel,
} from './channel-verifier';
import type { DesktopActionVerifier, PostActionExpectation } from './types';

/**
 * v7.10 Task 4：真实只读端口装配（目标复核 + 执行后只读验证），不含 dispatch。
 * 只消费控制通道只读方法切片；写能力在类型层不可达，生产启用真实写前仍需独立安全复核。
 */
export type DesktopActionReadOnlyChannel = Pick<
  ComputerChannelClient,
  'windowList' | 'uiaList' | 'browserObserve' | 'browserRead' | 'displaysList'
>;

export interface DesktopActionReadOnlyPortsInput {
  channel: DesktopActionReadOnlyChannel;
  /** v7.9 目标 registry（通常为共享 WindowUiaObservationProvider.registry）；缺省时复核 fail-closed */
  registry?: Pick<SpatialTargetRegistry, 'get' | 'list'> | null;
  resolveTarget?: DesktopActionTargetRevalidatorOptions['resolveTarget'];
  /** 服务端可信验证计划解析器；缺省使用基础派生（仅覆盖 browser_open/window_focus/app_launch/browser_click/browser_type） */
  resolveVerifyPlan?: DesktopActionVerifyPlanResolver;
  revalidatorTtlMs?: number;
  verifierTimeoutMs?: number;
  maxReadChars?: number;
  maxElements?: number;
}

export interface DesktopActionReadOnlyPorts {
  revalidateTarget: DesktopTargetRevalidator;
  verifier: DesktopActionVerifier;
}

function urlHashLikeDesktop(rawUrl: string): { domain: string; urlHash: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return {
      domain: parsed.hostname.toLowerCase(),
      urlHash: createHash('sha256').update(parsed.toString()).digest('hex'),
    };
  } catch {
    return null;
  }
}

/**
 * 基础验证计划派生（服务端可信，可由调用方覆盖）：
 * - browser_open：校验 domain 与 URL 哈希（与 desktop browser-url 同口径）；
 * - window_focus：校验目标窗口存在/句柄或标题/前台；
 * - app_launch：以可见顶层窗口进程名校验启动（非进程枚举）；
 * - browser_click/browser_type：校验无 alert/status 错误提示（表单输入值按隐私设计不读取）。
 */
export function createBasicDesktopActionVerifyPlanResolver(): DesktopActionVerifyPlanResolver {
  return ({ actionRequest, normalizedArgs }) => {
    const toolName = actionRequest.action.toolName;
    if (toolName === 'browser_open') {
      const url = normalizedArgs.url;
      if (typeof url !== 'string') return null;
      const info = urlHashLikeDesktop(url);
      if (!info) return null;
      return { expectations: [{ kind: 'web', domainContains: info.domain, urlHash: info.urlHash }] };
    }
    if (toolName === 'window_focus') {
      const handle = typeof normalizedArgs.handle === 'string' ? normalizedArgs.handle : undefined;
      const title = typeof normalizedArgs.title === 'string' ? normalizedArgs.title : undefined;
      if (!handle && !title) return null;
      const expectation: PostActionExpectation = {
        kind: 'window',
        present: true,
        foreground: true,
        ...(handle ? { handle } : {}),
        ...(title ? { titleContains: title } : {}),
      };
      return {
        expectations: [expectation],
        window: { ...(handle ? { handle } : {}), ...(title ? { titleContains: title } : {}) },
      };
    }
    if (toolName === 'app_launch') {
      const target = typeof normalizedArgs.target === 'string' ? normalizedArgs.target : '';
      const base = target.split(/[\\/]/).pop() ?? '';
      const name = base.replace(/\.exe$/i, '');
      if (!name) return null;
      return { expectations: [{ kind: 'process', present: true, nameContains: name }] };
    }
    if (toolName === 'browser_click' || toolName === 'browser_type') {
      return { expectations: [{ kind: 'web', errorHintAbsent: true }] };
    }
    return null;
  };
}

export function createDesktopActionReadOnlyPorts(
  input: DesktopActionReadOnlyPortsInput,
): DesktopActionReadOnlyPorts {
  const targetChannel: ReadOnlyDesktopTargetChannel = input.channel;
  const verifyChannel: ReadOnlyDesktopVerifyChannel = input.channel;
  const revalidateTarget = createChannelDesktopActionTargetRevalidator({
    channel: targetChannel,
    ...(input.registry ? { registry: input.registry } : {}),
    ...(input.resolveTarget ? { resolveTarget: input.resolveTarget } : {}),
    ...(input.revalidatorTtlMs !== undefined ? { ttlMs: input.revalidatorTtlMs } : {}),
  });
  const verifier = createChannelDesktopActionVerifier({
    channel: verifyChannel,
    resolvePlan: input.resolveVerifyPlan ?? createBasicDesktopActionVerifyPlanResolver(),
    ...(input.verifierTimeoutMs !== undefined ? { timeoutMs: input.verifierTimeoutMs } : {}),
  });
  return { revalidateTarget, verifier };
}

export type {
  DesktopActionVerifyPlan,
  DesktopActionVerifyPlanResolver,
  ReadOnlyDesktopVerifyChannel,
};
