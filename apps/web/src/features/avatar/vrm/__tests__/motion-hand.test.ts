import { describe, expect, it } from 'vitest';
import { motionUsesHand } from '../motion-hand';

describe('motionUsesHand', () => {
  it('point-front 占用右手，不占用左手', () => {
    expect(motionUsesHand('motion.point-front', 'right')).toBe(true);
    expect(motionUsesHand('motion.point-front', 'left')).toBe(false);
  });

  it('point-left 占用左手', () => {
    expect(motionUsesHand('motion.point-left', 'left')).toBe(true);
    expect(motionUsesHand('motion.point-left', 'right')).toBe(false);
  });

  it('点头不占用手', () => {
    expect(motionUsesHand('motion.nod', 'both')).toBe(false);
  });

  it('双手动作在 both 下命中', () => {
    expect(motionUsesHand('motion.point-front', 'both')).toBe(true);
  });
});
