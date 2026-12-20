/** v7.11 Task 5：窗口边缘视觉附着说明文案（默认关闭/显式拖拽触发、边界与暂停矩阵） */
export const zhVoiceWindowEdge = {
  title: '窗口边缘停靠（视觉附着）',
  hint: '仅在显式把桌宠拖到窗口顶框或侧边并松手后触发；默认不会主动寻找窗口或移动桌宠。',
  scopeNote: '置顶透明桌宠窗与目标窗口边缘保持几何对齐，形成“坐在/靠在窗边”的视觉效果。',
  boundaryNote: '这只是视觉附着，不是真实跨应用遮挡：桌宠仍显示在其他窗口之上；不支持全屏透明覆盖层、沿墙攀爬、通用应用兼容、UAC 管理员窗口、拔屏/热插拔、远程桌面或 macOS/Linux。',
  pauseNote: '跟随期间沿用桌面漫步的保守暂停矩阵：锁屏、睡眠、全屏应用/游戏、会议、演示、电池供电、远程会话或无法确认全屏时暂停跟随，恢复后重新校验目标窗口。',
};

export const enVoiceWindowEdge = {
  title: 'Window-edge perching (visual attachment)',
  hint: 'Triggered only when you explicitly drag the pet to a window top edge or side and release; the pet never searches for or moves onto windows on its own by default.',
  scopeNote: 'The always-on-top transparent pet window stays geometrically aligned with the target window edge to create the visual impression of sitting or leaning on it.',
  boundaryNote: 'This is visual attachment, not real cross-application occlusion: the pet still renders above other windows; full-screen transparent overlays, climbing along walls, universal app compatibility, elevated/UAC windows, display hot-plug, remote desktop and macOS/Linux are not supported.',
  pauseNote: 'While following, the conservative roaming pause matrix applies: lock screen, sleep, full-screen apps/games, meetings, presentations, battery power, remote sessions or unconfirmed full-screen state pause following, and the target window is re-verified on resume.',
};
