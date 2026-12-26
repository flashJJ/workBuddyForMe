import { describe, expect, it } from 'vitest';
import {
  isCancelConfirm,
  isProgressQuery,
  parseTaskControlIntent,
} from './intent';

describe('v7.37 统一任务控制意图解析', () => {
  it('五动作：pause / resume / cancel / revise / status（中文）', () => {
    expect(parseTaskControlIntent('暂停一下这个任务')).toMatchObject({ action: 'pause', explicitness: 'explicit' });
    expect(parseTaskControlIntent('把任务暂停')).toMatchObject({ action: 'pause', explicitness: 'explicit' });
    expect(parseTaskControlIntent('暂停')).toMatchObject({ action: 'pause', explicitness: 'contextual' });
    expect(parseTaskControlIntent('先暂停一下吧')).toMatchObject({ action: 'pause', explicitness: 'contextual' });

    expect(parseTaskControlIntent('继续推进这个任务')).toMatchObject({ action: 'resume', explicitness: 'explicit' });
    expect(parseTaskControlIntent('恢复任务')).toMatchObject({ action: 'resume', explicitness: 'explicit' });
    expect(parseTaskControlIntent('继续推进')).toMatchObject({ action: 'resume', explicitness: 'contextual' });
    expect(parseTaskControlIntent('继续')).toMatchObject({ action: 'resume', explicitness: 'contextual' });

    expect(parseTaskControlIntent('取消任务')).toMatchObject({ action: 'cancel', explicitness: 'explicit' });
    expect(parseTaskControlIntent('把这个任务停掉')).toMatchObject({ action: 'cancel', explicitness: 'explicit' });
    expect(parseTaskControlIntent('别做了')).toMatchObject({ action: 'cancel', explicitness: 'contextual' });
    expect(parseTaskControlIntent('别弄了')).toMatchObject({ action: 'cancel', explicitness: 'contextual' });

    expect(parseTaskControlIntent('改一下要求：把结果保存到桌面')).toEqual({
      action: 'revise',
      explicitness: 'explicit',
      requirement: '把结果保存到桌面',
      rule: 'revise-explicit',
    });
    expect(parseTaskControlIntent('补充要求：顺便生成一份 PDF')).toMatchObject({
      action: 'revise',
      requirement: '顺便生成一份 PDF',
    });

    expect(parseTaskControlIntent('刚才那个任务怎么样了')).toMatchObject({ action: 'status', explicitness: 'explicit' });
    expect(parseTaskControlIntent('任务进度')).toMatchObject({ action: 'status', explicitness: 'explicit' });
    expect(parseTaskControlIntent('现在到哪一步了')).toMatchObject({ action: 'status', explicitness: 'contextual' });
    expect(parseTaskControlIntent('进度怎么样')).toMatchObject({ action: 'status', explicitness: 'contextual' });
  });

  it('英文最小集可识别', () => {
    expect(parseTaskControlIntent('pause the task')).toMatchObject({ action: 'pause', explicitness: 'explicit' });
    expect(parseTaskControlIntent('continue')).toMatchObject({ action: 'resume', explicitness: 'contextual' });
    expect(parseTaskControlIntent('cancel the task')).toMatchObject({ action: 'cancel', explicitness: 'explicit' });
    expect(parseTaskControlIntent("what's the progress")).toMatchObject({ action: 'status', explicitness: 'explicit' });
    expect(parseTaskControlIntent('revise requirement: save to Desktop')).toMatchObject({
      action: 'revise',
      requirement: 'save to Desktop',
    });
  });

  it('误伤防护：安静/别说/播放类不命中；普通续写与长消息不命中', () => {
    expect(parseTaskControlIntent('安静一点')).toBeNull();
    expect(parseTaskControlIntent('别说这个了')).toBeNull();
    expect(parseTaskControlIntent('暂停播放音乐')).toBeNull();
    expect(parseTaskControlIntent('继续播放')).toBeNull();
    expect(parseTaskControlIntent('继续写故事')).toBeNull();
    expect(parseTaskControlIntent('别说了')).toBeNull();
    expect(parseTaskControlIntent('帮我写一份周报，顺便看看任务进度怎么样了')).toBeNull();
    expect(parseTaskControlIntent('')).toBeNull();
    expect(parseTaskControlIntent('把结果保存到桌面')).toBeNull();
  });

  it('取消二次确认短语与进度问句识别', () => {
    expect(isCancelConfirm('确认终止')).toBe(true);
    expect(isCancelConfirm('确认')).toBe(true);
    expect(isCancelConfirm('confirm cancel')).toBe(true);
    expect(isCancelConfirm('继续')).toBe(false);
    expect(isProgressQuery('帮我写个周报，顺便看看任务进度怎么样了')).toBe(true);
    expect(isProgressQuery('现在到哪一步了')).toBe(true);
    expect(isProgressQuery('今天天气如何')).toBe(false);
  });
});
