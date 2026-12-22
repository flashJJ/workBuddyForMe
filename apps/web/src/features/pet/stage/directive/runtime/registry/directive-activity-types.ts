/** pet directive 活动类型（从 pet-directive-registry.ts 外提，守 260 行预警） */
import type { PerformanceIntent, PetDirectiveChannel } from '@wbfm/shared/schemas';
import type { PetSequenceHandle, PetSequenceStepEvent } from '../../sequence';
import type { DirectiveActivityTree } from '../tree/activity-tree';
import type { DirectiveResourceLinks } from '../tree/resource-links';

export interface DirectiveActivityResult {
  status: 'completed' | 'rejected' | 'aborted';
  reason?: string;
  finishedAt: number;
}

export interface DirectiveActivity {
  /** 调用方原始 requestId，跨 attempt 稳定。 */
  requestId: string;
  /** 主进程本次投递 ID；取消和回执按它精确匹配。 */
  wireRequestId: string;
  intentId: string;
  activityId: string;
  owner: string;
  /** 执行时的 VRM/Live2D 控制器身份；热换模型后不得操作新实例。 */
  controller: object | null;
  abortController: AbortController;
  generation: number;
  serial: number;
  channels: readonly PetDirectiveChannel[];
  motionIds: Set<string>;
  /** 实际开始加载/播放的 vrma request key；与资产 ID 分离，防旧活动停新播放。 */
  vrmaRequestKeys: Set<string>;
  /** 其中 command.loop=true 的 key；活动 settled 后仍需可精确停止。 */
  vrmaLoopRequestKeys: Set<string>;
  poseIds: Set<string>;
  moves: number;
  /** 静态展开的单步 Intent；不是独立 activity，也不改变 root 冲突/取消边界。 */
  actionIntents: PerformanceIntent[];
  /** 本活动发起的普通 move revision；取消时精确停止，不影响座椅 approach。 */
  moveRevisions: number[];
  seat: boolean;
  /** sit 已成功受理；失败/仅 stand 不应阻止前序普通 move 停止。 */
  seatStarted: boolean;
  /** sit 受理时捕获的座椅序列版本；旧活动只能清理这个版本。 */
  seatRevision: number | null;
  handle: PetSequenceHandle | null;
  /** sequence 步骤的本地 child 注册；不是全局 activity/IPC 注册表。 */
  children: DirectiveActivityTree | null;
  /** U2-2c：资源 ID 只读关联；不参与取消、claim 或回执。 */
  resources: DirectiveResourceLinks | null;
  cancelled: boolean;
  cancelReason: 'cancelled' | 'quiet' | 'sleeping' | 'dnd';
  cancelDetail: string;
  settled: boolean;
  startedAt: number;
  steps: PetSequenceStepEvent[];
  result: DirectiveActivityResult | null;
  traceClosed: boolean;
  /** 提前被新 attempt/卸载释放的旧活动：迟到执行不得进入 recent。 */
  traceDiscarded: boolean;
}
