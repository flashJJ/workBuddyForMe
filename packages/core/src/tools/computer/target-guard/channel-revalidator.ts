import type { SpatialTargetRegistry } from '@wbfm/shared/schemas';
import type { ComputerChannelClient } from '../../../computer/channel-client';
import type { DesktopTargetRevalidator } from '../../guard/desktop-execution-authorizer';
import { createChannelTargetReobservePorts } from './target-reobserve';
import {
  createDesktopActionTargetRevalidator,
  type DesktopActionTargetRevalidatorOptions,
} from './target-revalidator';

/** 真实只读控制通道切片：类型层不暴露 focus/click/type/appLaunch/浏览器写路由。 */
export type ReadOnlyDesktopTargetChannel = Pick<
  ComputerChannelClient,
  'windowList' | 'uiaList' | 'browserObserve' | 'displaysList'
>;

export interface ChannelDesktopActionTargetRevalidatorInput {
  channel: ReadOnlyDesktopTargetChannel;
  registry?: Pick<SpatialTargetRegistry, 'get' | 'list'> | null;
  resolveTarget?: DesktopActionTargetRevalidatorOptions['resolveTarget'];
  ttlMs?: number;
}

/**
 * v7.10 Task 4：把 Task 3 只读复核端口绑到真实控制通道只读方法。
 * 只调用 windowList / uiaList / browserObserve / displaysList；不写 registry、不激活、不点击、不输入。
 * registry 缺失或目标未登记时仍由 Task 3 revalidator fail-closed（TARGET_EXPIRED/GENERATION_MISMATCH）。
 */
export function createChannelDesktopActionTargetRevalidator(
  input: ChannelDesktopActionTargetRevalidatorInput,
): DesktopTargetRevalidator {
  const ports = createChannelTargetReobservePorts(input.channel);
  return createDesktopActionTargetRevalidator({
    ...(input.registry ? { registry: input.registry } : {}),
    ...(input.resolveTarget ? { resolveTarget: input.resolveTarget } : {}),
    reobserve: ports,
    getDisplays: () => input.channel.displaysList(),
    ...(input.ttlMs !== undefined ? { ttlMs: input.ttlMs } : {}),
  });
}
