/** v5.7 桌宠控制通道路由子域（从 control-channel 抽出，控制直接文件数量）。 */
export { ROUTES, type Route } from './routes';
export type { ComputerChannelHandlers, PetChannelAuth } from './types';
export { createInputOperationQueue, type InputOperationQueue } from './input-queue';
