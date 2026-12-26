import type { Database } from 'better-sqlite3';
import { migrateV001 } from './v001-initial-schema';
import { migrateV002 } from './v002-tools';
import { migrateV003 } from './v003-multimodal';
import { migrateV004 } from './v004-ocr';
import { migrateV005 } from './v005-conversation-summary';
import { migrateV006 } from './v006-memory';
import { migrateV007 } from './v007-message-feedback';
import { migrateV008 } from './v008-mcp-servers';
import { migrateV009 } from './v009-tool-permissions';
import { migrateV010 } from './v010-skills-state';
import { migrateV011 } from './v011-task-runs';
import { migrateV012 } from './v012-flow-studio';
import { migrateV013 } from './v013-flow-serving';
import { migrateV014 } from './v014-voice';
import { migrateV015 } from './v015-assistant-expression';
import { migrateV016 } from './v016-release-polish';
import { migrateV017 } from './v017-knowledge';
import { migrateV018 } from './v018-fts-backfill';
import { migrateV019 } from './v019-agent-collab';
import { migrateV020 } from './v020-agent-roles';
import { migrateV021 } from './v021-assistant-multi-kb';
import { migrateV022 } from './v022-assistant-emotion';
import { migrateV023 } from './v023-emotion-events';
import { migrateV024 } from './v024-events-scheduler';
import { migrateV025 } from './v025-event-triggers';
import { migrateV026 } from './v026-character-cards';
import { migrateV027 } from './v027-stage-scenes';
import { migrateV028 } from './v028-meetings';
import { migrateV029 } from './v029-relationship-milestones';
import { migrateV030 } from './v030-vrm-avatars';
import { migrateV031 } from './v031-mod-installs';
import { migrateV032 } from './v032-motion-assets';
import { migrateV033 } from './v033-motion-segments';
import { migrateV034 } from './v034-assistant-skills';
import { migrateV035 } from './v035-meeting-conclusions';
import { migrateV036 } from './v036-memory-provenance';
import { migrateV037 } from './v037-work-companion';
import { migrateV038 } from './v038-session-events';
import { migrateV039 } from './v039-capability-packs';
import { migrateV040 } from './v040-capability-effects';
import { migrateV041 } from './v041-agent-governance';
import { migrateV042 } from './v042-maintenance';
import { migrateV043 } from './v043-document-structure';
import { migrateV044 } from './v044-stage-plan';
import { migrateV045 } from './v045-conversation-branches';
import { migrateV046 } from './v046-memory-lifecycle';
import { migrateV047 } from './v047-context-facts';
import { migrateV048 } from './v048-memory-event-rollup';
import { migrateV049 } from './v049-document-parse-version';
import { migrateV050 } from './v050-memory-edges';
import { migrateV051 } from './v051-attachment-refs';
import { migrateV052 } from './v052-vrm-voice';
import { migrateV053 } from './v053-task-run-checkpoints';
import { migrateV054 } from './v054-flow-schedules';
import { migrateV055 } from './v055-flow-triggers';
import { migrateV056 } from './v056-multi-schedules';
import { migrateV057 } from './v057-run-reliability';
import { migrateV058 } from './v058-file-snapshots';
import { migrateV059 } from './v059-memory-workspace';
import { migrateV060 } from './v060-memory-verification';
import { migrateV061 } from './v061-avatar-self';
import { migrateV062 } from './v062-self-strategy-lock';
import { migrateV063 } from './v063-self-dates';
import { migrateV064 } from './v064-self-emotion-ownership';
import { migrateV065 } from './v065-messages-fts';
import { migrateV066 } from './v066-messages-fts-rowid';
import { migrateV067 } from './v067-conversation-kind';
import { migrateV068 } from './v068-meeting-memory';
import { migrateV069 } from './v069-story-line';
import { migrateV070 } from './v070-story-review';
import { migrateV071 } from './v071-meeting-story-recall';
import { migrateV072 } from './v072-meeting-turn-runtime';
import { migrateV073 } from './v073-meeting-knowledge';
import { migrateV074 } from './v074-motion-performance';
import { migrateV075 } from './v075-projects';
import { migrateV076 } from './v076-project-working-directory';

