/** v7.58/v7.60：配置、语音/桌宠、启停与复合场景命令（从 writes.ts 拆出守行数门禁） */
export { previewGlobalDefaultsCommand, runGlobalDefaultsCommand } from './config';
export { previewProjectSetupCommand, runProjectSetupCommand } from './recipe';
export {
  describeUserConfig,
  previewAppSettingsCommand,
  previewVoiceSettingsCommand,
  runAppSettingsCommand,
  runVoiceSettingsCommand,
} from './user-config';
export {
  previewMcpServerEnabledCommand,
  previewSkillEnabledCommand,
  runMcpServerEnabledCommand,
  runSkillEnabledCommand,
} from './toggles';
export { fail, fromError, str, strList, type Args } from './helpers';
