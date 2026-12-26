import type { Tool } from '../types';
import { currentTimeTool } from '../current-time-tool';
import { todoWriteTool } from '../todo-write-tool';
import { knowledgeSearchTool } from '../knowledge-search-tool';
import { webSearchTool } from '../web/web-search-tool';
import {
  capabilityInstallTool,
  capabilityListTool,
  capabilitySearchTool,
} from '../capability/capability-tools';
import { artifactWriteTool } from '../artifact/artifact-write-tool';
import { diagramRenderTool } from '../diagram/diagram-render-tool';
import { fetchWebpageTool } from '../fetch-webpage-tool';
import { readFetchedTool } from '../web/read-fetched-tool';
import { screenSnapshotTool } from '../computer/screen-snapshot-tool';
import { createInputTools } from '../computer/input-tools';
import { createWindowTools } from '../computer/window-tools';
import { createBrowserTools } from '../computer/browser-tools';
import { createDesktopObserveTool } from '../computer/observation-tools';
import { createComputerChannelClient } from '../../computer/channel-client';
import { WindowUiaObservationProvider } from '../../computer/observation-provider';
import { BrowserDomObservationProvider } from '../../computer/browser-observation';
import { PET_PERFORM_TOOLS } from '../pet/perform-tools';
import { storyRecallTool } from '../story-line/story-recall-tool';

/** 全部内置工具（默认全部关闭，由助手白名单开启） */
export const ALL_TOOLS: Record<string, Tool> = {
  current_time: currentTimeTool,
  knowledge_search: knowledgeSearchTool,
  web_search: webSearchTool,
  fetch_webpage: fetchWebpageTool,
  read_fetched: readFetchedTool,
  screen_snapshot: screenSnapshotTool,
  todo_write: todoWriteTool,
  // v2.17 M4：能力目录检索与安装代理
  capability_search: capabilitySearchTool,
  capability_install: capabilityInstallTool,
  // v2.30：已安装能力清单
  capability_list: capabilityListTool,
  // v2.18 M1：产物文件
  artifact_write: artifactWriteTool,
  // v2.18 M2：结构化图表
  diagram_render: diagramRenderTool,
  // v7：已确认周回顾与授权故事事件，助手身份由 createContext 绑定
  story_recall: storyRecallTool,
};

// v0.7 M2：键鼠 / 窗口 / UIA 工具组（共用一个控制通道客户端）
export const computerChannel = createComputerChannelClient();
/** v7.10 Task 4：桌面观察与目标复核共用的 registry 宿主（Next 多 route chunk 经 globalThis 单例共享） */
const obsGlobal = globalThis as { __WBFM_COMPUTER_OBSERVATION_PROVIDER__?: WindowUiaObservationProvider };
obsGlobal.__WBFM_COMPUTER_OBSERVATION_PROVIDER__ ??= new WindowUiaObservationProvider({ channel: computerChannel });
export const computerObservationProvider = obsGlobal.__WBFM_COMPUTER_OBSERVATION_PROVIDER__!;
/** v7.10 Task 4：隔离浏览器 DOM 观察目标登记（与窗口/UIA 共用同一 SpatialTargetRegistry） */
export const computerBrowserObservationProvider = new BrowserDomObservationProvider({ registry: computerObservationProvider.registry });
for (const tool of [
  ...createInputTools(computerChannel),
  ...createWindowTools(computerChannel),
  ...createBrowserTools(computerChannel, computerBrowserObservationProvider),
  createDesktopObserveTool(computerObservationProvider),
]) { ALL_TOOLS[tool.name] = tool; }

// v6.3 M3：桌宠表演工具（deps.pet 存在时自动注入对话）
for (const tool of PET_PERFORM_TOOLS) ALL_TOOLS[tool.name] = tool;
