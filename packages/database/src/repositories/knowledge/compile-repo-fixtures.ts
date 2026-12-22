/** 编译仓储测试夹具（批次 22 从 compile-repo.test.ts 外提，守 260 行预警） */
import Database from 'better-sqlite3';
import { applyMigrations } from '../../migrations/runner';
import type { CompilationInput } from '../index';

export function setupDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  applyMigrations(db);
  db.prepare(
    `INSERT INTO knowledge_bases(id,name,chunk_overlap,created_at,updated_at)
     VALUES('kb','库', 20, 't','t')`,
  ).run();
  for (const id of ['d1', 'd2']) {
    db.prepare(
      `INSERT INTO documents(id,knowledge_base_id,filename,file_type,byte_size,content_hash,created_at)
       VALUES(?, 'kb', ?, 'txt', 1, 'h', 't')`,
    ).run(id, `${id}.txt`);
    db.prepare(
      `INSERT INTO document_chunks(document_id,ordinal,content,page_no,paragraph_no,created_at)
       VALUES(?,0,'分片内容',1,1,'t')`,
    ).run(id);
  }
  return db;
}

export function entity(name: string, normalized: string, docId: string, extra?: {
  aliases?: string[];
  context?: string;
}): CompilationInput['entities'][number] {
  return {
    name,
    normalizedName: normalized,
    kind: 'product',
    aliases: extra?.aliases ?? [],
    description: extra?.context ?? '原句描述',
    mentions: [
      { context: extra?.context ?? `${name} 是一个实体。`, chunkId: 1, pageNo: 1, paragraphNo: 1 },
    ],
  };
}

export function compilation(docId: string, entities: CompilationInput['entities']): CompilationInput {
  return {
    knowledgeBaseId: 'kb',
    documentId: docId,
    summary: {
      tldr: '文档摘要原句。',
      bullets: ['要点一。', '要点二。'],
      keyTerms: ['混合检索', 'qwen2.5'],
      extractor: 'rule',
    },
    entities,
  };
}