interface Migration {
  version: number;
  description: string;
  up: (db: Database) => void;
}

/** 顺序迁移表：新版本在此追加，禁止修改已发布迁移 */
const MIGRATIONS: Migration[] = [
  { version: 1, description: 'initial schema', up: migrateV001 },
  { version: 2, description: 'tool calling: assistant tools + message tool_trace', up: migrateV002 },
  {
    version: 3,
    description: 'multimodal: attachments + message content_parts + document source',
    up: migrateV003,
  },
  {
    version: 4,
    description: 'ocr: documents.ocr_status + ocr_engine',
    up: migrateV004,
  },
  {
    version: 5,
    description: 'conversation compaction: conversations.summary + summary_turns',
    up: migrateV005,
  },
  {
    version: 6,
    description: 'long-term memory: assistants.memory_enabled + memories table',
    up: migrateV006,
  },
  {
    version: 7,
    description: 'message feedback: messages.feedback + feedback_at',
    up: migrateV007,
  },
  {
    version: 8,
    description: 'mcp servers: mcp_servers table (stdio/http)',
    up: migrateV008,
  },
  {
    version: 9,
    description: 'tool permissions: read/write/danger + HITL allow/deny',
    up: migrateV009,
  },
  {
    version: 10,
    description: 'skills: skills_state table (enable/disable references)',
    up: migrateV010,
  },
  {
    version: 11,
    description: 'computer agent: task_runs + task_steps (action log)',
    up: migrateV011,
  },
  {
    version: 12,
    description: 'flow studio: workflows + workflow_versions + workflow_runs + node_executions',
    up: migrateV012,
  },
  {
    version: 13,
    description: 'flow serving: workflow_endpoints + workflow_runs 端点/重放/中断列',
    up: migrateV013,
  },
  {
    version: 14,
    description: 'voice companion: voice_models 下载状态表（设置复用 settings_kv）',
    up: migrateV014,
  },
  {
    version: 15,
    description: 'assistant expression: assistants.expression_enabled 表情指令开关',
    up: migrateV015,
  },
  {
    version: 16,
    description: 'release polish: 老用户 app-settings 回填 hasOnboarded=true（无表结构变更）',
    up: migrateV016,
  },
  {
    version: 17,
    description:
      'knowledge: chunk 页段坐标 + chunks_fts 全文表 + 知识编译三表 + documents 编译状态列（纯加法）',
    up: migrateV017,
  },
  {
    version: 18,
    description: 'knowledge: chunks_fts 存量分片回填（v017 只建空表，升级老库关键词路零行）',
    up: migrateV018,
  },
  {
    version: 19,
    description: 'agents: agent_runs/agent_handoffs 协作运行与交接表 + task_runs/steps 归属列（纯加法）',
    up: migrateV019,
  },
  {
    version: 20,
    description: 'agents: assistants 三角色模型覆盖列 + task_steps.citations_json（纯加法）',
    up: migrateV020,
  },
  {
    version: 21,
    description: 'assistant multi-kb: assistants.knowledge_base_ids JSON 数组列（旧单值回填）',
    up: migrateV021,
  },
  {
    version: 22,
    description: 'assistant emotion: assistant_emotion_states 情绪/关系状态表（每助手一行）',
    up: migrateV022,
  },
  {
    version: 23,
    description: 'assistant emotion: emotion_events 情绪事件流水（不可变追加，无对话原文）',
    up: migrateV023,
  },
  {
    version: 24,
    description:
      'v1.7 events: assistants 人格 4 列 + scheduled_tasks 提醒表 + event_usage 演出流水（纯加法）',
    up: migrateV024,
  },
  {
    version: 25,
    description: 'v1.7 events: event_triggers 自定义短语触发器（纯加法）',
    up: migrateV025,
  },
  {
    version: 26,
    description: 'v1.8 personalize: character_cards 角色卡库 + assistants.card_id（纯加法）',
    up: migrateV026,
  },
  {
    version: 27,
    description: 'v1.9 stage: stage_scenes 舞台场景表（纯加法）',
    up: migrateV027,
  },
  {
    version: 28,
    description: 'v1.9 meeting: meetings + meeting_messages 多助手会议（纯加法）',
    up: migrateV028,
  },
  {
    version: 29,
    description: 'v2.0 relationship: relationship_milestones 共同里程碑达成记录（纯加法）',
    up: migrateV029,
  },
  {
    version: 30,
    description: 'v2.0 M4: vrm_avatars 用户导入 VRM 形象表（纯加法）',
    up: migrateV030,
  },
  {
    version: 31,
    description: 'v2.0 M5: mod_installs .wbfm-pack 导入安装记录表（纯加法）',
    up: migrateV031,
  },
  {
    version: 32,
    description: 'v2.0: motion_assets 用户导入 VRMA 待机动作表（纯加法）',
    up: migrateV032,
  },
  {
    version: 33,
    description: 'v2.2 M0: motion_assets 动作段与情绪档位四列（纯加法）',
    up: migrateV033,
  },
  {
    version: 34,
    description: 'v2.4 M4: assistants.skill_names 助手级技能勾选（纯加法，空=跟随全局）',
    up: migrateV034,
  },
  {
    version: 35,
    description: 'v2.6: meeting_conclusions + meeting_action_items 会议结论与行动项（纯加法）',
    up: migrateV035,
  },
  {
    version: 36,
    description: 'v2.6 M4: memories.source_message_id + recall_count 记忆溯源与召回计数（纯加法）',
    up: migrateV036,
  },
  {
    version: 37,
    description:
      'v2.8: 运行租约 + 完成回投幂等键 + 目标/计划/待办表 + 定时跟进 payload（纯加法）',
    up: migrateV037,
  },
  {
    version: 38,
    description: 'v2.9: session_events 追加式事件日志 + CJK 全文索引（纯加法）',
    up: migrateV038,
  },
  {
    version: 39,
    description: 'v2.10: capability_packs 能力包登记表（纯加法）',
    up: migrateV039,
  },
  {
    version: 40,
    description:
      'v2.11: workflows 来源列 + 剧本/报告卡片/外部代理运行表（纯加法）',
    up: migrateV040,
  },
  {
    version: 41,
    description:
      'v2.13: task_runs 执行模式/工作目录/策略快照/定时来源 + audit_events 审计账本（纯加法）',
    up: migrateV041,
  },
  {
    version: 42,
    description:
      'v2.14: skill_versions 技能版本快照 + skills_state.active_version + workflows.published_version（纯加法）',
    up: migrateV042,
  },
  { version: 43, description: 'v2.19: document_blocks + chunks 章节/表格列 + knowledge_relations（纯加法）', up: migrateV043 },
  { version: 44, description: 'v2.20: 阶段计划表 + stage_plan_json/model_id（纯加法）', up: migrateV044 },
  { version: 45, description: 'v2.21: conversation_branches 分支会话关系/状态/回传（纯加法）', up: migrateV045 },
  { version: 46, description: 'v2.26: memories 生命周期列 + memory_events 审计 + memories_fts（纯加法）', up: migrateV046 },
  { version: 47, description: 'v2.26 P1: conversation_facts + task_checkpoints（纯加法）', up: migrateV047 },
  { version: 48, description: 'v2.28 P1: memory_event_rollups + memory_events.created_at 索引（纯加法）', up: migrateV048 },
  { version: 49, description: 'v2.29 P0: documents.parse_version + 已有结构块元数据回填', up: migrateV049 },
  { version: 50, description: 'v2.31 P0: memory_edges 关系边表（纯加法）', up: migrateV050 },
  { version: 51, description: 'v2.33 P1: attachment_refs 附件引用计数表 + 消息删除触发器（纯加法）', up: migrateV051 },
  { version: 52, description: 'v4.6 M2: vrm_avatars.voice_sid 导入 VRM 声线绑定（可空列）', up: migrateV052 },
  {
    version: 53,
    description: 'v4.7 P1: task_run_checkpoints + agent_runs.resumed_from_run_id（续跑检查点）',
    up: migrateV053,
  },
  {
    version: 54,
    description: 'v4.24 P1: workflow_schedules 定时触发配置（纯加法）',
    up: migrateV054,
  },
  {
    version: 55,
    description: 'v4.25 P1: workflow_triggers 事件触发配置（纯加法）',
    up: migrateV055,
  },
  {
    version: 56,
    description: 'v4.26 P1: 一流程多定时（去 UNIQUE，加 name/timezone，重建表）',
    up: migrateV056,
  },
  {
    version: 57,
    description: 'v5.0: 运行图快照/补偿队列/定时错过计数/触发器密钥密文（纯加法）',
    up: migrateV057,
  },
  {
    version: 58,
    description: 'v5.1: 文件快照元数据表（纯加法）',
    up: migrateV058,
  },
  {
    version: 59,
    description: 'v5.3: 虚拟记忆工作区 nodes/revisions/links/fts/events/reviews（纯加法）',
    up: migrateV059,
  },
  {
    version: 60,
    description: 'v5.4: 记忆验证三列 verification_status/evidence_json/verified_at（纯加法）',
    up: migrateV060,
  },
  {
    version: 61,
    description: 'v5.8: 桌宠自我档案/自传体记忆/心愿/反思/策略/审计（纯加法）',
    up: migrateV061,
  },
  {
    version: 62,
    description: 'v5.9: 自我策略锁定与用户编辑时间（纯加法）',
    up: migrateV062,
  },
  {
    version: 63,
    description: 'v5.10: 自我纪念日（纯加法）',
    up: migrateV063,
  },
  {
    version: 64,
    description: 'v5.13: 情绪/关系/里程碑归属改为 selfKey（重建三表）',
    up: migrateV064,
  },
  {
    version: 65,
    description: 'v5.14: 消息 FTS5 trigram 索引（派生表 + 触发器）',
    up: migrateV065,
  },
  {
    version: 66,
    description: 'v5.21: 消息 FTS 改 external content + rowid（删除 O(1)）',
    up: migrateV066,
  },
  {
    version: 67,
    description: 'v6.3 M4: 会话两态 kind（work/pet，纯加法）',
    up: migrateV067,
  },
  {
    version: 68,
    description: 'v6.20: 会议记忆设置、候选、来源与成员授权（纯加法）',
    up: migrateV068,
  },
  {
    version: 69,
    description: 'v6.21: 故事事件、线索与迁移状态（纯加法）',
    up: migrateV069,
  },
  {
    version: 70,
    description: 'v7.0: 周度故事回顾与来源依赖（纯加法）',
    up: migrateV070,
  },
  {
    version: 71,
    description: 'v7.1: 会议故事回忆开关与消息来源引用（纯加法）',
    up: migrateV071,
  },
  {
    version: 72,
    description: 'v7.2: 会议请求幂等与 turn 运行记录（纯加法，不备份）',
    up: migrateV072,
  },
  {
    version: 73,
    description: 'v7.3: 会议知识授权、来源与调用元数据（纯加法）',
    up: migrateV073,
  },
  { version: 74, description: 'v7.71: 动作稳定身份、指纹与表现元数据（纯加法）', up: migrateV074 },
  { version: 75, description: 'v7.40: 项目成册 projects 表 + conversations 项目/置顶/归档列（纯加法）', up: migrateV075 },
  { version: 76, description: 'v7.42: 项目工作目录绑定（projects.working_directory，纯加法）', up: migrateV076 },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

/** 基于 PRAGMA user_version 的顺序迁移（前向、事务化、幂等）；后续版本只做加法或兼容映射。 */
export function applyMigrations(
  db: Database,
  targetVersion = LATEST_SCHEMA_VERSION,
): { from: number; to: number; applied: number[] } {
  const from = db.pragma('user_version', { simple: true }) as number;
  const pending = MIGRATIONS.filter(
    (m) => m.version > from && m.version <= targetVersion,
  ).sort((a, b) => a.version - b.version);
  for (const migration of pending) {
    const apply = db.transaction(() => {
      migration.up(db);
      db.pragma(`user_version = ${migration.version}`);
    });
    apply();
  }
  return { from, to: targetVersion, applied: pending.map((m) => m.version) };
}

export function getSchemaVersion(db: Database): number {
  return db.pragma('user_version', { simple: true }) as number;
}
