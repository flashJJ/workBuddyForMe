import {
  normalizeDesktopAction,
  type DesktopActionToolName,
  type DesktopTrustedContext,
  type NormalizedDesktopAction,
} from '@wbfm/shared/schemas';
import { ToolArgError } from '../types';

/** v7.10 R1-5：core 桌面工具唯一参数规范化入口（默认值/严格校验/受信任字段均由 desktop-action 提供） */
export function normalizeToolAction(
  toolName: DesktopActionToolName,
  rawArgs: unknown,
  trustedContext?: DesktopTrustedContext,
): NormalizedDesktopAction {
  const result = normalizeDesktopAction(toolName, rawArgs, trustedContext);
  if (!result.ok) throw new ToolArgError(result.message);
  return result;
}
