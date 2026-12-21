import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { seedBundledVoiceModels } from './voice-models';

describe('v7.14 安装器内置语音模型释放', () => {
  const roots: string[] = [];
  const makeTemp = (prefix: string) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    roots.push(dir);
    return dir;
  };

  afterEach(() => {
    while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
  });

  it('打包态：复制 resources/voice-models 下模型目录到 dataRoot/models/voice，不覆盖已有目录', () => {
    const resources = makeTemp('wbfm-res-');
    const dataRoot = makeTemp('wbfm-data-');
    const srcAsr = join(resources, 'voice-models', 'sense-voice');
    const srcTts = join(resources, 'voice-models', 'melo');
    mkdirSync(srcAsr, { recursive: true });
    mkdirSync(srcTts, { recursive: true });
    writeFileSync(join(srcAsr, 'model.onnx'), 'asr');
    writeFileSync(join(srcTts, 'model.onnx'), 'bundled-tts');
    // 用户已有 melo（例如自己下载过）：应保留用户版本
    mkdirSync(join(dataRoot, 'models', 'voice', 'melo'), { recursive: true });
    writeFileSync(join(dataRoot, 'models', 'voice', 'melo', 'model.onnx'), 'user-tts');

    const result = seedBundledVoiceModels({ resourcesPath: resources, dataRoot, isPackaged: true });
    expect(result.seeded).toEqual(['sense-voice']);
    expect(readFileSync(join(dataRoot, 'models', 'voice', 'sense-voice', 'model.onnx'), 'utf8')).toBe('asr');
    expect(readFileSync(join(dataRoot, 'models', 'voice', 'melo', 'model.onnx'), 'utf8')).toBe('user-tts');
  });

  it('开发态或缺少内置目录：直接跳过不报错', () => {
    const dataRoot = makeTemp('wbfm-data-');
    expect(
      seedBundledVoiceModels({ resourcesPath: dataRoot, dataRoot, isPackaged: false }).seeded,
    ).toEqual([]);
    expect(
      seedBundledVoiceModels({ resourcesPath: dataRoot, dataRoot, isPackaged: true }).seeded,
    ).toEqual([]);
    expect(existsSync(join(dataRoot, 'models'))).toBe(false);
  });

  it('复制失败只告警不抛出（不阻断启动）', () => {
    const resources = makeTemp('wbfm-res-');
    mkdirSync(join(resources, 'voice-models', 'melo'), { recursive: true });
    writeFileSync(join(resources, 'voice-models', 'melo', 'model.onnx'), 'x');
    // dataRoot 指向一个文件路径导致 mkdir 失败
    const fileAsRoot = join(resources, 'not-a-dir');
    writeFileSync(fileAsRoot, 'x');
    const warnings: string[] = [];
    const result = seedBundledVoiceModels({
      resourcesPath: resources,
      dataRoot: fileAsRoot,
      isPackaged: true,
      warn: (message) => warnings.push(message),
    });
    expect(result.seeded).toEqual([]);
    expect(warnings[0]).toContain('不阻断启动');
  });
});
