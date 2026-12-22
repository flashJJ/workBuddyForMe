/** emotion 命名空间：v1.6 情绪/关系状态展示（等级文案、事件与来源；面板文案在 settings.emotion） */
import { enEmotionTail, zhEmotionTail } from './emotion-tail';
export const zhEmotion = {
  mood: {
    happiness: '心情',
    anger: '生气',
    sadness: '难过',
  },
  relation: {
    intimacy: '亲密度',
    trust: '信任度',
  },
  need: {
    label: '当前需求',
    none: '无',
    attention: '想要陪伴',
    comfort: '需要安慰',
    play: '想玩一会儿',
    rest: '想休息',
  },
  levels: {
    mood: {
      veryLow: '明显低落',
      low: '轻微低落',
      none: '平静',
      slight: '有一点',
      evident: '明显',
      strong: '很强烈',
    },
    relation: {
      low: '还陌生',
      building: '逐渐熟悉',
      high: '比较亲近',
      veryHigh: '非常亲密',
    },
  },
  event: {
    praise: '被夸奖',
    chat: '日常相处',
    belittle: '被数落',
    comfort: '被哄好',
    // v2.0 关系等级变迁（系统派生，面板时间线用；降级不主动通知）
    level_up: '关系升级',
    level_down: '关系回落',
  },
  source: {
    model: '模型识别',
    rule: '规则识别',
    event: '剧情事件',
    manual: '手动设置',
    default: '常规回合',
    system: '系统',
  },
  /** M5：久别迎接本地短句（确定性，零模型调用；welcome 8h / miss 24h / longMiss 72h） */
  reunion: {
    welcome0: '你回来啦，我一直在等你。',
    welcome1: '忙完啦？欢迎回来~',
    welcome2: '见到你真好。',
    welcome3: '嘿嘿，你终于来了。',
    miss0: '一天没见，有点想你了。',
    miss1: '你不在的时候，桌面都安静了好多。',
    miss2: '还以为你今天不来看我了。',
    miss3: '我数着时间等你回来呢。',
    longMiss0: '好久不见……你还记不记得我呀？',
    longMiss1: '这么久没来，我都有点委屈了。',
    longMiss2: '你终于回来了，我还以为被你忘了呢。',
  },
  ...zhEmotionTail,
};

export const enEmotion: typeof zhEmotion = {
  mood: {
    happiness: 'Mood',
    anger: 'Anger',
    sadness: 'Sadness',
  },
  relation: {
    intimacy: 'Intimacy',
    trust: 'Trust',
  },
  need: {
    label: 'Current need',
    none: 'None',
    attention: 'Wants company',
    comfort: 'Needs comfort',
    play: 'Wants to play',
    rest: 'Needs rest',
  },
  levels: {
    mood: {
      veryLow: 'Very low',
      low: 'A little low',
      none: 'Calm',
      slight: 'Slight',
      evident: 'Evident',
      strong: 'Strong',
    },
    relation: {
      low: 'Strangers',
      building: 'Getting familiar',
      high: 'Close',
      veryHigh: 'Very close',
    },
  },
  event: {
    praise: 'Praised',
    chat: 'Everyday chat',
    belittle: 'Belittled',
    comfort: 'Comforted',
    // v2.0 relationship level changes (system-derived; downgrades never notify)
    level_up: 'Relationship upgraded',
    level_down: 'Relationship settled back',
  },
  source: {
    model: 'Detected by model',
    rule: 'Detected by rules',
    event: 'Story event',
    manual: 'Manual',
    default: 'Ordinary turn',
    system: 'System',
  },
  /** M5: local reunion greetings (deterministic, no model call) */
  reunion: {
    welcome0: 'You are back. I have been waiting for you.',
    welcome1: 'All done? Welcome back~',
    welcome2: 'It is so good to see you.',
    welcome3: 'Hehe, you finally showed up.',
    miss0: 'A whole day without you. I kind of missed you.',
    miss1: 'While you were gone, the desktop felt so quiet.',
    miss2: 'I thought you were not coming to see me today.',
    miss3: 'I have been counting the time until you came back.',
    longMiss0: 'Long time no see... do you still remember me?',
    longMiss1: 'You were gone for ages. I felt a little wronged.',
    longMiss2: 'You are finally back. I thought you had forgotten me.',
  },
  ...enEmotionTail,
};
