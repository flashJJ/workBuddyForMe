/**
 * v6.3 M1/M2：单步表演指令 → 桌宠控制器调用（纯逻辑，可单测）。
 *
 * M1 处理 say / expression / motion / pose；M2 增加 prop / move / camera / lighting。
 * 失败一律返回可读原因，供回执直接透出；sequence 由 `sequence.ts` 负责编排。
 */
import {
  isWithinWalkable,
  type PetPerformanceAction,
  type StagePoint,
} from '@wbfm/shared/schemas';
import { planPetPropAction } from './prop-plan';
import { executeSeatDirective } from './seat-directive';
import { executeMotionDirective } from './motion/execute-motion';
import type { PetDirectiveOutcome } from './contracts/pet-directive-outcome';
export type {
  MotionBackend,
  MotionCompletionReceipt,
  MotionCompletionState,
  PetDirectiveDegradation,
  PetDirectiveOutcome,
} from './contracts/pet-directive-outcome';
import { clampToPetWalkable, petSlotToPoint } from './stage-points';
import type {
  PetDirectiveController,
  PetDirectiveEnv,
} from './contracts/pet-directive-contracts';

export type {
  PetDirectiveController,
  PetDirectiveEnv,
  PetPropPlanBridge,
  PetStageBridge,
} from './contracts/pet-directive-contracts';

const SAY_MS_PER_CHAR = 120;
const SAY_MIN_MS = 1_000;
const SAY_MAX_MS = 15_000;
const DEFAULT_EXPRESSION_FLASH_MS = 1_200;
const DEFAULT_POSE_HOLD_MS = 2_400;
/** say 附带表情时最多闪这么久，避免整句都挂着同一个表情 */
const SAY_EXPRESSION_MS = 3_000;

/** say 展示时长：显式优先，否则按字数估算并夹在 1–15s */
export function sayDurationMs(text: string, explicit?: number): number {
  if (explicit !== undefined) return explicit;
  return Math.min(SAY_MAX_MS, Math.max(SAY_MIN_MS, text.length * SAY_MS_PER_CHAR));
}

function intensityLevel(intensity: number | undefined): 1 | 2 | 3 {
  if (intensity === undefined) return 2;
  if (intensity < 0.34) return 1;
  if (intensity < 0.67) return 2;
  return 3;
}

function unsupported(detail: string): PetDirectiveOutcome {
  return { ok: false, reason: 'unsupported_avatar', detail };
}

function propCancelled(): PetDirectiveOutcome {
  return { ok: false, reason: 'cancelled', detail: '表演已取消', status: 'aborted' };
}

async function executeProp(
  command: Extract<PetPerformanceAction, { kind: 'prop' }>,
  env: PetDirectiveEnv,
): Promise<PetDirectiveOutcome> {
  if (command.action === 'sit' || command.action === 'stand') {
    return executeSeatDirective(
      { action: command.action, prop: command.prop }, env.controller, env.isCancelled, env.onSitStarted,
    );
  }
  const controller = env.controller;
  if (!controller?.attachProp || (!controller.syncStageScene && !controller.syncStageProps)) {
    return unsupported('当前形象不支持道具指令');
  }
  if (!env.propPlan) return unsupported('道具舞台计划未接线');
  const planned = planPetPropAction(command, env.propPlan.get(), {
    current: controller.stageMove,
  });
  if (!planned.ok) return { ok: false, reason: planned.reason, detail: planned.detail };

  if (planned.hand === 'attach') {
    const attached = env.signal
      ? await controller.attachProp(command.prop, true, env.signal)
      : await controller.attachProp(command.prop, true);
    if (!attached) return unsupported(`道具 ${command.prop} 挂载失败`);
  } else if (planned.hand === 'detach') {
    await controller.attachProp(command.prop, false);
  }
  if (env.isCancelled?.()) return propCancelled();
  if (command.action === 'hide') {
    await controller.showProp?.(command.prop, false);
    if (env.isCancelled?.()) return propCancelled();
  }
  if (command.action === 'use') {
    if (!controller.useProp) return unsupported('当前形象不支持道具使用');
    const attached = env.signal
      ? await controller.attachProp(command.prop, true, env.signal)
      : await controller.attachProp(command.prop, true);
    if (env.isCancelled?.()) return propCancelled();
    if (!attached || !controller.useProp(command.prop)) {
      return unsupported(`道具 ${command.prop} 没有可用动作`);
    }
  }
  // 取消事件与同步提交之间没有 await；此处检查通过后，旧活动不能再覆盖
  // 已由新 attempt 提交的计划。
  if (env.isCancelled?.()) return propCancelled();
  env.propPlan.commit(planned.plan);
  return { ok: true };
}

