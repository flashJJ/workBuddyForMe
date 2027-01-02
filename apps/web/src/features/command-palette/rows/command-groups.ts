import type { MessageKey } from '@wbfm/shared/i18n';
import type { CommandGroup } from '@wbfm/shared/command';

export const GROUP_LABEL_KEYS: Record<CommandGroup, MessageKey> = {
  help: 'commandPalette.groups.help',
  navigation: 'commandPalette.groups.navigation',
  create: 'commandPalette.groups.create',
  conversation: 'commandPalette.groups.conversation',
  assistant: 'commandPalette.groups.assistant',
  settings: 'commandPalette.groups.settings',
  update: 'commandPalette.groups.update',
};

export const GROUP_ORDER: CommandGroup[] = [
  'help',
  'navigation',
  'create',
  'conversation',
  'assistant',
  'settings',
  'update',
];
