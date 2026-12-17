import type { VRM } from '@pixiv/three-vrm';
import { DEFAULT_EXPRESSION, type ExpressionTag } from '../expression/expression-parser';
import { KkFaceDriver, resolveKkExpression, stripMouthMorphs, stripOpenMouthMorphs, type KkIntensity } from './kk';
import { BlinkSchedule } from '../performance/gesture';

/** three-vrm expressionManager preset 名；null = 不叠加任何预设（自然睁眼） */
const VRM_EXPRESSION_MAP: Record<ExpressionTag, string | null> = {
  joy: 'happy',
  sadness: 'sad',
  anger: 'angry',
  // neutral 不能映射到 relaxed：多数模型 relaxed 会半闭眼，待机会显得一直眯眼
  neutral: null,
  surprise: 'surprised',
  disgust: 'angry',
  fear: 'sad',
  smirk: 'surprised',
};

/** 会被本层整体清 0 的 preset 名（避免残留表情叠加） */
const PRESET_NAMES = ['happy', 'sad', 'angry', 'relaxed', 'surprised'] as const;

/** v6.18：表情/口型过渡时长（秒） */
const EXPRESSION_RAMP_SECONDS = 0.18;
const LIP_ATTACK_SECONDS = 0.08;
const LIP_RELEASE_SECONDS = 0.14;
/** 说话态但电平持续为 0 时停掉正弦兜底，避免“嘴一直张着” */
const SILENT_SPEAKING_LIMIT_MS = 1_500;
const VISEME_NAMES = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;

