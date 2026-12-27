// scripts/local-server.mjs
// 로컬 확인용 아주 작은 서버 (Vercel 없이 public/ 정적 파일 + /api/room 함수 실행)
//   실행:  node scripts/local-server.mjs      (기본 http://127.0.0.1:8788)
//   포트 변경:  PORT=9000 node scripts/local-server.mjs
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from '../api/room.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 8788);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', 'http://localhost');

    // 1) /api/room → Vercel 함수 핸들러
    if (u.pathname === '/api/room' || u.pathname === '/api/room.js') {
      req.query = Object.fromEntries(u.searchParams.entries());
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const raw = Buffer.concat(chunks).toString('utf8');
        if (raw) {
          try { req.body = JSON.parse(raw); } catch (e) { req.body = raw; }
        } else {
          req.body = {};
        }
      }
      await handler(req, res);
      return;
    }

    // 2) 정적 파일 (public/)
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Method Not Allowed');
      return;
    }
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    if (rel === '/api' || rel.startsWith('/api/')) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: 'NOT_FOUND', message: 'API 경로를 찾을 수 없어요.' }));
      return;
    }
    const file = path.resolve(PUBLIC_DIR, '.' + path.normalize(rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }
    let data;
    try {
      data = await readFile(file);
    } catch (e) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not Found');
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'SERVER_ERROR', message: String(err && err.message ? err.message : err) }));
  }
});

server.listen(PORT, HOST, () => {
  console.log('🍢 지니의 심야 포장마차 — 2인 대결 로컬 서버');
  console.log('   http://' + HOST + ':' + PORT + '/');
  console.log('   API: http://' + HOST + ':' + PORT + '/api/room');
});
