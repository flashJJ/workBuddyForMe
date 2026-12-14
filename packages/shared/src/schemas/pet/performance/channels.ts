/**
 * v7.71 U1-3：pet directive 的通道占用。
 * 只描述可能写哪些表现面，不代表当前模型一定支持；sequence 取并集做保守互斥。
 */
import type { PetPerformanceAction, PetPerformanceCommand } from './directives';

export const PET_DIRECTIVE_CHANNELS = [
  'subtitle', 'face', 'body', 'prop', 'root-local', 'camera', 'lighting',
] as const;
export type PetDirectiveChannel = (typeof PET_DIRECTIVE_CHANNELS)[number];

const ALL_CHANNELS = [...PET_DIRECTIVE_CHANNELS] as const;

export function petActionChannels(action: PetPerformanceAction): PetDirectiveChannel[] {
  switch (action.kind) {
    case 'say':
      return action.expression ? ['subtitle', 'face'] : ['subtitle'];
    case 'expression':
      return ['face'];
    case 'motion':
    case 'pose':
      return ['body'];
    case 'prop':
      // 入座/起身同时驱动 root、座椅序列和身体姿态；普通道具只占 prop。
      return action.action === 'sit' || action.action === 'stand'
        ? ['prop', 'root-local', 'body']
        : ['prop'];
    case 'move':
      return ['root-local'];
    case 'camera':
      return ['camera'];
    case 'lighting':
      return ['lighting'];
    default:
      return [];
  }
}

export function petCommandChannels(command: PetPerformanceCommand): PetDirectiveChannel[] {
  if (command.kind === 'sequence') {
    return unique(command.items.flatMap((item) => petActionChannels(item.directive)));
  }
  // scene 要先展开才能知道实际通道；展开前保守占用全部，避免与新指令交叉写。
  if (command.kind === 'scene') return [...ALL_CHANNELS];
  return petActionChannels(command);
}

export function petChannelsOverlap(
  left: readonly PetDirectiveChannel[],
  right: readonly PetDirectiveChannel[],
): boolean {
  return left.some((channel) => right.includes(channel));
}

function unique(channels: readonly PetDirectiveChannel[]): PetDirectiveChannel[] {
  return [...new Set(channels)];
}
