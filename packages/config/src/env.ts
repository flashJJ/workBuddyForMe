/**
 * 运行时环境变量契约。
 * - WBFM_DATA_ROOT：数据根（Electron 注入）
 * - WBFM_TOKEN：本地服务启动令牌（Electron 生产）
 * - WBFM_SERVER_MANAGED：由 Electron 主进程置 '1'，表示服务受托管（启用令牌校验）
 * - PORT / HOSTNAME：standalone server 监听配置
 */
export const ENV_KEYS = {
  dataRoot: 'WBFM_DATA_ROOT',
  token: 'WBFM_TOKEN',
  managed: 'WBFM_SERVER_MANAGED',
  mcpToken: 'WBFM_MCP_TOKEN',
  port: 'PORT',
  hostname: 'HOSTNAME',
} as const;

/**
 * v7.70 ARC-08：非密钥运行时开关登记（密钥只留在 ENV_KEYS / 专用读取点）。
 * 产品源码统一经 getEnvFlag()/isEnvFlagOn() 读取；契约与冻结基线见
 * scripts/.env-contract.json 与 scripts/check-env-contract.mjs。
 */
export const ENV_FLAGS = {
  mockAi: 'WBFM_MOCK_AI',
  mockScenario: 'WBFM_MOCK_SCENARIO',
  fetchAllowPrivate: 'WBFM_FETCH_ALLOW_PRIVATE',
  disableVoicePrewarm: 'WBFM_DISABLE_VOICE_PREWARM',
  sampleMotionsDir: 'WBFM_SAMPLE_MOTIONS_DIR',
  sandboxHost: 'WBFM_SANDBOX_HOST',
  mcpBin: 'WBFM_MCP_BIN',
  mcpNode: 'WBFM_MCP_NODE',
  tesseractCorePath: 'WBFM_TESSERACT_CORE_PATH',
  tesseractLangPath: 'WBFM_TESSERACT_LANG_PATH',
  tesseractCachePath: 'WBFM_TESSERACT_CACHE_PATH',
  spike: 'WBFM_SPIKE',
  // 桌面主进程启动参数（ARC-08 迁移：原 apps/desktop/src/main 直读，统一经 getEnvFlag/isEnvFlagOn）
  bootSplash: 'WBFM_BOOT_SPLASH',
  cipherTestDeadlineMs: 'WBFM_CIPHER_TEST_DEADLINE_MS',
  cipherTestFetchTimeoutMs: 'WBFM_CIPHER_TEST_FETCH_TIMEOUT_MS',
  cipherTestMaxAttempts: 'WBFM_CIPHER_TEST_MAX_ATTEMPTS',
  debugPort: 'WBFM_DEBUG_PORT',
  dev: 'WBFM_DEV',
  devServerUrl: 'WBFM_DEV_SERVER_URL',
  devtools: 'WBFM_DEVTOOLS',
  petDevtools: 'WBFM_PET_DEVTOOLS',
  serverPath: 'WBFM_SERVER_PATH',
  splashDelayMs: 'WBFM_SPLASH_DELAY_MS',
  splashFull: 'WBFM_SPLASH_FULL',
  splashHtml: 'WBFM_SPLASH_HTML',
  t7: 'WBFM_T7',
  userDataDir: 'WBFM_USER_DATA_DIR',
} as const;

export type EnvFlagName = keyof typeof ENV_FLAGS;

export interface RuntimeEnv {
  nodeEnv: string;
  isProduction: boolean;
  isManagedServer: boolean;
  dataRoot?: string;
  token?: string;
  port?: number;
  hostname: string;
}

function parsePort(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** 读取并归一化当前进程环境 */
export function readEnv(source: NodeJS.ProcessEnv = process.env): RuntimeEnv {
  const nodeEnv = source.NODE_ENV ?? 'development';
  const token = source[ENV_KEYS.token];
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isManagedServer: source[ENV_KEYS.managed] === '1',
    dataRoot: source[ENV_KEYS.dataRoot] || undefined,
    token: token || undefined,
    port: parsePort(source[ENV_KEYS.port]),
    hostname: source[ENV_KEYS.hostname] ?? '127.0.0.1',
  };
}

/** 受托管服务必须提供令牌；否则视为配置错误 */
export function assertManagedToken(env: RuntimeEnv = readEnv()): string {
  if (env.isManagedServer && !env.token) {
    throw new Error('受 Electron 托管的服务必须注入 WBFM_TOKEN');
  }
  return env.token ?? '';
}

/** 数据根覆盖值（WBFM_DATA_ROOT 契约键）；未设置或空串返回 undefined。供桌面/服务路径解析复用。 */
export function readDataRootEnv(source: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = source[ENV_KEYS.dataRoot];
  return value === undefined || value === '' ? undefined : value;
}

/** MCP stdio 独立进程内部令牌（仅 mcp-stdio-bin 入口读取；不进入 Next 配置包/客户端 bundle）。 */
export function readMcpToken(source: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = source[ENV_KEYS.mcpToken];
  return value === undefined || value === '' ? undefined : value;
}

/** 读取非密钥运行时开关/路径；未设置或空串返回 undefined */
export function getEnvFlag(
  name: EnvFlagName,
  source: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const value = source[ENV_FLAGS[name]];
  return value === undefined || value === '' ? undefined : value;
}

/** 布尔开关：仅严格等于 '1' 视为开启（保持既有直读语义） */
export function isEnvFlagOn(
  name: EnvFlagName,
  source: NodeJS.ProcessEnv = process.env,
): boolean {
  return source[ENV_FLAGS[name]] === '1';
}
