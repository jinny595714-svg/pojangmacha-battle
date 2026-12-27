// api/room.js
// 지니의 심야 포장마차 — ⚔️ 2인 매출 대결 룸 API
// Vercel Serverless Function (Node.js · ESM · 외부 패키지 없음 · 표준 fetch + node:crypto)
//
// 저장소 자동 전환
//   1) UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
//      (또는 Vercel KV 이름: KV_REST_API_URL + KV_REST_API_TOKEN)
//      → Upstash Redis REST API, TTL 2시간 (여러 인스턴스에서도 같은 방 공유)
//   2) 환경변수가 없으면 인메모리 Map fallback (로컬 테스트 · 단일 인스턴스용)
//   응답에는 항상 storage: "redis" | "memory", serverNow(서버 epoch ms)가 들어갑니다.
//
// 액션
//   POST ?action=create  { nickname, durationSec }                  → { code, playerId, slot, room }
//   POST ?action=join    { code, nickname }                         → { code, playerId, slot, room }
//   POST ?action=ready   { code, playerId, ready }                  → { room } (둘 다 ready → startAt = now + 3500)
//   POST ?action=sync    { code, playerId, sales, served, combo, bestCombo?, emoji?, final? } → { room }
//   GET  ?action=state&code=XXXX                                    → { room }
//   POST ?action=rematch { code, playerId }                         → { room } (점수 초기화 후 waiting)
//   POST ?action=leave   { code, playerId }                         → { room|null } (방 나가기 — 로비용 보조 액션)

import { randomUUID, randomBytes } from 'node:crypto';

const TTL_SEC = 2 * 60 * 60; // 2시간
const ROOM_KEY_PREFIX = 'poja:room:';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 4자리 영문·숫자 (헷갈리는 0/O/1/I 제외)
const CODE_RE = /^[A-Z0-9]{4}$/;
const MAX_PLAYERS = 2;
const COUNTDOWN_MS = 3500;
const NICK_MAX = 10;
const EMOJI_LIST = ['🔥', '😂', '👏', '⚡'];
const EMOJI_COOLDOWN_MS = 600;
const CONNECTED_WINDOW_MS = 8000;
const DURATION_MIN_SEC = 5;
const DURATION_MAX_SEC = 600;
const DEFAULT_DURATION_SEC = 120;

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const STORAGE_KIND = (REDIS_URL && REDIS_TOKEN) ? 'redis' : 'memory';

/* ============================================================
   저장소 어댑터 — redis(Upstash REST) | memory(Map)
   ============================================================ */
const mem = new Map(); // key → { value: string, exp: epoch ms }

function memPrune(now) {
  if (mem.size < 64) return;
  for (const [k, v] of mem) {
    if (!v || v.exp <= now) mem.delete(k);
  }
}

async function redisCmd(cmd) {
  const r = await fetch(REDIS_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + REDIS_TOKEN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cmd),
  });
  let data = null;
  try { data = await r.json(); } catch (e) { data = null; }
  if (!r.ok || (data && data.error)) {
    throw new Error('redis ' + r.status + ' ' + (data && data.error ? data.error : ''));
  }
  return data ? data.result : null;
}

