/** 备份导出测试辅助（批次 17 从 export.test.ts 外提，守 260 行预警） */
import zlib from 'node:zlib';
import tar from 'tar-stream';

export function collectTarEntries(gz: Buffer): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    const gunzip = zlib.createGunzip();
    const extract = tar.extract();
    const out: Record<string, string> = {};
    extract.on('entry', (header, stream, next) => {
      const chunks: Buffer[] = [];
      stream.on('data', (c: unknown) => chunks.push(c as Buffer));
      stream.on('end', () => {
        out[header.name] = Buffer.concat(chunks).toString('utf-8');
        next();
      });
      stream.on('error', reject);
    });
    extract.on('finish', () => resolve(out));
    gunzip.on('error', reject);
    gunzip.pipe(extract);
    gunzip.end(gz);
  });
}
