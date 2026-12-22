import { createReadOnlyDesktopActionVerifier } from './post-action-verifier';
import type {
  DesktopActionVerifier,
  DesktopActionVerifierInput,
  DesktopActionVerification,
  PostActionObservation,
} from './types';
import {
  observeProcess,
  observeWeb,
  observeWindow,
  type DesktopActionVerifyPlan,
  type DesktopActionVerifyPlanResolver,
  type ReadOnlyDesktopVerifyChannel,
} from './verifier/channel-observations';
export type {
  DesktopActionVerifyPlan,
  DesktopActionVerifyPlanResolver,
  ReadOnlyDesktopVerifyChannel,
} from './verifier/channel-observations';

/**
 * v7.10 Task 4：真实只读验证通道适配（windowList / browserObserve / browserRead）。
 * 约束：
 * - 仅绑定只读路由；类型层不暴露 click/type/focus/appLaunch/browser 写方法；
 * - 表单输入值不读取（隔离浏览器 observe 按隐私设计跳过 INPUT/TEXTAREA/SELECT 值），
 *   真实通道无法验证 inputValue 时返回 unknown 而非伪造成功；
 * - 通道不暴露完整 URL，仅支持 domainContains/urlHash 校验；urlContains 返回 unknown；
 * - 进程存在性以可见顶层窗口为只读证据（不调用进程枚举/终止能力）。
 */

export interface ChannelDesktopActionVerifierOptions {
  channel: ReadOnlyDesktopVerifyChannel;
  /** 服务端可信验证计划解析器；返回 null 视为未配置预期（unknown，不伪造 matched） */
  resolvePlan: DesktopActionVerifyPlanResolver;
  timeoutMs?: number;
}

export function createChannelDesktopActionVerifier(
  options: ChannelDesktopActionVerifierOptions,
): DesktopActionVerifier {
  return async (input: DesktopActionVerifierInput): Promise<DesktopActionVerification> => {
    let plan: DesktopActionVerifyPlan | null;
    try {
      plan = options.resolvePlan({
        actionRequest: input.actionRequest,
        normalizedArgs: input.normalizedArgs,
      });
    } catch {
      return { status: 'unknown', reasonCode: 'VERIFY_PLAN_ERROR' };
    }
    if (!plan || !Array.isArray(plan.expectations) || plan.expectations.length === 0) {
      return { status: 'unknown', reasonCode: 'EXPECTATION_MISSING' };
    }
    const kinds = new Set(plan.expectations.map((item) => item.kind));
    if (kinds.size !== 1) return { status: 'unknown', reasonCode: 'MIXED_OBSERVATION_KINDS' };
    const kind = plan.expectations[0]!.kind;
    if (kind === 'input') return { status: 'unknown', reasonCode: 'INPUT_VALUE_UNOBSERVABLE' };
    if (plan.expectations.some((item) => item.kind === 'web' && item.urlContains !== undefined)) {
      return { status: 'unknown', reasonCode: 'URL_PLAINTEXT_UNAVAILABLE' };
    }
    if (plan.expectations.some((item) => item.kind === 'web' && item.inputValue !== undefined)) {
      return { status: 'unknown', reasonCode: 'INPUT_VALUE_UNOBSERVABLE' };
    }
    const base = createReadOnlyDesktopActionVerifier({
      timeoutMs: options.timeoutMs,
      observe: async ({ now, signal }) => {
        let observation: PostActionObservation | null;
        if (kind === 'web') {
          observation = await observeWeb(options.channel, plan!, input.actionRequest, now, signal);
        } else if (kind === 'window') {
          observation = await observeWindow(options.channel, plan!, plan!.expectations, now, signal);
        } else {
          observation = await observeProcess(options.channel, plan!, plan!.expectations, now, signal);
        }
        return observation ? { expectations: plan!.expectations, observation } : null;
      },
    });
    return base(input);
  };
}
