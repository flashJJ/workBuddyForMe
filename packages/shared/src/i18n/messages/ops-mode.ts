/** v7.59：页面版桌宠指挥模式入口与引导文案（zh 为结构真源，en 100% 对齐） */
export const zhOpsMode = {
  entry: '桌宠指挥模式',
  badge: '配置代办',
  opening: '正在进入…',
  openFailed: '进入指挥模式失败，请稍后重试',
  placeholder: '说说想查的配置或想办的事，例如：为什么知识库没生效？',
  emptyTitle: '桌宠指挥模式',
  emptyDescription:
    '查配置、解释为什么没生效，或让我代办项目/助手/知识库/全局默认等繁琐配置；只读直接查，写操作会先给你预览并等你确认。',
  promptsLabel: '你可以这样说',
  promptExplain: '为什么知识库没生效？',
  promptList: '列出我的项目和助手',
  promptSetup: '帮我新建项目并绑定知识库',
  writeNote: '写入前会先给出预览与一次性确认，不会擅自改动配置。',
};

export const enOpsMode = {
  entry: 'Pet command mode',
  badge: 'Ops',
  opening: 'Opening…',
  openFailed: 'Could not open command mode. Please try again.',
  placeholder: 'Ask about a setting or something you want done, e.g. why is my knowledge base not working?',
  emptyTitle: 'Pet command mode',
  emptyDescription:
    'Inspect settings, explain what is not taking effect, or let me handle projects, assistants, knowledge bases and global defaults. Reads run directly; writes always show a preview and wait for your confirmation.',
  promptsLabel: 'Try saying',
  promptExplain: 'Why is my knowledge base not taking effect?',
  promptList: 'List my projects and assistants',
  promptSetup: 'Create a project and bind a knowledge base for me',
  writeNote: 'Every write shows a preview and requires a one-time confirmation before anything changes.',
};