const store = {
  kind: STORAGE_KIND,

  async get(code) {
    const key = ROOM_KEY_PREFIX + code;
    if (STORAGE_KIND === 'redis') {
      const raw = await redisCmd(['GET', key]);
      if (!raw) return null;
      try { return JSON.parse(raw); } catch (e) { return null; }
    }
    const now = Date.now();
    memPrune(now);
    const e = mem.get(key);
    if (!e || e.exp <= now) { mem.delete(key); return null; }
    try { return JSON.parse(e.value); } catch (err) { return null; }
  },

  // 새 방 저장 (이미 같은 코드가 있으면 null)
  async create(room) {
    const key = ROOM_KEY_PREFIX + room.code;
    const raw = JSON.stringify(room);
    if (STORAGE_KIND === 'redis') {
      const res = await redisCmd(['SET', key, raw, 'EX', String(TTL_SEC), 'NX']);
      return res === 'OK' || res === 1 || res === true;
    }
    const now = Date.now();
    memPrune(now);
    const e = mem.get(key);
    if (e && e.exp > now) return false;
    mem.set(key, { value: raw, exp: now + TTL_SEC * 1000 });
    return true;
  },

  async save(room) {
    const key = ROOM_KEY_PREFIX + room.code;
    const raw = JSON.stringify(room);
    if (STORAGE_KIND === 'redis') {
      await redisCmd(['SET', key, raw, 'EX', String(TTL_SEC)]);
      return true;
    }
    const now = Date.now();
    mem.set(key, { value: raw, exp: now + TTL_SEC * 1000 });
    memPrune(now);
    return true;
  },

  async del(code) {
    const key = ROOM_KEY_PREFIX + code;
    if (STORAGE_KIND === 'redis') {
      await redisCmd(['DEL', key]);
      return true;
    }
    mem.delete(key);
    return true;
  },
};

/* ============================================================
   유틸
   ============================================================ */
