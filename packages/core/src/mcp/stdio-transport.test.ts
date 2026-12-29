import { describe, expect, it } from 'vitest';
import { LineDecoder, buildSpawnCommand, spawnStdioTransport } from './stdio-transport';

describe('LineDecoder 按行分帧', () => {
  it('处理 chunk 边界、CRLF 与结尾无换行的残留行', () => {
    const decoder = new LineDecoder();
    const part1 = decoder.push(Buffer.from('{"a":1}\n{"b":', 'utf8'));
    expect(part1).toEqual(['{"a":1}']);
    const part2 = decoder.push(Buffer.from('2}\r\n{"c":3}', 'utf8'));
    expect(part2).toEqual(['{"b":2}']);
    const part3 = decoder.end();
    expect(part3).toEqual(['{"c":3}']);
  });

  it('多字节 UTF-8 跨 chunk 不乱码', () => {
    const decoder = new LineDecoder();
    const bytes = Buffer.from('{"t":"你好世界"}\n', 'utf8');
    const cut = 5; // 切在多字节字符中间
    const lines = [...decoder.push(bytes.subarray(0, cut)), ...decoder.push(bytes.subarray(cut))];
    expect(lines).toEqual(['{"t":"你好世界"}']);
  });

  it('v7.70：单行超过上限抛错且不再产出（无换行输出不会无限缓冲）', () => {
    const decoder = new LineDecoder(16);
    expect(() => decoder.push(Buffer.from('x'.repeat(20)))).toThrow(/上限/);
    expect(decoder.push(Buffer.from('y'.repeat(20)))).toEqual([]);
    expect(decoder.end()).toEqual([]);
    const withNewline = new LineDecoder(8);
    expect(() => withNewline.push(Buffer.from('x'.repeat(12) + '\n'))).toThrow(/上限/);
  });
});

describe('v7.70 单行超限断连', () => {
  it('子进程输出超长无换行内容：挂起请求以断连拒绝并停止进程', async () => {
    const transport = spawnStdioTransport({
      command: process.execPath,
      args: ['-e', "setTimeout(() => { process.stdout.write('x'.repeat(512)); }, 20); setTimeout(() => {}, 5000);"],
      maxLineChars: 128,
    });
    try {
      await expect(transport.request('ping', {}, 3000)).rejects.toThrow(/单行超过上限/);
    } finally {
      await transport.stop();
    }
  });
});

describe('buildSpawnCommand Windows 包装', () => {
  it('非 Windows 直接返回原始命令', () => {
    if (process.platform === 'win32') return;
    expect(buildSpawnCommand('node', ['-y', 'x'])).toEqual({
      file: 'node',
      args: ['-y', 'x'],
      windowsVerbatimArguments: false,
    });
  });

  it('Windows：exe 直启；.cmd 经 cmd /d /s /c 包装', () => {
    if (process.platform !== 'win32') return;
    const exe = buildSpawnCommand('C:/tools/server.exe', ['--port', '1']);
    expect(exe.file).toBe('C:/tools/server.exe');
    expect(exe.windowsVerbatimArguments).toBe(false);

    const wrapped = buildSpawnCommand('npx.cmd', ['-y', '@mcp/server', 'D:/my docs']);
    expect(wrapped.windowsVerbatimArguments).toBe(true);
    expect(wrapped.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    // 整条命令行被外层引号包裹（配合 /s 剥离）
    const cmdline = wrapped.args[3] ?? '';
    expect(cmdline.startsWith('"')).toBe(true);
    expect(cmdline.endsWith('"')).toBe(true);
    // 含空格的参数在内部仍保有自己的引号
    expect(cmdline).toContain('"D:/my docs"');
  });

  it('Windows：裸命令名不能加引号（否则 npx 的 %~dp0 指向项目目录）', () => {
    if (process.platform !== 'win32') return;
    const wrapped = buildSpawnCommand('npx', ['-y', '@modelcontextprotocol/server-memory']);
    const cmdline = wrapped.args[3] ?? '';
    expect(cmdline.startsWith('"npx ')).toBe(true);
    expect(cmdline).not.toContain('"npx"');

    // 含空格的完整路径仍必须加引号
    const fullPath = buildSpawnCommand('C:/Program Files/nodejs/npx.cmd', ['--version']);
    expect(fullPath.args[3] ?? '').toContain('"C:/Program Files/nodejs/npx.cmd"');
  });
});
