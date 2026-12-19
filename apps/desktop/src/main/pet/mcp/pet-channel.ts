/**
 * v5.7 Pet MCP 桌面侧命令处理：白名单动作 → PetManager。
 *
 * 只允许开关桌宠、说话、播动作、舒适参数与换模型；presence/隐私/键入开关
 * 不在协议内（schema 已拒绝）。桌宠未开时说话/播动作返回 409。
 */
import {
  PET_ATTENTION_TTL_DEFAULT_MS,
  type PetCommandRequest,
  type PetCommandResponse,
  type PetPerformanceReceipt,
  type PetStatusResponse,
} from '@wbfm/shared/schemas';
import { PET_QUICK_ACTIONS, type PetQuickAction } from '@wbfm/shared/pet';
import { appendPetAudit, type PetAuditEntry } from './pet-audit';

export interface PetCommandTarget {
  isOpen(): boolean;
  readonly modelId: string;
  open(modelId?: string): Promise<boolean>;
  close(): Promise<void>;
  /** 外部关闭：不抢主窗焦点、不记为「用户主动关闭」 */
  closeExternal(): Promise<void>;
  showSubtitle(text: string): void;
  sendQuickAction(action: PetQuickAction): void;
  reportComfort(raw: unknown): void;
  /** v6.3 M3：表演指令（请求-响应；与主窗共用同一中继） */
  performDirective(raw: unknown): Promise<PetPerformanceReceipt>;
  /** v6.3 M3b：停止当前表演（无进行中指令时为空操作） */
  cancelDirective(): boolean;
  /** v7.7 Task 5：外部注意力目标（产品调用方经此写主进程通道）。 */
  setExternalAttentionTarget(raw: unknown): boolean;
  clearExternalAttentionTarget(): void;
  /** v7.9 Task 5：目标接近请求（set/clear；只走既有宠物移动，不扩大桌面写权限）。 */
  setApproachTarget(raw: unknown): boolean;
  getStatus(): PetStatusResponse;
}

export interface PetChannelHandlers {
  petStatus(): Promise<PetStatusResponse>;
  petCommand(args: PetCommandRequest): Promise<PetCommandResponse>;
}

export class PetChannelError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PetChannelError';
  }
}

function closeError(): never {
  throw new PetChannelError(409, 'pet_closed', '桌宠当前未打开');
}

export function createPetChannelHandlers(deps: {
  getManager: () => PetCommandTarget | null;
  auditDir: string;
  now?: () => number;
  audit?: (logDir: string, entry: PetAuditEntry) => void;
  /** v7.10 Task 5：pet 停止命令与本地 stop epoch 对齐（input 队列/写守卫同一代际） */
  onLocalStop?: (reason: string) => void;
}): PetChannelHandlers {
  const now = deps.now ?? Date.now;
  const audit = deps.audit ?? appendPetAudit;
  const attentionGenerations = new Map<string, number>();

  function manager(): PetCommandTarget {
    const target = deps.getManager();
    if (!target) throw new PetChannelError(503, 'pet_unavailable', '桌宠管理器未就绪');
    return target;
  }

  async function run(action: PetCommandRequest): Promise<PetCommandResponse> {
    const started = now();
    const tool = `pet_${action.action}`;
    try {
      const target = manager();
      let receipt: PetPerformanceReceipt | undefined;
      switch (action.action) {
        case 'open':
          await target.open(action.modelId);
          break;
        case 'close':
          await target.closeExternal();
          break;
        case 'say':
          if (!target.isOpen()) closeError();
          target.showSubtitle(action.text);
          break;
        case 'play':
          if (!target.isOpen()) closeError();
          if (!(PET_QUICK_ACTIONS as readonly string[]).includes(action.quickAction)) {
            throw new PetChannelError(422, 'invalid_args', '动作不在白名单内');
          }
          target.sendQuickAction(action.quickAction);
          break;
        case 'comfort':
          target.reportComfort({
            ...(action.scale !== undefined ? { scale: action.scale } : {}),
            ...(action.opacity !== undefined ? { opacity: action.opacity } : {}),
            ...(action.quiet !== undefined ? { quiet: action.quiet } : {}),
          });
          break;
        case 'model':
          await target.open(action.modelId);
          break;
        case 'perform':
          if (!target.isOpen()) closeError();
          receipt = await target.performDirective({
            requestId: `mcp-${started}-${Math.random().toString(36).slice(2, 8)}`,
            command: action.command,
          });
          break;
        case 'stop':
          // v7.10 Task 5：即使桌宠未打开也推进本地 stop epoch（停止队列输入，与任务停止同一代际）
          deps.onLocalStop?.('pet_stop_command');
          if (!target.isOpen()) closeError();
          target.cancelDirective();
          break;
        case 'attention': {
          if (!target.isOpen()) closeError();
          if (action.target.action === 'clear') {
            target.clearExternalAttentionTarget();
            break;
          }
          const source = action.source ?? 'task';
          const generation = (attentionGenerations.get(source) ?? 0) + 1;
          attentionGenerations.set(source, generation);
          const accepted = target.setExternalAttentionTarget({
            kind: 'yaw', source, attentionId: `mcp-attention-${source}-${generation}`,
            generation, yaw: action.target.yaw, observedAt: started,
            expiresAt: started + (action.target.ttlMs ?? PET_ATTENTION_TTL_DEFAULT_MS),
          });
          if (!accepted) {
            throw new PetChannelError(422, 'attention_rejected', '外部注意力目标被拒绝');
          }
          break;
        }
        case 'approach': {
          if (!target.isOpen()) closeError();
          if (!target.setApproachTarget(action.target)) {
            throw new PetChannelError(422, 'approach_rejected', '接近请求被拒绝');
          }
          break;
        }
      }
      const status = target.getStatus();
      audit(deps.auditDir, {
        at: new Date(started).toISOString(),
        tool,
        ok: true,
        durationMs: Math.max(0, now() - started),
      });
      return {
        ok: true,
        open: status.open,
        modelId: status.modelId,
        ...(receipt ? { receipt } : {}),
      };
    } catch (error) {
      audit(deps.auditDir, {
        at: new Date(started).toISOString(),
        tool,
        ok: false,
        durationMs: Math.max(0, now() - started),
      });
      throw error;
    }
  }

  return {
    async petStatus() {
      return manager().getStatus();
    },
    petCommand: run,
  };
}
