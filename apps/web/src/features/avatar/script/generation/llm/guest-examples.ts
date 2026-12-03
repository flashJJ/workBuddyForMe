/**
 * v6.13 M3：客串生成示例（邻居借伞 / 同事送文件 / 快递员敲门）。
 *
 * 用途：
 * - 生成回归用例：三条示例都必须通过 `parseGeneratedScene` 的统一校验；
 * - 提示词/文档草稿参考：展示客串声明、cast 引用、入场退场时间窗与缩放 cue。
 *
 * 不进入模型上下文，避免提示词膨胀（原语目录仍由注册表自动生成）。
 */
export interface GuestSceneExample {
  name: string;
  payload: { story: unknown; scene: unknown };
}

export const GUEST_SCENE_EXAMPLES: readonly GuestSceneExample[] = [
  {
    name: '邻居借伞',
    payload: {
      story: { title: '借伞', theme: '雨天互助', tags: ['雨伞', '邻里'] },
      scene: {
        id: 'gen.umbrella-neighbor',
        schemaVersion: 2,
        triggers: ['touch::head::tap'],
        priority: 2,
        cooldownMs: 180_000,
        interrupt: 'all',
        cast: ['actor:xuetuan', 'guest:neighbor'],
        guests: [
          {
            id: 'neighbor',
            model: 'vrm:builtin:feibi',
            name: '邻居',
            entranceAt: 2000,
            exitAt: 78_000,
            scale: { from: 0.82, to: 1, durationMs: 600 },
          },
        ],
        beats: [
          { at: 0, cue: { kind: 'look', target: 'camera' } },
          { at: 2000, cue: { kind: 'expression', tag: 'joy', holdMs: 3000 } },
          { at: 6000, cue: { kind: 'line', pool: 'ambient' } },
          { at: 12_000, cue: { kind: 'motion', motion: 'motion.stance-sway' } },
          { at: 20_000, cue: { kind: 'line', pool: 'head-tap' } },
          { at: 28_000, cue: { kind: 'gesture', gesture: 'nod', intensity: 0.6 } },
          { at: 36_000, cue: { kind: 'prop', prop: 'umbrella', action: 'attach' } },
          { at: 44_000, cue: { kind: 'scale', to: 1.15, durationMs: 800 } },
          { at: 54_000, cue: { kind: 'line', pool: 'work-rest' } },
          { at: 64_000, cue: { kind: 'prop', prop: 'umbrella', action: 'detach' } },
          { at: 72_000, cue: { kind: 'scale', to: 1, durationMs: 800 } },
          { at: 86_000, cue: { kind: 'wait', ms: 2000 } },
        ],
      },
    },
  },
  {
    name: '同事送文件',
    payload: {
      story: { title: '送文件', theme: '协作补位', tags: ['文件', '同事'] },
      scene: {
        id: 'gen.letter-colleague',
        schemaVersion: 2,
        triggers: ['touch::body::tap'],
        priority: 2,
        cooldownMs: 180_000,
        interrupt: 'all',
        cast: ['actor:xuetuan', 'guest:colleague'],
        guests: [
          {
            id: 'colleague',
            model: 'vrm:builtin:rankaluli',
            name: '同事',
            entranceAt: 3000,
            exitAt: 70_000,
          },
        ],
        beats: [
          { at: 0, cue: { kind: 'look', target: 'camera' } },
          { at: 3000, cue: { kind: 'expression', tag: 'neutral', holdMs: 2000 } },
          { at: 8000, cue: { kind: 'line', pool: 'ambient' } },
          { at: 16_000, cue: { kind: 'scene', scene: 'scene.desk-work', action: 'show' } },
          { at: 24_000, cue: { kind: 'line', pool: 'head-tap' } },
          { at: 32_000, cue: { kind: 'prop', prop: 'letter', action: 'attach' } },
          { at: 40_000, cue: { kind: 'scale', to: 1.1, durationMs: 600 } },
          { at: 50_000, cue: { kind: 'line', pool: 'work-rest' } },
          { at: 58_000, cue: { kind: 'prop', prop: 'letter', action: 'detach' } },
          { at: 64_000, cue: { kind: 'scale', to: 1, durationMs: 600 } },
          { at: 68_000, cue: { kind: 'scene', scene: 'scene.desk-work', action: 'hide' } },
          { at: 84_000, cue: { kind: 'wait', ms: 2000 } },
        ],
      },
    },
  },
  {
    name: '快递员敲门',
    payload: {
      story: { title: '收快递', theme: '门铃惊喜', tags: ['快递', '签收'] },
      scene: {
        id: 'gen.parcel-courier',
        schemaVersion: 2,
        triggers: ['context::workStreak'],
        priority: 2,
        cooldownMs: 180_000,
        interrupt: 'all',
        cast: ['actor:xuetuan', 'guest:courier'],
        guests: [
          {
            id: 'courier',
            model: 'vrm:builtin:feibi',
            name: '快递员',
            entranceAt: 1000,
            exitAt: 82_000,
            scale: { from: 0.8, to: 1.05, durationMs: 500 },
          },
        ],
        beats: [
          { at: 0, cue: { kind: 'look', target: 'camera' } },
          { at: 1000, cue: { kind: 'expression', tag: 'surprise', holdMs: 2500 } },
          { at: 7000, cue: { kind: 'line', pool: 'ambient' } },
          { at: 15_000, cue: { kind: 'gesture', gesture: 'nod', intensity: 0.5 } },
          { at: 23_000, cue: { kind: 'line', pool: 'head-tap' } },
          { at: 31_000, cue: { kind: 'prop', prop: 'notebook', action: 'attach' } },
          { at: 39_000, cue: { kind: 'scale', to: 1.2, durationMs: 900 } },
          { at: 49_000, cue: { kind: 'line', pool: 'work-rest' } },
          { at: 57_000, cue: { kind: 'prop', prop: 'notebook', action: 'detach' } },
          { at: 65_000, cue: { kind: 'scale', to: 1, durationMs: 700 } },
          { at: 74_000, cue: { kind: 'expression', tag: 'joy', holdMs: 2000 } },
          { at: 90_000, cue: { kind: 'wait', ms: 2000 } },
        ],
      },
    },
  },
];
