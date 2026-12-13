/**
 * 入座序列：走近 → 转身对齐 → 入座 → 坐稳 → 起身。
 *
 * 纯逻辑：只消费观测（座面距离 / 走位是否结束 / 朝向是否收敛 / 坐姿权重），
 * 产出运行时命令；取消、超时与重试上限都在这里收口，便于无渲染回归。
 */

export type SeatSequencePhase = 'idle' | 'approach' | 'align' | 'sitting' | 'seated' | 'standing';

export type SeatSequenceCommandType = 'walk' | 'face' | 'sit' | 'stand' | 'halt';

export interface SeatSequenceCommand {
  type: SeatSequenceCommandType;
}

export interface SeatSequenceObservation {
  /** 座面到演员的水平距离（米）；座位无法解析时为 null */
  gapM: number | null;
  /** 舞台走位是否仍在推进 */
  walking: boolean;
  /** 入座朝向是否已收敛 */
  facingSettled: boolean;
  /** 坐姿权重 0..1 */
  seatWeight: number;
}

export interface SeatSequenceOptions {
  /** 允许直接入座的水平距离；也是走近重试的收敛阈值 */
  alignToleranceM?: number;
  approachTimeoutMs?: number;
  alignTimeoutMs?: number;
  sitTimeoutMs?: number;
  standTimeoutMs?: number;
  /** 走近/对齐最多发起几次走位（含首次） */
  maxWalkRounds?: number;
}

const DEFAULTS: Required<SeatSequenceOptions> = {
  alignToleranceM: 0.12,
  approachTimeoutMs: 6000,
  alignTimeoutMs: 1600,
  sitTimeoutMs: 1600,
  standTimeoutMs: 1400,
  maxWalkRounds: 3,
};

const SEATED_WEIGHT = 0.99;
const STOOD_WEIGHT = 0.01;

export class SeatSequence {
  private phase: SeatSequencePhase = 'idle';
  private enteredAt = 0;
  private walkRounds = 0;
  private failureReason: string | null = null;
  private readonly options: Required<SeatSequenceOptions>;

  constructor(options: SeatSequenceOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  get current(): SeatSequencePhase {
    return this.phase;
  }

  get active(): boolean {
    return this.phase !== 'idle';
  }

  get failure(): string | null {
    return this.failureReason;
  }

  get walks(): number {
    return this.walkRounds;
  }

  /** 开始序列；已在执行中返回空（调用方自行回报 busy） */
  start(now: number): SeatSequenceCommand[] {
    if (this.phase !== 'idle') return [];
    this.failureReason = null;
    this.walkRounds = 0;
    return this.enter('approach', now, { type: 'walk' });
  }

  update(now: number, observation: SeatSequenceObservation): SeatSequenceCommand[] {
    switch (this.phase) {
      case 'approach':
        return this.tickApproach(now, observation);
      case 'align':
        return this.tickAlign(now, observation);
      case 'sitting':
        return this.tickSitting(now, observation);
      case 'standing':
        return this.tickStanding(now, observation);
      default:
        return [];
    }
  }

  /** 外部打断：走近/对齐直接停；已入座先起身。 */
  cancel(now: number, reason: string): SeatSequenceCommand[] {
    if (this.phase === 'idle' || this.phase === 'standing') return [];
    this.failureReason = reason;
    if (this.phase === 'sitting' || this.phase === 'seated') {
      return this.enter('standing', now, { type: 'stand' });
    }
    this.phase = 'idle';
    return [{ type: 'halt' }];
  }

  /** 运行时销毁：不产出任何姿势命令，旧控制器不得在 dispose 后继续起身/走位。 */
  abort(reason = 'dispose'): void {
    this.phase = 'idle';
    this.failureReason = reason;
  }

  /** 运行时拒绝（座面校验失败 / 解析失败）时由适配器回报。 */
  reject(now: number, reason: string): SeatSequenceCommand[] {
    return this.fail(now, reason);
  }

  private tickApproach(now: number, observation: SeatSequenceObservation): SeatSequenceCommand[] {
    if (observation.gapM === null) return this.fail(now, 'seat-unresolved');
    if (observation.gapM <= this.options.alignToleranceM) {
      return this.enter('align', now, { type: 'face' });
    }
    if (observation.walking) {
      return now - this.enteredAt > this.options.approachTimeoutMs
        ? this.fail(now, 'approach-timeout')
        : [];
    }
    // 走完仍有距离：允许有限次重算；转身后方向变了也走这里
    if (this.walkRounds + 1 >= this.options.maxWalkRounds) return this.fail(now, 'approach-out-of-reach');
    this.walkRounds += 1;
    return this.enter('approach', now, { type: 'walk' });
  }

  private tickAlign(now: number, observation: SeatSequenceObservation): SeatSequenceCommand[] {
    if (!observation.facingSettled) {
      return now - this.enteredAt > this.options.alignTimeoutMs
        ? this.fail(now, 'align-timeout')
        : [];
    }
    if (observation.gapM === null) return this.fail(now, 'seat-unresolved');
    if (observation.gapM > this.options.alignToleranceM) {
      if (this.walkRounds + 1 >= this.options.maxWalkRounds) return this.fail(now, 'align-out-of-reach');
      this.walkRounds += 1;
      return this.enter('approach', now, { type: 'walk' });
    }
    return this.enter('sitting', now, { type: 'sit' });
  }

  private tickSitting(now: number, observation: SeatSequenceObservation): SeatSequenceCommand[] {
    if (observation.seatWeight >= SEATED_WEIGHT) return this.enter('seated', now);
    return now - this.enteredAt > this.options.sitTimeoutMs ? this.fail(now, 'sit-timeout') : [];
  }

  private tickStanding(now: number, observation: SeatSequenceObservation): SeatSequenceCommand[] {
    if (observation.seatWeight <= STOOD_WEIGHT || now - this.enteredAt > this.options.standTimeoutMs) {
      this.phase = 'idle';
    }
    return [];
  }

  private fail(now: number, reason: string): SeatSequenceCommand[] {
    this.failureReason = reason;
    if (this.phase === 'sitting' || this.phase === 'seated') {
      return this.enter('standing', now, { type: 'stand' });
    }
    this.phase = 'idle';
    return [{ type: 'halt' }];
  }

  private enter(
    phase: SeatSequencePhase,
    now: number,
    ...commands: SeatSequenceCommand[]
  ): SeatSequenceCommand[] {
    this.phase = phase;
    this.enteredAt = now;
    return commands;
  }
}
