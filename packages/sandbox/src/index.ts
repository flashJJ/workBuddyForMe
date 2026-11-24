/**
 * v5.2 工具宿主沙箱运行时（共享包）。
 * CLI 与 PowerShell 共用同一套宿主管理、Win32 封装与模式探测。
 */
export * from './protocol';
export * from './host';
export * from './win32';
export * from './sandbox-process';
export * from './cli-runner';
export * from './acl';
export * from './appcontainer';
export * from './low-integrity';
export * from './sandbox-probe';
