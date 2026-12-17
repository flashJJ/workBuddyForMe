/**
 * U2-2c：child/root 到已知资源 ID 的只读关联。
 * 逐帧样本见 VRM directiveFrames（按 requestKey 对齐）；completion 才是完成回执。
 */
import { stepIntentId } from '../directive-ids';
import type { MotionCompletionReceipt } from '../../contracts/pet-directive-outcome';

export type DirectiveResourceKind = 'vrma' | 'procedural' | 'prop' | 'root' | 'lip';
/** execute Promise 的阶段；execute-settled 不等于循环动画播放完成。 */
export type VrmaResourcePhase = 'requested' | 'execute-settled';

export interface DirectiveResourceLink {
  /** sequence step index；root 单步为 -1，activityId 仍为 root。 */
  index: number;
  activityId: string;
  /** 与 action Intent 对齐的稳定 ID，供 frame/clip/lip 样本关联回 intent。 */
  intentId?: string;
  kind: DirectiveResourceKind;
  assetId?: string;
  requestKey?: string;
  phase?: VrmaResourcePhase;
  /** U2-2：VRMA/程序化统一完成回执；started/loop-started 表示已受理但未自然结束。 */
  completion?: MotionCompletionReceipt;
  propId?: string;
  action?: string;
  moveRevision?: number;
  seatRevision?: number;
  observedStartFrameId?: number | null;
  observedEndFrameId?: number | null;
  /** 全局说话电平没有 speech/clip ID，不能按 child 伪造 lip 关联。 */
  lipAssociation: 'unavailable-without-speech-id';
}

const MAX_LINKS = 64;

export class DirectiveResourceLinks {
  private readonly items: DirectiveResourceLink[] = [];

  constructor(
    private readonly rootActivityId: string,
    private readonly frameId: () => number | null | undefined,
    private readonly rootIntentId?: string,
  ) {}

  start(index: number | null, kind: DirectiveResourceKind): DirectiveResourceLink {
    const link: DirectiveResourceLink = {
      index: index ?? -1,
      activityId: index === null ? this.rootActivityId : stepIntentId(this.rootActivityId, index),
      ...(this.rootIntentId ? { intentId: stepIntentId(this.rootIntentId, index ?? 0) } : {}),
      kind,
      observedStartFrameId: this.frameId() ?? null,
      observedEndFrameId: null,
      lipAssociation: 'unavailable-without-speech-id',
    };
    this.items.push(link);
    if (this.items.length > MAX_LINKS) this.items.shift();
    return link;
  }

  finish(link: DirectiveResourceLink): void {
    if (!this.items.includes(link)) return;
    const endFrame = this.frameId();
    link.observedEndFrameId = endFrame ?? null;
  }

  snapshot(): DirectiveResourceLink[] {
    return this.items.map((item) => ({
      ...item,
      ...(item.completion ? { completion: { ...item.completion } } : {}),
    }));
  }
}
