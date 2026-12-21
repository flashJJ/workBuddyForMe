// 文档扫描与确定性元数据推断（不调用模型，不编造事实）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const COVERAGE_ROOT = 'docs';
export const EXCLUDED_PATHS = new Set(['docs/knowledge/map.md']);

const KIND_TAGS = {
  plan: ['计划', '版本'],
  spec: ['规格'],
  tasks: ['任务'],
  evidence: ['证据'],
  roadmap: ['路线图', '版本'],
  wiki: ['排障', '指南'],
  film: ['内容'],
  doc: ['文档'],
};

const CATEGORY_KEYWORDS = [
  ['记忆与知识', ['记忆', '知识库', '知识', '故事线', '回忆', '检索', '年表', 'RAG', '会议知识']],
  ['剧场与舞台', ['舞台', '剧场', '演出', '剧本', '导演', '道具', '镜头', '编排', '小剧场', 'cue']],
  ['桌宠与交互', ['桌宠', '桌面任务', '窗口', '漫游', '点击', '栖居', '交互网关', '授权执行']],
  ['引擎与资产', ['动作库', 'VRM', 'VRMA', 'Live2D', '素材', '资产', '许可证', '步态', '动作']],
  ['体验与配置', ['傻瓜包', '首启', '配置向导', '设置', '易用性', '就绪', '能力中心']],
  ['可靠性与性能', ['性能', '可靠', '幂等', '重连', '恢复', '对账', '长稳', '降级', '超时', '重试']],
  ['生态与治理', ['能力包', '插件', '审批', '审计', '权限', '安全', '内容包', '发布']],
  ['开发治理', ['门禁', '测试', '工程规范', '质量', '结构', '验收', '开发效率', '验证分层']],
  ['陪伴体验', ['陪伴', '聊天', '对话', '自我', '情绪', '关系', '心愿', '口语化', '声音', '语音', '日常']],
  ['文档规范', ['知识索引', '知识地图', '文档规范', '模板', '写作']],
  ['基础能力', ['基础服务', '内核', '初始化', '数据库', '存储', '工具宿主']],
];

const EXTRA_TAG_RULES = [
  ['记忆', /记忆|回忆|故事线|年表/],
  ['知识库', /知识库|会议知识|检索/],
  ['语音', /语音|TTS|ASR|口播|声音/],
  ['舞台', /舞台|剧场|演出|剧本|导演/],
  ['桌宠', /桌宠|漫游|窗口|栖居|桌面任务/],
  ['VRM', /VRM|VRMA|Live2D|步态|动作库/],
  ['性能', /性能|长稳|预算/],
  ['测试/门禁', /测试|门禁|验收|质量/],
  ['文档规范', /知识索引|索引|文档规范/],
  ['治理', /治理|规范/],
  ['配置体验', /首启|配置向导|傻瓜包|设置/],
  ['发布', /发布|发行说明|tag/i],
  ['安全', /安全|权限|审计/],
  ['数据迁移', /迁移/],
];

export function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

export function sha256Of(text) {
  return crypto.createHash('sha256').update(normalizeLf(text), 'utf8').digest('hex');
}

export function scanDocs(root) {
  const found = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const rel = path.relative(root, full).split(path.sep).join('/');
        if (!EXCLUDED_PATHS.has(rel)) found.push(rel);
      }
    }
  };
  walk(path.join(root, COVERAGE_ROOT));
  return found.sort();
}

export function inferKind(docsRel) {
  const base = path.posix.basename(docsRel).toLowerCase().replace(/\.md$/, '');
  if (docsRel.startsWith('plan/')) {
    if (base === 'readme') return 'plan';
    if (base.startsWith('spec')) return 'spec';
    if (base.startsWith('tasks')) return 'tasks';
    if (/evidence|review|acceptance|audit/.test(base)) return 'evidence';
    return 'plan';
  }
  if (docsRel.startsWith('roadmap/')) return 'roadmap';
  if (docsRel.startsWith('wiki/')) return 'wiki';
  if (docsRel.startsWith('film/')) return 'film';
  return 'doc';
}

export function inferVersion(docsRel) {
  let version;
  for (const segment of docsRel.split('/')) {
    const match = /^v(\d+(?:\.\d+)*)$/.exec(segment);
    if (match) version = `v${match[1]}`;
  }
  return version;
}

export function firstHeading(content, fallback) {
  for (const raw of content.split(/\r?\n/).slice(0, 40)) {
    const match = /^\s*#\s+(.+?)\s*$/.exec(raw.replace(/^\uFEFF/, ''));
    if (match) return match[1].trim();
  }
  return fallback;
}