function sanitizeNickname(raw) {
  let s = String(raw == null ? '' : raw).normalize('NFKC');
  s = s.replace(/[\u0000-\u001f\u007f<>`"'\\]/g, '').replace(/\s+/g, ' ').trim();
  s = Array.from(s).slice(0, NICK_MAX).join('');
  return s || '사장님';
}

function genCode() {
  const bytes = randomBytes(4);
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return s;
}

function normalizeCode(raw) {
  return String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

function clampInt(v, min, max, def) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function newRoom(code, nickname, durationSec, now) {
  return {
    code,
    durationSec,
    createdAt: now,
    updatedAt: now,
    round: 1,
    status: 'waiting', // waiting | countdown | playing | finished
    startAt: null,
    playEndAt: null,
    endedAt: null,
    emojiSeq: 0,
    players: [
      newPlayer(nickname, now),
    ],
  };
}

function newPlayer(nickname, now) {
  return {
    id: randomUUID(),
    nickname,
    ready: false,
    sales: 0,
    served: 0,
    combo: 0,
    bestCombo: 0,
    final: false,
    emoji: null,
    joinedAt: now,
    lastSyncAt: now,
  };
}

// 시간이 지나면 자동으로 countdown → playing → finished 로 넘어갑니다.
function normalize(room, now) {
  if (!room) return room;
  if (room.status === 'countdown' && room.startAt && now >= room.startAt) {
    room.status = 'playing';
    room.playEndAt = room.startAt + room.durationSec * 1000;
  }
  if (room.status === 'playing' && room.playEndAt && now >= room.playEndAt) {
    room.status = 'finished';
    room.endedAt = room.playEndAt;
  }
  return room;
}

function computeResult(room) {
  const ps = room.players || [];
  let winnerSlot = null; // null → 무승부 (또는 2명 미만)
  if (ps.length === 2) {
    const [a, b] = ps;
    if (a.sales !== b.sales) winnerSlot = a.sales > b.sales ? 0 : 1;
    else if (a.served !== b.served) winnerSlot = a.served > b.served ? 0 : 1;
    else winnerSlot = null;
  }
  return {
    draw: winnerSlot === null,
    winnerSlot,
    endedAt: room.endedAt || null,
    durationSec: room.durationSec,
    round: room.round,
    players: ps.map((p, i) => ({
      slot: i,
      nickname: p.nickname,
      sales: p.sales,
      served: p.served,
      bestCombo: p.bestCombo,
      final: !!p.final,
    })),
  };
}

// 공개용 방 뷰 (playerId 같은 비밀 토큰은 넣지 않음)
function publicView(room, now) {
  normalize(room, now);
  const ps = room.players || [];
  return {
    code: room.code,
    durationSec: room.durationSec,
    round: room.round,
    status: room.status,
    startAt: room.startAt,
    playEndAt: room.playEndAt,
    endedAt: room.endedAt,
    bothReady: ps.length === 2 && ps.every((p) => !!p.ready),
    players: ps.map((p, i) => ({
      slot: i,
      nickname: p.nickname,
      ready: !!p.ready,
      sales: p.sales,
      served: p.served,
      combo: p.combo,
      bestCombo: p.bestCombo,
      final: !!p.final,
      connected: now - (p.lastSyncAt || p.joinedAt) < CONNECTED_WINDOW_MS,
      emoji: p.emoji ? { value: p.emoji.value, at: p.emoji.at, seq: p.emoji.seq } : null,
    })),
    result: room.status === 'finished' ? computeResult(room) : null,
  };
}

function resetPlayersForNewRound(room) {
  room.players.forEach((p) => {
    p.ready = false;
    p.sales = 0;
    p.served = 0;
    p.combo = 0;
    p.bestCombo = 0;
    p.final = false;
    p.emoji = null;
  });
  room.startAt = null;
  room.playEndAt = null;
  room.endedAt = null;
  room.emojiSeq = 0;
}

function findPlayer(room, playerId) {
  if (!playerId) return -1;
  return room.players.findIndex((p) => p.id === playerId);
}

/* ============================================================
   HTTP 응답
   ============================================================ */
function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.end(body);
}

function fail(res, status, error, message) {
  send(res, status, { ok: false, error, message, storage: STORAGE_KIND, serverNow: Date.now() });
}

async function readBody(req) {
  if (req.body != null) {
    if (typeof req.body === 'string') {
      try { return JSON.parse(req.body); } catch (e) { return {}; }
    }
    if (Buffer.isBuffer(req.body)) {
      try { return JSON.parse(req.body.toString('utf8')); } catch (e) { return {}; }
    }
    return req.body;
  }
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) return {};
    try { return JSON.parse(raw); } catch (e) { return {}; }
  } catch (e) {
    return {};
  }
}

/* ============================================================
   액션 핸들러
   ============================================================ */
async function actCreate(res, body) {
  const now = Date.now();
  const nickname = sanitizeNickname(body.nickname);
  const durationSec = clampInt(body.durationSec, DURATION_MIN_SEC, DURATION_MAX_SEC, DEFAULT_DURATION_SEC);

  let code = '';
  let room = null;
  let created = false;
  for (let attempt = 0; attempt < 12; attempt++) {
    code = genCode();
    room = newRoom(code, nickname, durationSec, now);
    if (await store.create(room)) { created = true; break; }
  }
  if (!created) {
    return fail(res, 503, 'CODE_EXHAUSTED', '방 코드를 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  const player = room.players[0];
  player.lastSyncAt = now;
  return send(res, 200, {
    ok: true,
    code,
    playerId: player.id,
    slot: 0,
    room: publicView(room, now),
    storage: STORAGE_KIND,
    serverNow: now,
  });
}

async function actJoin(res, body) {
  const now = Date.now();
  const code = normalizeCode(body.code);
  if (!CODE_RE.test(code)) {
    return fail(res, 400, 'INVALID_CODE', '방 코드는 영문·숫자 4자리예요.');
  }
  const room = await store.get(code);
  if (!room) {
    return fail(res, 404, 'ROOM_NOT_FOUND', '방을 찾을 수 없어요. 코드를 다시 확인해 주세요.');
  }
  normalize(room, now);
  if (room.players.length >= MAX_PLAYERS) {
    return fail(res, 409, 'ROOM_FULL', '방이 가득 찼어요 (2명 정원). 새 방을 만들어 주세요.');
  }
  if (room.status !== 'waiting') {
    return fail(res, 409, 'ROOM_IN_PROGRESS', '이미 대결이 시작된 방이에요.');
  }
  const nickname = sanitizeNickname(body.nickname);
  const player = newPlayer(nickname, now);
  room.players.push(player);
  room.updatedAt = now;
  await store.save(room);
  return send(res, 200, {
    ok: true,
    code,
    playerId: player.id,
    slot: room.players.length - 1,
    room: publicView(room, now),
    storage: STORAGE_KIND,
    serverNow: now,
  });
}

async function actReady(res, body) {
  const now = Date.now();
  const code = normalizeCode(body.code);
  const room = code ? await store.get(code) : null;
  if (!room) return fail(res, 404, 'ROOM_NOT_FOUND', '방을 찾을 수 없어요. 코드를 다시 확인해 주세요.');
  normalize(room, now);
  const idx = findPlayer(room, body.playerId);
  if (idx < 0) return fail(res, 403, 'PLAYER_NOT_FOUND', '이 방의 참가자가 아니에요.');

  if (room.status === 'finished') {
    return fail(res, 409, 'ROUND_FINISHED', '대결이 끝났어요. 리매치를 눌러 주세요.');
  }
  if (room.status === 'playing') {
    return fail(res, 409, 'ROUND_PLAYING', '이미 대결 중이에요.');
  }

  const want = body.ready !== false; // 기본 true
  room.players[idx].ready = want;

  const both = room.players.length === MAX_PLAYERS && room.players.every((p) => !!p.ready);

  if (room.status === 'countdown') {
    if (!both) {
      // 카운트다운 도중 한 명이 준비 취소 → 다시 대기
      room.status = 'waiting';
      room.startAt = null;
    }
  } else if (room.status === 'waiting' && both) {
    // 새 라운드 시작: 점수 초기화 후 3.5초 카운트다운
    resetPlayersForNewRound(room);
    room.players.forEach((p) => { p.ready = true; });
    room.status = 'countdown';
    room.startAt = now + COUNTDOWN_MS;
  }

  room.updatedAt = now;
  await store.save(room);
  return send(res, 200, { ok: true, room: publicView(room, now), storage: STORAGE_KIND, serverNow: now });
}

async function actSync(res, body) {
  const now = Date.now();
  const code = normalizeCode(body.code);
  const room = code ? await store.get(code) : null;
  if (!room) return fail(res, 404, 'ROOM_NOT_FOUND', '방을 찾을 수 없어요. 코드를 다시 확인해 주세요.');
  normalize(room, now);
  const idx = findPlayer(room, body.playerId);
  if (idx < 0) return fail(res, 403, 'PLAYER_NOT_FOUND', '이 방의 참가자가 아니에요.');

  const p = room.players[idx];
  if (body.sales !== undefined) p.sales = clampInt(body.sales, 0, 999999999, p.sales);
  if (body.served !== undefined) p.served = clampInt(body.served, 0, 999999, p.served);
  if (body.combo !== undefined) p.combo = clampInt(body.combo, 0, 999999, p.combo);
  if (body.bestCombo !== undefined) p.bestCombo = clampInt(body.bestCombo, p.combo, 999999, Math.max(p.bestCombo, p.combo));
  else if (p.combo > p.bestCombo) p.bestCombo = p.combo;
  if (body.final !== undefined) p.final = !!body.final;
  p.lastSyncAt = now;

  // 응원/도발 이모지 (대결 중에만, 0.6초 쿨다운)
  if (typeof body.emoji === 'string' && EMOJI_LIST.indexOf(body.emoji) >= 0) {
    const lastAt = p.emoji ? p.emoji.at : 0;
    if (room.status === 'playing' && now - lastAt >= EMOJI_COOLDOWN_MS) {
      room.emojiSeq = (room.emojiSeq || 0) + 1;
      p.emoji = { value: body.emoji, at: now, seq: room.emojiSeq };
    }
  }

  room.updatedAt = now;
  await store.save(room);
  return send(res, 200, { ok: true, room: publicView(room, now), storage: STORAGE_KIND, serverNow: now });
}

async function actState(res, query, body) {
  const now = Date.now();
  const code = normalizeCode(query.get('code') || (body && body.code));
  const room = code ? await store.get(code) : null;
  if (!room) return fail(res, 404, 'ROOM_NOT_FOUND', '방을 찾을 수 없어요. 코드를 다시 확인해 주세요.');
  normalize(room, now);
  return send(res, 200, { ok: true, room: publicView(room, now), storage: STORAGE_KIND, serverNow: now });
}

async function actRematch(res, body) {
  const now = Date.now();
  const code = normalizeCode(body.code);
  const room = code ? await store.get(code) : null;
  if (!room) return fail(res, 404, 'ROOM_NOT_FOUND', '방을 찾을 수 없어요. 코드를 다시 확인해 주세요.');
  normalize(room, now);
  const idx = findPlayer(room, body.playerId);
  if (idx < 0) return fail(res, 403, 'PLAYER_NOT_FOUND', '이 방의 참가자가 아니에요.');
  if (room.status !== 'finished') {
    return fail(res, 409, 'NOT_FINISHED', '아직 대결이 끝나지 않았어요.');
  }
  resetPlayersForNewRound(room);
  room.status = 'waiting';
  room.round = (room.round || 1) + 1;
  room.updatedAt = now;
  await store.save(room);
  return send(res, 200, { ok: true, room: publicView(room, now), storage: STORAGE_KIND, serverNow: now });
}

async function actLeave(res, body) {
  const now = Date.now();
  const code = normalizeCode(body.code);
  const room = code ? await store.get(code) : null;
  if (!room) return fail(res, 404, 'ROOM_NOT_FOUND', '방을 찾을 수 없어요. 코드를 다시 확인해 주세요.');
  normalize(room, now);
  const idx = findPlayer(room, body.playerId);
  if (idx < 0) return fail(res, 403, 'PLAYER_NOT_FOUND', '이 방의 참가자가 아니에요.');

  room.players.splice(idx, 1);
  if (room.players.length === 0) {
    await store.del(room.code);
    return send(res, 200, { ok: true, room: null, deleted: true, storage: STORAGE_KIND, serverNow: now });
  }
  if (room.status === 'countdown') {
    room.status = 'waiting';
    room.startAt = null;
  }
  room.players.forEach((p) => { p.ready = false; });
  room.updatedAt = now;
  await store.save(room);
  return send(res, 200, { ok: true, room: publicView(room, now), storage: STORAGE_KIND, serverNow: now });
}

/* ============================================================
   Vercel Serverless Entry
   ============================================================ */
export default async function handler(req, res) {
  const method = (req.method || 'GET').toUpperCase();
  let url;
  try { url = new URL(req.url || '/', 'http://localhost'); } catch (e) { url = new URL('http://localhost/'); }
  const query = url.searchParams;
  const body = method === 'GET' || method === 'HEAD' ? {} : await readBody(req);
  let action = String(query.get('action') || (body && body.action) || '').toLowerCase();
  if (method === 'GET' && !action) action = 'state';

  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    res.end();
    return;
  }

  try {
    switch (action) {
      case 'create':
        if (method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST로 요청해 주세요.');
        return await actCreate(res, body || {});
      case 'join':
        if (method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST로 요청해 주세요.');
        return await actJoin(res, body || {});
      case 'ready':
        if (method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST로 요청해 주세요.');
        return await actReady(res, body || {});
      case 'sync':
        if (method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST로 요청해 주세요.');
        return await actSync(res, body || {});
      case 'rematch':
        if (method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST로 요청해 주세요.');
        return await actRematch(res, body || {});
      case 'leave':
        if (method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST로 요청해 주세요.');
        return await actLeave(res, body || {});
      case 'state':
        return await actState(res, query, body || {});
      default:
        return fail(res, 400, 'UNKNOWN_ACTION', '알 수 없는 요청이에요. (action=create|join|ready|sync|state|rematch|leave)');
    }
  } catch (err) {
    return fail(res, 502, 'STORAGE_ERROR', '저장소 연결에 실패했어요. 잠시 후 다시 시도해 주세요.');
  }
}
