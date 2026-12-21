/**
 * v6.3 M1：桌宠表演指令通道（主窗 → 主进程 → 桌宠窗）。
 *
 * 主窗 invoke `pet:directive`；主进程转发 `pet:directive-request` 给桌宠窗；
 * 桌宠窗执行后回 `pet:directive-receipt`，主进程按 requestId 配对。
 * preload 在 sandbox 下不能 import 运行时符号，通道名需与这里保持字面一致。
 */
import {
  estimatePerformanceActionMs,
  sequenceDirectiveDurationMs,
  type PetPerformanceCommand,
} from '../schemas/pet/performance';
import { PET_PERFORMANCE_MAX_SEQUENCE_MS } from '../schemas/pet/performance/constants';

export const PET_DIRECTIVE_CHANNEL = 'pet:directive';
export const PET_DIRECTIVE_REQUEST_CHANNEL = 'pet:directive-request';
export const PET_DIRECTIVE_RECEIPT_CHANNEL = 'pet:directive-receipt';
/** v6.3 M3b：主进程 → 桌宠窗，中断当前 sequence（导演台「停止」） */
export const PET_DIRECTIVE_CANCEL_CHANNEL = 'pet:directive-cancel';
/** 桌宠渲染层完成 onDirective 订阅后 → 主进程；仅当前 pet webContents 有效。 */
export const PET_DIRECTIVE_READY_CHANNEL = 'pet:directive-ready';
/** 桌宠当前模型 rig 上报；仅接受 vrm0/vrm1/live2d/null。 */
export const PET_RIG_REPORT_CHANNEL = 'pet:rig-report';
/** 主窗只读查询当前 rig；不依赖 Pet MCP/HTTP 端点是否启用。 */
export const PET_RIG_QUERY_CHANNEL = 'pet:get-rig';
/** 单步请求-响应超时：v7.13 放大到 60s（say 最长 30s，留 30s 余量） */
export const PET_DIRECTIVE_TIMEOUT_MS = 60_000;
/** v6.3 M2：按命令估算时长后追加的余量（v7.13 起 sequence 可达 120s） */
export const PET_DIRECTIVE_TIMEOUT_MARGIN_MS = 5_000;
/** 控制通道 HTTP 单次 perform 的上限（含序列总时长与余量） */
export const PET_PERFORM_REQUEST_TIMEOUT_MS =
  PET_PERFORMANCE_MAX_SEQUENCE_MS + PET_DIRECTIVE_TIMEOUT_MARGIN_MS;

/**
 * 主进程等待回执的超时：sequence 按时间轴总长，单步按动作估算；
 * 场戏尚无运行时估算，沿用单步基线。
 */
function isExplicitVrma(command: PetPerformanceCommand): boolean {
  return command.kind === 'motion' && command.loop !== true &&
    (command.id.startsWith('vrma:') || command.id.startsWith('motion:'));
}

export function directiveTimeoutMs(command: PetPerformanceCommand): number {
  if (command.kind === 'sequence') {
    // 显式 totalMs 可用于预算收敛，但不能把长动作的真实等待截短：
    // 入座等异步步骤按 atMs + 估算时长兜底，避免主进程先于渲染层回超时。
    const estimatedEnd = Math.max(
      0,
      ...command.items.map((item) => item.atMs + (
        isExplicitVrma(item.directive)
          ? PET_PERFORMANCE_MAX_SEQUENCE_MS
          : estimatePerformanceActionMs(item.directive)
      )),
    );
    const timelineMs = Math.max(sequenceDirectiveDurationMs(command), estimatedEnd);
    return timelineMs + PET_DIRECTIVE_TIMEOUT_MARGIN_MS;
  }
  if (command.kind === 'scene') return PET_DIRECTIVE_TIMEOUT_MS;
  if (isExplicitVrma(command)) return PET_PERFORMANCE_MAX_SEQUENCE_MS + PET_DIRECTIVE_TIMEOUT_MARGIN_MS;
  return estimatePerformanceActionMs(command) + PET_DIRECTIVE_TIMEOUT_MARGIN_MS;
}