function stripMarkdown(value) {
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*|__|~~/g, '')
    .replace(/^\s*[>#*+\-]+\s*/, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSummary(content, title, docsRel) {
  let candidate = '';
  for (const raw of content.split(/\r?\n/).slice(0, 80)) {
    const line = raw.replace(/^\uFEFF/, '').trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('```')) break;
    if (/^(\||!|<|[-*+]\s)/.test(line)) continue;
    const text = stripMarkdown(line);
    if (text.length >= 8) {
      candidate = text;
      break;
    }
  }
  if (!candidate) candidate = `${title}（${docsRel}）`;
  return candidate.length > 400 ? `${candidate.slice(0, 399)}…` : candidate;
}

export function inferStatus(docsRel, content) {
  if (docsRel.startsWith('plan/archive/')) return 'archived';
  if (/^plan\/v[^/]+\/readme\.md$/i.test(docsRel)) {
    const head = content.slice(0, 1600);
    if (/待确认|拟定|未立项|未实施/.test(head)) return 'active';
    if (/已实施|已收口|已完成|已发布|已交付|已验证/.test(head)) return 'delivered';
  }
  return 'active';
}

function fallbackCategory(docsRel) {
  if (docsRel.startsWith('knowledge/')) return '文档规范';
  const archived = /^plan\/archive\/v(\d+)/.exec(docsRel);
  if (archived) {
    return { 0: '基础能力', 1: '陪伴体验', 2: '生态与治理', 3: '引擎与资产', 4: '可靠性与性能', 5: '陪伴体验', 6: '剧场与舞台' }[archived[1]] || '基础能力';
  }
  const version = inferVersion(docsRel)?.replace(/^v/, '');
  if (version?.startsWith('7.')) {
    const minor = Number(version.slice(2).replace(/\.\d+$/, ''));
    if ([15, 16, 17, 18].includes(minor)) return '开发治理';
    if (minor === 14) return '体验与配置';
    if ([12, 13].includes(minor)) return '陪伴体验';
    if ([6, 7, 8, 9, 10, 11].includes(minor)) return '桌宠与交互';
    if ([4, 71].includes(minor)) return '引擎与资产';
    if (minor === 5) return '剧场与舞台';
    if (minor === 2) return '可靠性与性能';
    if ([1, 3].includes(minor)) return '记忆与知识';
  }
  if (docsRel.startsWith('film/')) return '剧场与舞台';
  if (docsRel.startsWith('roadmap/')) return '开发治理';
  return '基础能力';
}

function inferCategory(docsRel, title, content, order) {
  const head = content.slice(0, 1500);
  const text = `${docsRel}\n${title}\n${head}`;
  let best = '';
  let bestScore = 0;
  for (const category of order) {
    const rule = CATEGORY_KEYWORDS.find(([name]) => name === category);
    if (!rule) continue;
    let score = 0;
    for (const keyword of rule[1]) {
      if (docsRel.includes(keyword)) score += 3;
      if (title.includes(keyword)) score += 2;
      if (text.includes(keyword)) score += 1;
    }
    if (score > bestScore) {
      best = category;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : fallbackCategory(docsRel);
}

function inferTags(docsRel, title, content, kind, vocabTags) {
  const head = `${title}\n${content.slice(0, 1500)}`;
  const picked = [...(KIND_TAGS[kind] || ['文档'])];
  for (const [tag, pattern] of EXTRA_TAG_RULES) {
    if (pattern.test(head) || pattern.test(docsRel)) picked.push(tag);
  }
  const unique = [...new Set(picked)].filter((tag) => vocabTags.has(tag)).slice(0, 6);
  if (!unique.length) unique.push([...vocabTags][0] || '文档');
  return unique;
}

export function inferEntry(root, repoRel, tax, vocab, order) {
  const docsRel = repoRel.replace(/^docs\//, '');
  const content = fs.readFileSync(path.join(root, repoRel), 'utf8');
  const kind = inferKind(docsRel);
  const title = firstHeading(content, path.posix.basename(docsRel, '.md'));
  const entry = {
    id: docsRel.replace(/\.md$/i, ''),
    kind,
    path: repoRel,
    title,
    category: inferCategory(docsRel, title, content, order),
    tags: inferTags(docsRel, title, content, kind, vocab.tags),
    summary: extractSummary(content, title, docsRel),
    status: inferStatus(docsRel, content),
    sourceHash: `sha256:${sha256Of(content)}`,
    reviewed: false,
  };
  const version = inferVersion(docsRel);
  if (version) entry.version = version;
  return entry;
}
