/** v7.9 Task 1：低频只读观察设置文案（独立词条文件，避免 voice 词典超过行数门禁） */
export const zhVoiceObservation = {
  title: '低频只读观察（实验）',
  hint: '只读发现窗口控件或隔离浏览器元素，不点击、不输入、不激活窗口；默认关闭，首版仅支持用户单次显式请求。',
  enableLabel: '预留：允许后台低频只读观察',
  enableNote: '首版不会启动后台定时轮询；切换只保存授权偏好，后续版本仍需单独启用调度。',
  intervalLabel: '最小观察间隔（秒）',
  intervalNote: '范围 60–86400 秒；低于 60 秒或非整数值会被拒绝。',
  screenshotLabel: '允许截图观察',
  screenshotNote: '独立授权，默认关闭；首版尚未运行截图采集。',
  cloudLabel: '允许云端视觉',
  cloudNote: '独立授权，默认关闭；首版尚未上传图片或调用云端视觉。',
  privacyNote: '只保留内存中的短期目标与脱敏审计摘要；暂停或清除后不可再读取，不保存窗口标题、正文、URL 或路径。',
};

export const enVoiceObservation = {
  title: 'Low-frequency read-only observation (experimental)',
  hint: 'Read-only discovery of window controls or isolated browser elements; never clicks, types or activates windows. Off by default and limited to explicit single user requests in the first release.',
  enableLabel: 'Reserved: allow low-frequency background read-only observation',
  enableNote: 'The first release does not start background polling; toggling only saves the authorization preference until scheduling is enabled separately.',
  intervalLabel: 'Minimum observation interval (seconds)',
  intervalNote: 'Range 60–86400 seconds; values below 60 or non-integers are rejected.',
  screenshotLabel: 'Allow screenshot observation',
  screenshotNote: 'Independent authorization, off by default; screenshot capture is not yet running in the first release.',
  cloudLabel: 'Allow cloud vision',
  cloudNote: 'Independent authorization, off by default; the first release does not upload images or call cloud vision.',
  privacyNote: 'Only short-lived in-memory targets and redacted audit summaries are kept; pause or clear makes them unreadable and window titles, content, URLs or paths are never stored.',
};
