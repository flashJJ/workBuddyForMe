import { execFile } from 'node:child_process';
import type { SandboxTaskRunner } from '@wbfm/shared/schemas';

/**
 * PowerShell 桥：desktop 主进程借 PowerShell 5.1（系统自带）调用
 * UIAutomationClient / user32，免引入额外原生依赖（nut-js 之外）。
 * 脚本经 -EncodedCommand（UTF-16LE base64）传入，规避引号转义问题；
 * 脚本内须自行设置 [Console]::OutputEncoding=UTF8 保证中文输出不损坏。
 */
export type PowerShellRunner = (script: string, args?: string[]) => Promise<string>;

interface PowerShellRunnerOptions {
  timeoutMs?: number;
  /** 测试注入：替换 execFile（断言脚本内容 / 返回夹具） */
  execFileImpl?: typeof execFile;
  /** v5.2 M4：有沙箱时经宿主执行（AppContainer / Low IL） */
  sandbox?: SandboxTaskRunner;
  /** 沙箱任务工作目录（需为授权根） */
  sandboxCwd?: string;
}

const MAX_OUTPUT_CHARS = 8 * 1024 * 1024;
const MAX_STDERR_CHARS = 64 * 1024;

function powershellPath(): string {
  return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

async function runInSandbox(
  sandbox: SandboxTaskRunner,
  args: string[],
  timeoutMs: number,
  cwd: string,
): Promise<string> {
  let stdout = '';
  let stderr = '';
  let overflow = false;
  const outcome = await sandbox.run({
    command: powershellPath(),
    args,
    cwd,
    timeoutMs,
    onStdout(chunk) {
      if (stdout.length + chunk.length > MAX_OUTPUT_CHARS) {
        overflow = true;
        return;
      }
      stdout += chunk;
    },
    onStderr(chunk) {
      if (stderr.length >= MAX_STDERR_CHARS) return;
      stderr += chunk.slice(0, MAX_STDERR_CHARS - stderr.length);
    },
  });
  if (outcome.timedOut) throw new Error(`PowerShell 执行失败：超时（${timeoutMs}ms）`);
  if (outcome.cancelled) throw new Error('PowerShell 执行失败：已取消');
  if (outcome.error) throw new Error(`PowerShell 执行失败：${outcome.error.slice(0, 300)}`);
  if (overflow) throw new Error(`PowerShell 执行失败：输出超过上限（${MAX_OUTPUT_CHARS} 字符）`);
  if (outcome.exitCode !== 0) {
    const detail = stderr.trim() || `退出码 ${outcome.exitCode ?? 'null'}`;
    throw new Error(`PowerShell 执行失败：${detail.slice(0, 300)}`);
  }
  return stdout;
}

export function createPowerShellRunner(options: PowerShellRunnerOptions = {}): PowerShellRunner {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const exec = options.execFileImpl ?? execFile;
  return (script, args = []) => {
    // -EncodedCommand 之后不允许再跟位置参数（PS 5.1 直接报错），
    // 参数以 base64(JSON) 编入脚本首行，脚本内照旧用 $args[i]。
    // 注意必须 [object[]] 强转：@(...) 会把 ConvertFrom-Json 的数组再包一层
    // （$args[0] 变成整个数组 join 后的字符串）。
    const fullScript =
      args.length > 0
        ? `$args = [object[]]([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${Buffer.from(
            JSON.stringify(args),
            'utf8',
          ).toString('base64')}')) | ConvertFrom-Json)\n${script}`
        : script;
    const encoded = Buffer.from(fullScript, 'utf16le').toString('base64');
    const argv = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded];
    if (options.sandbox?.available()) {
      return runInSandbox(options.sandbox, argv, timeoutMs, options.sandboxCwd ?? process.cwd());
    }
    return new Promise((resolve, reject) => {
      const child = exec(
        'powershell.exe',
        argv,
        // Electron GUI 进程直连 PowerShell 时必须隐藏控制台，否则每次窗口/前台探测都会闪黑框
        { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', killSignal: 'SIGTERM', windowsHide: true },
        (error, stdout, stderr) => {
          if (error) {
            const detail = typeof stderr === 'string' && stderr.trim() ? stderr.trim() : error.message;
            reject(new Error(`PowerShell 执行失败：${detail.slice(0, 300)}`));
            return;
          }
          resolve(typeof stdout === 'string' ? stdout : String(stdout));
        },
      );
      // 超时由 exec 的 killSignal 结束子进程；spawn 级错误时再兜底 kill 一次，避免悬空 PowerShell 进程
      child.once('error', () => { child.kill(); });
    });
  };
}

/**
 * 公共脚本头：UTF8 输出 + 进程声明 DPI 感知
 * （PowerShell 默认 DPI unaware，UIA/坐标 API 会返回缩放后的逻辑值，
 *  与本项目统一的物理像素坐标系冲突；SetProcessDPIAware 须在任何窗口操作前调用）。
 */
export const PS_PRELUDE = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$dpiSig = '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
Add-Type -MemberDefinition $dpiSig -Name Dpi -Namespace WbfmPs
[WbfmPs.Dpi]::SetProcessDPIAware() | Out-Null
`.trim();
