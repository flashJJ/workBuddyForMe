/** v7.8 Task 6：桌宠桌面漫步设置文案（独立词条文件，避免 voice 词典超过行数门禁） */
export const zhVoiceRoaming = {
  title: '桌面漫步（实验）',
  label: '开启底部漫步',
  hint: '沿当前显示器底部安全通道短距离往返，默认关闭；移动时使用程序化步态',
  scopeNote: '首版仅支持当前显示器内的底部安全通道',
  pausePolicyLabel: '暂停策略',
  pauseConservative: '保守（未识别全屏也暂停）',
  pauseStandard: '标准（未识别全屏时仍可能移动）',
  pauseScenes: '自动暂停：锁屏、睡眠、全屏游戏/应用、会议、演示、电池供电、远程会话；显示器或工作区变化会立即停止当前漫步。',
  unknownNote: '系统无法确认是否全屏时，保守策略会暂停；标准策略下可能继续移动。会议/演示未接入自动检测时可手动暂停或急停。',
  stopLabel: '停止并回到默认位置',
  stopHint: '立即结束漫步并安全回到开始位置；急停 Ctrl+Alt+Esc 也会停止漫步、任务与待执行输入（已发生的点击/按键无法撤回）',
};

export const enVoiceRoaming = {
  title: 'Desktop roaming (experimental)',
  label: 'Enable bottom-edge roaming',
  hint: 'Short back-and-forth along the bottom safe lane of the current display; off by default and driven by procedural gait',
  scopeNote: 'First release only supports the bottom safe lane within the current display',
  pausePolicyLabel: 'Pause policy',
  pauseConservative: 'Conservative (pause when fullscreen is unknown)',
  pauseStandard: 'Standard (may still move when fullscreen is unknown)',
  pauseScenes: 'Auto-pauses for lock screen, sleep, fullscreen games/apps, meetings, presentations, battery power and remote sessions; display or work-area changes stop roaming immediately.',
  unknownNote: 'If fullscreen cannot be confirmed, conservative pauses while standard may keep moving. Meetings/presentations have no automatic signal yet — pause manually or use emergency stop.',
  stopLabel: 'Stop and return home',
  stopHint: 'Stops roaming and safely returns to the start position; emergency stop (Ctrl+Alt+Esc) also stops roaming, tasks and queued input (clicks/keys already sent cannot be undone)',
};