function executeMove(
  command: Extract<PetPerformanceAction, { kind: 'move' }>,
  controller: PetDirectiveController,
  env: PetDirectiveEnv,
): PetDirectiveOutcome {
  if (!controller.moveStageTo) return unsupported('当前形象不支持走位指令');
  const current = controller.stageMove ?? { x: 0, z: 0 };
  let target: StagePoint;
  if ('slot' in command.to) {
    const point = petSlotToPoint(command.to.slot);
    if (!point) {
      return { ok: false, reason: 'unknown_capability', detail: `未知槽位 ${command.to.slot}` };
    }
    target = point;
  } else if ('near' in command.to) {
    // 单角色没有对手坐标：保持原位，只应用朝向
    target = { ...current };
  } else {
    const requested = { x: command.to.x, z: command.to.z };
    if (!isWithinWalkable(requested)) {
      return unsupported(`走位目标越界 (${requested.x}, ${requested.z})`);
    }
    // 舞台内坐标合法，但单窗可视范围更窄：夹进画面，避免走出桌宠窗口
    target = clampToPetWalkable(requested);
  }
  controller.moveStageTo(target, { durationMs: command.durationMs });
  // moveTo 同步递增 revision；读取发生在调用之后，非法/未执行移动不会被登记。
  env.onMoveStarted?.(controller.moveRevision?.() ?? null);
  if (command.facing === 'camera') controller.setStageFacing?.(0);
  else if (command.facing) controller.setStageFacing?.(command.facing.angle);
  return { ok: true };
}

export async function executePetDirective(
  command: PetPerformanceAction,
  env: PetDirectiveEnv,
): Promise<PetDirectiveOutcome> {
  const controller = env.controller;
  switch (command.kind) {
    case 'say': {
      const duration = sayDurationMs(command.text, command.durationMs);
      env.showLine(command.text, duration);
      if (command.expression) {
        controller?.flashExpression?.(
          command.expression,
          Math.min(duration, SAY_EXPRESSION_MS),
          2,
        );
      }
      return { ok: true };
    }
    case 'expression':
      if (!controller?.flashExpression) return unsupported('当前形象不支持表情指令');
      controller.flashExpression(
        command.tag,
        command.holdMs ?? DEFAULT_EXPRESSION_FLASH_MS,
        intensityLevel(command.intensity),
      );
      return { ok: true };
    case 'motion':
      return executeMotionDirective(command, env);
    case 'pose': {
      if (!controller?.playPose) return unsupported('当前形象不支持姿势指令');
      const played = controller.playPose(command.id, command.holdMs ?? DEFAULT_POSE_HOLD_MS);
      return played ? { ok: true } : unsupported(`姿势 ${command.id} 播放失败`);
    }
    case 'prop':
      return executeProp(command, env);
    case 'move':
      if (!controller) return unsupported('当前形象不支持走位指令');
      return executeMove(command, controller, env);
    case 'camera':
      if (!env.stage) return unsupported('当前形象不支持镜头指令');
      env.stage.setCameraPreset(command.preset);
      return { ok: true };
    case 'lighting':
      if (!env.stage) return unsupported('当前形象不支持灯光指令');
      env.stage.setLightingPreset(command.preset);
      return { ok: true };
    default:
      return unsupported('指令类型不受支持');
  }
}
