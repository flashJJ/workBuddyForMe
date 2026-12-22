import { describe, expect, it } from 'vitest';
import { parseGeneratedScene } from './parse';
import { VALID, clone } from './parse-fixtures';

describe('生成场景解析：角色与偏好（v6.13/阶段 3）', () => {
  it('v6.13 M2：未登记 actor / 未声明客串 / 未登记模型整条拒绝', () => {
    const ghostActor = parseGeneratedScene(
      JSON.stringify(clone({ schemaVersion: 2, cast: ['actor:ghost'] })),
    );
    expect(ghostActor.scene).toBeNull();
    expect(ghostActor.issues.join('')).toContain('actor:unknown');

    const undeclaredGuest = parseGeneratedScene(
      JSON.stringify(clone({ schemaVersion: 2, cast: ['guest:neighbor'] })),
    );
    expect(undeclaredGuest.scene).toBeNull();
    expect(undeclaredGuest.issues.join('')).toContain('未声明的客串');

    const unknownModel = parseGeneratedScene(
      JSON.stringify(
        clone({
          schemaVersion: 2,
          cast: ['guest:neighbor'],
          guests: [{ id: 'neighbor', model: 'vrm:builtin:ghost' }],
        }),
      ),
    );
    expect(unknownModel.scene).toBeNull();
    expect(unknownModel.issues.join('')).toContain('guest:model:unknown');
  });

  it('阶段 3：弱偏好非法时只丢弃提示，不影响场次校验', () => {
    const invalid = JSON.stringify({
      story: { title: '夜读', theme: '夜读陪伴', tags: ['书页'], moods: 'bad', hours: 'bad' },
      scene: VALID,
    });
    const parsed = parseGeneratedScene(invalid);
    expect(parsed.scene?.id).toBe('gen.tea-hello');
    expect(parsed.story?.moods).toBeUndefined();
    expect(parsed.story?.hours).toBeUndefined();

    const valid = JSON.stringify({
      story: {
        title: '夜读',
        theme: '夜读陪伴',
        tags: ['书页'],
        moods: ['low'],
        hours: [{ from: 21, to: 23 }],
      },
      scene: VALID,
    });
    expect(parseGeneratedScene(valid).story?.moods).toEqual(['low']);
  });
});
