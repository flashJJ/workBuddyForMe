/** v7.58：配置与复合场景写命令（从 writes.ts 拆出守行数门禁） */
export { previewGlobalDefaultsCommand, runGlobalDefaultsCommand } from './config';
export { previewProjectSetupCommand, runProjectSetupCommand } from './recipe';
export { fail, fromError, str, strList, type Args } from './helpers';
