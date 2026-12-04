import { describe, expect, it } from 'vitest';
import { GUEST_SCENE_EXAMPLES } from './guest-examples';
import { parseGeneratedScene } from './parse';

describe('v6.13 M3：客串生成示例', () => {
  for (const example of GUEST_SCENE_EXAMPLES) {
    it(`${example.name}：通过统一校验，含客串入场与缩放`, () => {
      const parsed = parseGeneratedScene(JSON.stringify(example.payload));
      expect(parsed.issues).toEqual([]);

      const scene = parsed.scene;
      expect(scene).not.toBeNull();
      const guest = scene!.guests?.[0];
      expect(guest?.id).toBeTruthy();
      expect(scene!.cast).toContain(`guest:${guest!.id}`);
      expect(parsed.story?.title).toBeTruthy();
      expect(scene!.beats.some((beat) => beat.cue.kind === 'scale')).toBe(true);
    });
  }

  it('客串入场晚于最后一条 beat 时整条拒绝', () => {
    const payload = JSON.parse(JSON.stringify(GUEST_SCENE_EXAMPLES[0]!.payload)) as {
      scene: { guests: { entranceAt?: number; exitAt?: number }[] };
    };
    payload.scene.guests[0]!.entranceAt = 95_000;
    delete payload.scene.guests[0]!.exitAt;

    const parsed = parseGeneratedScene(JSON.stringify(payload));
    expect(parsed.scene).toBeNull();
    expect(parsed.issues.join('')).toContain('入场晚于最后一条 beat');
  });
});
