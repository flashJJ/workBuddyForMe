import { describe, expect, it } from 'vitest';
import { PROPS, PROP_IDS } from './prop-manifest';

describe('道具 manifest（S2/S4）', () => {
  it('手持与场景道具均已登记', () => {
    expect(PROP_IDS).toEqual([
      'teacup',
      'bowl',
      'book',
      'phone',
      'flower',
      'pen',
      'guitar',
      'microphone',
      'mug',
      'bottle',
      'umbrella',
      'fan',
      'notebook',
      'letter',
      'table',
      'cushion',
      'lamp',
      'stool',
      'desk',
      'laptop',
      'papers',
      'chair',
      'sofa',
      'bookshelf',
      'whiteboard',
      'plant',
      'rug',
      'projector-screen',
    ]);
    expect(PROPS.teacup?.animation).toBe('pour');
    expect(PROPS.book?.animation).toBe('flip');
    expect(PROPS.pen?.animation).toBe('write');
    expect(PROPS.guitar?.animation).toBe('strum');
    expect(PROPS.microphone?.animation).toBe('raise');
    expect(PROPS.table?.animation).toBeUndefined();
    expect(PROPS.phone?.kind).toBe('hand');
    expect(PROPS.lamp?.kind).toBe('stage');
    expect(PROPS.guitar?.usePose).toBe('pose.strum');
  });

  it('v6.0 M3：成对道具均为场景承托 + 手持', () => {
    const pairs = [
      ['stool', 'guitar'],
      ['table', 'teacup'],
      ['cushion', 'book'],
    ] as const;
    for (const [base, on] of pairs) {
      expect(PROPS[base]?.kind).toBe('stage');
      expect(PROPS[on]?.kind).toBe('hand');
    }
  });

  it('id、路径、许可与握持/摆放参数合法', () => {
    for (const [id, spec] of Object.entries(PROPS)) {
      expect(spec.id).toBe(id);
      expect(spec.url).toMatch(/^\/props\/.+\.glb$/);
      expect(['CC0-1.0', 'CC-BY-4.0']).toContain(spec.license);
      if (spec.kind === 'hand') {
        expect(spec.contact).toBeGreaterThan(0);
        expect(spec.lateral).toBeGreaterThanOrEqual(0);
        expect(spec.handPose).toMatch(/^pose\./);
      } else {
        expect(spec.position).toHaveLength(3);
        expect(spec.handPose).toBeUndefined();
      }
    }
  });

  it('v6.2 M3：双手道具与落点参数', () => {
    expect(PROPS.bowl?.hand).toBe('both');
    expect(PROPS.guitar?.hand).toBe('both');
    expect(PROPS.teacup?.hand).toBeUndefined(); // 缺省右手
    expect(PROPS.table?.topY).toBeGreaterThan(0);
    // 茶杯 GLB 原点在杯底：放到台面时不需要抬高
    expect(PROPS.teacup?.restY).toBe(0);
    expect(PROPS.teacup?.placeOffset).toHaveLength(2);
  });

  it('v6.6：手持道具按 grip 挂姿势，不再共用端杯', () => {
    expect(PROPS.teacup?.handPose).toBe('pose.hold-cup');
    expect(PROPS.teacup?.usePose).toBe('pose.hold-cup');
    expect(PROPS.flower?.handPose).toBe('pose.hold-stem');
    expect(PROPS.phone?.handPose).toBe('pose.hold-phone');
    expect(PROPS.microphone?.handPose).toBe('pose.hold-mic');
    expect(PROPS.flower?.alongY).toBeGreaterThan(0);
    expect(PROPS.teacup?.contact).toBeLessThan(PROPS.book?.contact ?? 1);
  });

  it('v6.18：书本双手端持，封面朝向角色', () => {
    expect(PROPS.book?.hand).toBe('both');
    expect(PROPS.book?.handPose).toBe('pose.hold-book');
    expect(PROPS.book?.usePose).toBe('pose.hold-book');
    expect(PROPS.book?.yaw).toBeCloseTo(Math.PI);
  });

  it('v6.18：伞要握在 J 弯把上（原点在杆底，需沿杆下移让拳心对准弯把）', () => {
    expect(PROPS.umbrella?.alongY ?? 0).toBe(0);
    const slide = PROPS.umbrella?.slide ?? 0;
    // 弯把中心在原点上方约 2.6~4cm；下移过多会让拳心落到杆上、把手悬空
    expect(slide).toBeLessThan(0);
    expect(slide).toBeGreaterThanOrEqual(-0.06);
  });

  it('v6.10：新增手持道具按新 grip 挂姿势，场景家具有台面高度', () => {
    expect(PROPS.bottle?.handPose).toBe('pose.hold-bottle');
    expect(PROPS.umbrella?.handPose).toBe('pose.hold-umbrella');
    expect(PROPS.fan?.handPose).toBe('pose.hold-fan');
    expect(PROPS.letter?.handPose).toBe('pose.hold-paper');
    expect(PROPS.mug?.handPose).toBe('pose.hold-cup');
    expect(PROPS.notebook?.handPose).toBe('pose.prop-hold');
    expect(PROPS.chair?.topY).toBeCloseTo(0.45);
    expect(PROPS.sofa?.topY).toBeCloseTo(0.42);
    expect(PROPS['projector-screen']?.kind).toBe('stage');
  });
});