function approach(current: number, target: number, maxDelta: number): number {
  const diff = target - current;
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

/** 目标权重表按固定步长逼近；并集保证退场的 morph 也能平滑归零 */
function smoothWeights(
  current: ReadonlyMap<string, number>,
  target: ReadonlyMap<string, number>,
  maxDelta: number,
): ReadonlyMap<string, number> {
  const next = new Map<string, number>();
  for (const name of new Set([...current.keys(), ...target.keys()])) {
    const value = approach(current.get(name) ?? 0, target.get(name) ?? 0, maxDelta);
    if (value > 0.001) next.set(name, value);
  }
  return next;
}

/**
 * 表情 / 口型 / 眨眼协作者（由 VrmController 外迁）。
 *
 * 分工：baseExpression 是常驻表情，flashTag 是限时的临时表情（摸头/点击反馈），
 * 到期或交互收尾时回落到 baseExpression。口型与眨眼是每帧写 morph 的独立通道。
 */
export class VrmFaceLayer {
  private readonly vrm: VRM;
  /** KK 模型可用时走 118 morph 组合，否则退回 VRM 标准表情 */
  private readonly kk: KkFaceDriver;
  private kkKey = '';
  private kkWeights: ReadonlyMap<string, number> = new Map();
  /** 说话态只保留眼/眉，避免表情嘴型与口型叠加 */
  private kkSpeakingKey = '';
  private kkSpeakingWeights: ReadonlyMap<string, number> = new Map();
  private baseExpression: ExpressionTag = DEFAULT_EXPRESSION;
  private baseIntensity: KkIntensity = 2;
  private flashTag: ExpressionTag | null = null;
  private flashUntil = 0;
  private flashIntensity: KkIntensity = 2;

  private blinkProgress = 0;    // 当前眨眼进度 0..1，0=未在播
  private blinkDuration = 0.35; // 秒
  private blinkNextDelay = 0;   // 距下次眨眼剩余秒
  private blinkSpeaking = false;
  private blinkListening = false;
  private readonly blinkSchedule = new BlinkSchedule();
  private doubleBlinkAt: number | null = null;

  private lipLevel = 0;
  /** v3.0 P1：睡眠时强制闭眼、表情回到放松 */
  private sleeping = false;

  /** v6.18：当前值（逐帧逼近目标，避免表情/口型硬切） */
  private readonly presetWeights = new Map<string, number>();
  private kkCurrent: ReadonlyMap<string, number> = new Map();
  private lipCurrent = 0;
  private silentSpeakingMs = 0;

  constructor(vrm: VRM) {
    this.vrm = vrm;
    this.kk = new KkFaceDriver(vrm);
    this.resetVisemes();
  }

  /** 是否启用 KK 表情组合（118 morph）；false = 走 VRM 标准表情 */
  get usesKkExpressions(): boolean {
    return this.kk.available;
  }

  /** 设置常驻表情（有临时表情在闪时不打断它）；intensity 1 轻 / 2 中 / 3 强 */
  setExpression(tag: ExpressionTag, intensity: KkIntensity = 2): void {
    this.baseExpression = tag;
    this.baseIntensity = intensity;
    if (!this.flashTag) this.applyNow(tag, intensity);
  }

  /** 触发限时临时表情（到 durationMs 后自动回到常驻表情） */
  flashExpression(tag: ExpressionTag, durationMs: number, intensity: KkIntensity = 2): void {
    this.flashTag = tag;
    this.flashUntil = performance.now() + durationMs;
    this.flashIntensity = intensity;
    this.applyNow(tag, intensity);
  }

  /** 三段式收尾时强制取消临时表情，让角色回 idle */
  clearFlash(): void {
    this.flashTag = null;
    this.flashUntil = 0;
    this.applyNow(this.baseExpression, this.baseIntensity);
  }

  setLipLevel(level: number): void {
    this.lipLevel = level;
  }

  /** U2-2：逐帧审计读取实际写入的口型值；不是 speech ID。 */
  get lipDebug(): { speaking: boolean; level: number } {
    return { speaking: this.blinkSpeaking, level: Number(this.lipCurrent.toFixed(4)) };
  }

  /** v3.0 P1：睡眠（闭眼 + 放松表情）；唤醒后恢复常驻表情与随机眨眼 */
  setSleeping(sleeping: boolean): void {
    this.sleeping = sleeping;
    if (sleeping) this.resetVisemes();
    else {
      this.scheduleNextBlink();
      this.clearBlinkWeights();
      this.applyNow(
        this.flashTag ?? this.baseExpression,
        this.flashTag ? this.flashIntensity : this.baseIntensity,
      );
    }
  }

  /** 临时表情到期检查（每帧 Step 3） */
  checkFlashExpiry(): void {
    if (!this.flashTag) return;
    if (performance.now() > this.flashUntil) this.clearFlash();
  }

  /** morph 表情层（每帧 Step 7）：睡眠优先放松，其次临时表情，最后常驻表情 */
  applyExpressionLayer(speaking = false, dt = 1 / 60, stageMode = false): void {
    const tag = this.sleeping ? 'neutral' : this.flashTag ?? this.baseExpression;
    const intensity = this.flashTag && !this.sleeping ? this.flashIntensity : this.baseIntensity;
    this.applyNow(tag, intensity, speaking, dt, stageMode);
  }

  /** 口型 aa（每帧 Step 8） */
  applyLipSync(speaking: boolean, getLevel: () => number, dt = 1 / 60): void {
    const em = this.vrm.expressionManager;
    if (!em) return;
    // 以真实播放电平为主；speaking 是主闸门，电平只决定幅度。
    // 电平残留/状态滞后时，非说话态必须在 release 时长内闭回 0。
    const level = Math.min(1, getLevel() * 3.2);
    if (speaking) {
      this.silentSpeakingMs = level < 0.02 ? this.silentSpeakingMs + dt * 1000 : 0;
    } else {
      this.silentSpeakingMs = 0;
    }
    // 电平缺失但仍标记说话时用低频开合兜底；持续无声 1.5s 后停掉，避免嘴一直张着
    const fallback =
      speaking && this.silentSpeakingMs < SILENT_SPEAKING_LIMIT_MS
        ? 0.18 + 0.12 * Math.sin(performance.now() / 90)
        : 0;
    const target = speaking ? Math.min(1, Math.max(level, fallback)) : 0;
    this.blinkSpeaking = speaking;
    const duration = target > this.lipCurrent ? LIP_ATTACK_SECONDS : LIP_RELEASE_SECONDS;
    this.lipCurrent = approach(this.lipCurrent, target, dt / duration);
    try { em.setValue('aa', this.lipCurrent); } catch { /* aa morph 可能不存在 */ }
  }

  /** 程序化眨眼（每帧 Step 9） */
  applyBlink(dt: number, listening = false): void {
    const em = this.vrm.expressionManager;
    if (!em) return;
    this.blinkListening = listening;
    if (this.sleeping) {
      try {
        em.setValue('blink', 1);
        em.setValue('winkLeft', 0);
        em.setValue('winkRight', 0);
      } catch { /* morph 可能不存在 */ }
      return;
    }

    if (this.blinkProgress > 0) {
      // 眨眼进行中：0 → 峰值 → 0（sin 半波）
      this.blinkProgress -= dt / this.blinkDuration;
      if (this.blinkProgress <= 0) {
        this.blinkProgress = 0;
        this.blinkNextDelay = this.blinkSchedule.nextDelaySeconds(this.blinkSpeaking, this.blinkListening);
        const doubleBlink = this.blinkSchedule.nextDoubleBlink();
        this.doubleBlinkAt = doubleBlink ? performance.now() + doubleBlink.delayMs : null;
      }
      const envelope = Math.sin((1 - this.blinkProgress) * Math.PI);
      try {
        em.setValue('blink', envelope);
        em.setValue('winkLeft', envelope * 0.8);
        em.setValue('winkRight', envelope * 0.8);
      } catch { /* morph 可能不存在 */ }
    } else {
      if (this.doubleBlinkAt != null && performance.now() >= this.doubleBlinkAt) {
        this.doubleBlinkAt = null;
        this.triggerBlink();
        return;
      }
      this.blinkNextDelay -= dt;
      if (this.blinkNextDelay <= 0) this.triggerBlink();
    }
  }

  triggerBlink(): void {
    this.blinkProgress = 1;
  }

  private clearBlinkWeights(): void {
    const em = this.vrm.expressionManager;
    if (!em) return;
    try {
      em.setValue('blink', 0);
      em.setValue('winkLeft', 0);
      em.setValue('winkRight', 0);
    } catch { /* morph 可能不存在 */ }
  }

  /** 重置随机眨眼计时（唤醒后重新开始 2–6s 周期） */
  private scheduleNextBlink(): void {
    this.blinkProgress = 0;
    this.doubleBlinkAt = null;
    this.blinkNextDelay = this.blinkSchedule.nextDelaySeconds(this.blinkSpeaking, this.blinkListening);
  }

  /** 写表情：KK 模型走 118 morph 组合，其余模型退回 VRM 标准预设 */
  private applyNow(tag: ExpressionTag, intensity: KkIntensity, speaking = false, dt = 1 / 60, stageMode = false): void {
    const maxDelta = dt / EXPRESSION_RAMP_SECONDS;
    if (this.kk.available) {
      const key = `${tag}:${intensity}`;
      if (key !== this.kkKey) {
        this.kkKey = key;
        this.kkWeights = resolveKkExpression(tag, intensity);
        this.kkSpeakingKey = '';
      }
      if (speaking && this.kkSpeakingKey !== this.kkKey) {
        this.kkSpeakingKey = this.kkKey;
        this.kkSpeakingWeights = stripMouthMorphs(this.kkWeights);
      }
      const target = speaking
        ? this.kkSpeakingWeights
        : stageMode ? stripOpenMouthMorphs(this.kkWeights) : this.kkWeights;
      this.kkCurrent = smoothWeights(this.kkCurrent, target, maxDelta);
      this.kk.apply(this.kkCurrent);
      return;
    }
    const em = this.vrm.expressionManager;
    if (!em) return;
    const preset = VRM_EXPRESSION_MAP[tag] ?? null;
    // 先把所有 preset 平滑逼近目标：退场表情淡出、入场表情淡入，避免硬切
    for (const name of PRESET_NAMES) {
      const target = name === preset ? 1 : 0;
      const value = approach(this.presetWeights.get(name) ?? 0, target, maxDelta);
      this.presetWeights.set(name, value);
      try { em.setValue(name, value); } catch { /* preset 可能不存在 */ }
    }
  }

  /** 初始化/睡眠/切会话：显式关闭所有口型，避免残留的 aa 让嘴一直张着 */
  private resetVisemes(): void {
    this.lipCurrent = 0;
    this.silentSpeakingMs = 0;
    const em = this.vrm.expressionManager;
    if (!em) return;
    for (const name of VISEME_NAMES) {
      try { em.setValue(name, 0); } catch { /* 模型可能没有该 viseme */ }
    }
  }
}
