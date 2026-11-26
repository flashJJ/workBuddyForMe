import { describe, expect, it } from 'vitest';
import { parseDreamActions } from '../workspace-dream-actions';

describe('v5.5 dreaming 约束提议', () => {
  it('解析 propose_constraint 动作，subjectKey 可选', () => {
    const actions = parseDreamActions(
      JSON.stringify([
        {
          action: 'propose_constraint',
          content: '用户以后不要使用 npm',
          subjectKey: 'prohibition:npm',
          reason: '近期多次强调',
        },
      ]),
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      action: 'propose_constraint',
      content: '用户以后不要使用 npm',
      subjectKey: 'prohibition:npm',
    });
  });

  it('缺少 content 或未知动作时整组丢弃', () => {
    expect(parseDreamActions(JSON.stringify([{ action: 'propose_constraint' }]))).toEqual([]);
    expect(parseDreamActions(JSON.stringify([{ action: 'unknown_action', content: 'x' }]))).toEqual(
      [],
    );
  });
});
