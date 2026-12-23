import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HUMANOID_REST } from '../procedural-to-vrma.mjs';
import {
  REPO_ROOT,
  MODELS,
  PUBLIC_MOTIONS_DIR,
  discoverActions,
  findAction,
  readActionSource,
  bakeActionVrma,
  analyzeAction,
} from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = path.join(HERE, 'index.html');
const DEFAULT_PORT = 43917;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.vrma': 'model/gltf-binary',
  '.vrm': 'model/gltf-binary',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bin': 'application/octet-stream',
};

const vrmaCache = new Map();
const reportCache = new Map();

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

function sendFile(res, filePath) {
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendText(res, 404, '404');
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(filePath).pipe(res);
}

function cachedVrma(actionId) {
  const { action, buffer, mtimeMs } = bakeActionVrma(actionId);
  const key = `${actionId}:${mtimeMs}`;
  let entry = vrmaCache.get(key);
  if (!entry) {
    entry = { buffer };
    vrmaCache.set(key, entry);
  }
  return { action, buffer: entry.buffer, mtimeMs };
}

async function cachedReport(actionId, rig) {
  const action = findAction(actionId);
  let mtimeMs;
  if (action.sourceKind === 'builtin') {
    mtimeMs = fs.statSync(path.join(PUBLIC_MOTIONS_DIR, action.fileRef)).mtimeMs;
  } else {
    mtimeMs = cachedVrma(actionId).mtimeMs;
  }
  const key = `${actionId}:${rig}:${mtimeMs}`;
  if (reportCache.has(key)) return reportCache.get(key);
  const summary = await analyzeAction({ id: actionId, rig });
  reportCache.set(key, summary);
  return summary;
}

function resolveStatic(urlPath) {
  if (urlPath === '/' || urlPath === '/index.html') return INDEX_HTML;
  if (urlPath === '/skeleton.json') return null;
  if (urlPath === '/models/xuetuan.vrm') return MODELS.vrm0;
  if (urlPath === '/models/vrm1.vrm') return MODELS.vrm1;
  if (urlPath.startsWith('/node_modules/')) {
    const nodeRoot = path.join(REPO_ROOT, 'node_modules');
    const target = path.resolve(REPO_ROOT, `.${urlPath}`);
    if (!target.startsWith(nodeRoot + path.sep)) return null;
    return target;
  }
  return null;
}

export function createWorkbenchServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const urlPath = decodeURIComponent(url.pathname);

      if (urlPath === '/skeleton.json') {
        sendJson(res, 200, HUMANOID_REST);
        return;
      }
      if (urlPath === '/api/actions') {
        sendJson(res, 200, { actions: discoverActions() });
        return;
      }
      if (urlPath.startsWith('/sources/') && urlPath.endsWith('.json')) {
        const id = decodeURIComponent(urlPath.slice('/sources/'.length, -'.json'.length));
        try {
          sendJson(res, 200, readActionSource(id).raw);
        } catch (error) {
          sendJson(res, 404, { error: error.message });
        }
        return;
      }
      if (urlPath.startsWith('/motions/') && urlPath.endsWith('.vrma')) {
        const id = decodeURIComponent(urlPath.slice('/motions/'.length, -'.vrma'.length));
        try {
          const action = findAction(id);
          if (action.sourceKind === 'builtin') {
            sendFile(res, path.join(PUBLIC_MOTIONS_DIR, action.fileRef));
            return;
          }
          const { buffer } = cachedVrma(id);
          res.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Cache-Control': 'no-store' });
          res.end(buffer);
        } catch (error) {
          sendJson(res, 404, { error: error.message });
        }
        return;
      }
      if (urlPath.startsWith('/api/report/')) {
        const id = decodeURIComponent(urlPath.slice('/api/report/'.length));
        const rig = url.searchParams.get('rig') || 'vrm0';
        if (!MODELS[rig]) {
          sendJson(res, 400, { error: `未知 rig：${rig}` });
          return;
        }
        try {
          findAction(id);
          const report = await cachedReport(id, rig);
          sendJson(res, 200, report);
        } catch (error) {
          sendJson(res, 404, { error: error.message });
        }
        return;
      }

      sendFile(res, resolveStatic(urlPath));
    } catch (error) {
      sendJson(res, 500, { error: error.message });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  createWorkbenchServer().listen(port, '127.0.0.1', () => {
    console.log(`[motion-workbench] http://127.0.0.1:${port}/`);
  });
}
