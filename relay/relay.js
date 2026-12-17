// 레이드 중계 서버 (relay): 같은 방의 태블릿끼리 메시지를 전달만 한다. 게임 규칙은 모른다 (보스는 방장 태블릿이 돌린다).
// 의존성 없는 WebSocket 서버. server.js 가 같은 포트에 붙여 쓰고, 따로 띄울 수도 있다: node relay/relay.js (PORT, 기본 8787)
//
// 클라이언트 → 중계
//   { t: 'create', member, kind }      방 만들기 (만든 사람이 방장). member = 태블릿이 정한 임의 id. kind = 'raid' | 'tower'
//   { t: 'join', room, member, kind }  방 들어가기 (같은 member 로 다시 들어오면 이어서).
//                                      다른 모드의 방이거나, 아무도 없는 방에 처음 오는 사람이면 'no-room'
//   { t: 'leave' }                     방에서 나간다 (끊김과 달리 바로 빠진다. 방장이면 바로 넘긴다)
//                                      다른 방을 만들거나 들어가도 앞의 방에서는 빠진다: 한 사람은 한 방에만
//   { t: 'send', to, data }            to = member id 또는 '*' (나를 뺀 모두)
//   { t: 'ping', at }                  → { t: 'pong', at }
//   { t: 'info', open, name, players, detail }  방장만: 방 목록에 보일 내용. open = 판 중이 아니라 들어와도 된다
//   { t: 'list', kind }                → { t: 'rooms', rooms: [{ code, kind, name, players, detail }] }  열린 방 목록 (kind 가 없으면 모든 모드)
//   { t: 'lookup', room }              → { t: 'lookup', room, kind }  그 번호의 방이 어떤 모드인지 (없으면 kind: null). 방 번호로 들어갈 때
//   { t: 'admin', key, op, values }    관리 화면(admin.html)만. op = 'get' | 'set' (values = 서버 난이도 값 전체)
//                                      → { t: 'admin', ok, values, savedAt, status } 또는 { t: 'admin', ok: false, reason: 'bad-key' }
//                                      열쇠를 ADMIN_TRIES 번 틀린 연결은 닫는다
//                                      op = 'sessions' → { t: 'sessions', records, total, bytes } 판 기록 (최근 SESSIONS_SEND 개)
//                                      op = 'sessions-archive' → 판 기록 파일을 날짜 붙인 이름으로 옮기고 새로 시작한다
//   { t: 'log', records }              판 기록 (js/session-log.js) → { t: 'logged', ids } 받은 id (이미 있던 것 포함: 기기는 대기열에서 지운다)
// 중계 → 클라이언트
//   { t: 'welcome', room, host, members }   members = [{ id, connected }]
//   { t: 'members', host, members }         누가 들어오고 나가거나 방장이 바뀌면
//   { t: 'msg', from, data }
//   { t: 'error', reason }                  'no-room' | 'room-full' | 'bad-message'
//   { t: 'tuning', values }                 서버 난이도 값 (js/tuning.js). 붙자마자, 그리고 관리 화면에서 바꿀 때마다 모두에게
// 방장 연결이 HOST_GRACE_MS 넘게 끊기면 가장 먼저 들어온 연결된 사람이 방장이 된다. 아무도 없는 방은 ROOM_IDLE_MS 뒤에 지운다.
// 다른 사람이 연결되어 있는 방에서 MEMBER_GONE_MS 넘게 끊긴 사람은 빠진다 (새로 고치거나 창을 닫은 태블릿).
// 모두 끊긴 방에서는 빼지 않는다: 와이파이가 다 같이 끊겼다 돌아와도 같은 방에 다시 들어간다.
// 서버 난이도 값과 관리 열쇠는 DATA_DIR (RELAY_DATA, 기본 저장소의 .relay/, git 이 무시한다) 에 둔다:
//   tuning.json   { values, savedAt }. 중계는 값의 뜻을 모른다 (모드: { 'KEY' | 'KEY.i': 수 }) — 범위는 태블릿이 맞춘다
//   sessions.jsonl 판 기록 한 줄에 하나 (밸런스 조정용. 이름·반·번호 없음). 중계는 모양과 크기만 본다
//   admin-key.txt 관리 열쇠 (ADMIN_KEY 가 없으면 시작할 때 만든다). 고치면 다시 띄우지 않아도 다음 관리 메시지부터 새 열쇠
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const HOST_GRACE_MS = 4000;
const ROOM_IDLE_MS = 10 * 60 * 1000;
const MEMBER_GONE_MS = 30 * 1000;
const MAX_MEMBERS = 30;
const MAX_ROOMS = 2000;
const MAX_MESSAGE_BYTES = 64 * 1024;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DATA_DIR = process.env.RELAY_DATA || path.join(__dirname, '..', '.relay');
const ADMIN_TRIES = 5;
const MAX_TUNING_BYTES = 16 * 1024;
const SESSIONS_FILE = 'sessions.jsonl';
const MAX_RECORD_BYTES = 32 * 1024;
const MAX_SESSIONS_BYTES = 200 * 1024 * 1024; // 넘으면 더 받지 않는다 (관리 화면에서 보관하고 비운다)
const LOG_PER_MINUTE = 600;                   // 연결 하나가 1분에 보낼 수 있는 기록
const SESSIONS_SEND = 5000;
const LOG_KINDS = new Set(['game', 'rating', 'balance']);

const rooms = new Map(); // code → { code, host, members: Map id → { id, socket, joinedAt }, hostTimer, idleTimer }
const sockets = new Set(); // 지금 붙어 있는 모든 연결 (방에 없는 방 목록·관리 화면 포함)

function newRoomCode() {
  for (let tries = 0; tries < 100; tries++) {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return null;
}

// ---------- WebSocket (RFC 6455, 텍스트 메시지만) ----------
function frame(text) {
  const payload = Buffer.from(text);
  const length = payload.length;
  const header = length < 126 ? Buffer.from([0x81, length])
    : length < 65536 ? Buffer.from([0x81, 126, length >> 8, length & 255])
      : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(length)); return b; })()]);
  return Buffer.concat([header, payload]);
}

function controlFrame(opcode, payload = Buffer.alloc(0)) {
  return Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload]);
}

class Socket {
  constructor(tcp, onText, onClose) {
    this.tcp = tcp;
    this.buffer = Buffer.alloc(0);
    this.open = true;
    this.onText = onText;
    this.onClose = onClose;
    this.alive = true;
    tcp.setNoDelay(true);
    tcp.on('data', (chunk) => this.receive(chunk));
    tcp.on('close', () => this.closed());
    tcp.on('error', () => this.closed());
  }

  send(message) {
    if (this.open) this.tcp.write(frame(typeof message === 'string' ? message : JSON.stringify(message)));
  }

  close() {
    if (!this.open) return;
    try { this.tcp.write(controlFrame(0x8)); } catch { /* 이미 끊김 */ }
    this.tcp.end();
    this.closed();
  }

  closed() {
    if (!this.open) return;
    this.open = false;
    this.tcp.destroy();
    this.onClose(this);
  }

  receive(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const first = this.buffer[0];
      const second = this.buffer[1];
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        length = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      if (length > MAX_MESSAGE_BYTES || !masked) return this.close(); // 브라우저는 늘 가린다(mask)
      if (this.buffer.length < offset + 4 + length) return;
      const mask = this.buffer.subarray(offset, offset + 4);
      const payload = Buffer.from(this.buffer.subarray(offset + 4, offset + 4 + length));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      this.buffer = this.buffer.subarray(offset + 4 + length);
      this.alive = true;
      if (opcode === 0x1) this.onText(this, payload.toString('utf8'));
      else if (opcode === 0x8) return this.close();
      else if (opcode === 0x9) this.tcp.write(controlFrame(0xA, payload));
      // 0xA (pong), 이어 붙인 조각(0x0) 은 무시: 브라우저는 작은 메시지를 나누지 않는다
    }
  }
}

// ---------- 서버 난이도 값과 관리 열쇠 ----------
let tuning = null; // { values, savedAt } (처음 쓸 때 파일에서 읽는다)
let key = null;
let keyStamp = null; // 마지막으로 읽은 열쇠 파일의 고친 시각·크기

function readTuning() {
  if (tuning) return tuning;
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'tuning.json'), 'utf8'));
    tuning = { values: cleanTuningValues(saved.values), savedAt: Number(saved.savedAt) || null };
  } catch {
    tuning = { values: {}, savedAt: null };
  }
  return tuning;
}

function saveTuning(values) {
  tuning = { values, savedAt: Date.now() };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'tuning.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(tuning, null, 2));
  fs.renameSync(file + '.tmp', file);
}

// 모양만 본다: { 모드(소문자): { 'KEY' | 'KEY.i': 유한한 수 } }. 맞지 않는 것은 버린다
function cleanTuningValues(values) {
  const clean = {};
  if (!values || typeof values !== 'object' || Array.isArray(values)) return clean;
  for (const [mode, fields] of Object.entries(values).slice(0, 10)) {
    if (!/^[a-z]{1,20}$/.test(mode) || !fields || typeof fields !== 'object' || Array.isArray(fields)) continue;
    const kept = {};
    for (const [id, value] of Object.entries(fields).slice(0, 200)) {
      if (/^[A-Z][A-Z0-9_]{0,39}(\.\d{1,2})?$/.test(id) && typeof value === 'number' && Number.isFinite(value)) kept[id] = value;
    }
    if (Object.keys(kept).length) clean[mode] = kept;
  }
  return clean;
}

// 관리 열쇠: ADMIN_KEY, 없으면 DATA_DIR/admin-key.txt. 부를 때마다 파일이 바뀌었는지 보고 (고친 시각·크기) 바뀌었으면 다시 읽는다.
// 파일이 비었거나 없으면 지금 열쇠를 그대로 쓴다 (편집기가 저장하는 사이 잠깐 그럴 수 있다). 열쇠가 아직 없을 때만 새로 만든다
function adminKey() {
  if (process.env.ADMIN_KEY) return process.env.ADMIN_KEY;
  const file = path.join(DATA_DIR, 'admin-key.txt');
  let stat = null;
  try { stat = fs.statSync(file); } catch { /* 없음 */ }
  const stamp = stat && `${stat.mtimeMs}:${stat.size}`;
  if (stamp && stamp !== keyStamp) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8').trim(); } catch { /* 저장하는 중 */ }
    if (text) {
      if (key && text !== key) console.log(`${new Date().toISOString()} 관리 열쇠가 바뀌었다 (${file})`);
      key = text;
      keyStamp = stamp;
    }
  }
  if (!key) {
    key = crypto.randomBytes(12).toString('base64url');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, key + '\n');
    try { const made = fs.statSync(file); keyStamp = `${made.mtimeMs}:${made.size}`; } catch { /* 다음에 다시 읽는다 */ }
  }
  return key;
}

function keyMatches(given) {
  if (typeof given !== 'string') return false;
  const want = Buffer.from(adminKey());
  const got = Buffer.from(given);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function tuningMessage() {
  return JSON.stringify({ t: 'tuning', values: readTuning().values });
}

// 관리 화면이 보는 지금 상태: 붙은 연결 수와 방들
function serverStatus() {
  return {
    sockets: sockets.size,
    rooms: [...rooms.values()].map((room) => ({
      code: room.code,
      kind: room.kind,
      members: room.members.size,
      connected: [...room.members.values()].filter((member) => member.socket).length,
      open: !!room.info?.open,
      name: room.info?.name || '',
      detail: room.info?.detail || '',
    })),
  };
}

function handleAdmin(socket, message) {
  if (!keyMatches(message.key)) {
    socket.badKeys = (socket.badKeys || 0) + 1;
    socket.send({ t: 'admin', ok: false, reason: 'bad-key' });
    if (socket.badKeys >= ADMIN_TRIES) socket.close();
    return;
  }
  if (message.op === 'sessions') return socket.send(sessionsMessage());
  if (message.op === 'sessions-archive') {
    archiveSessions();
    return socket.send(sessionsMessage());
  }
  if (message.op === 'set') {
    const values = cleanTuningValues(message.values);
    if (JSON.stringify(values).length > MAX_TUNING_BYTES) return socket.send({ t: 'admin', ok: false, reason: 'too-big' });
    try {
      saveTuning(values);
    } catch (error) {
      return socket.send({ t: 'admin', ok: false, reason: 'save-failed', detail: String(error.message || error).slice(0, 200) });
    }
    const out = tuningMessage();
    for (const other of sockets) other.send(out);
  }
  const { values, savedAt } = readTuning();
  socket.send({ t: 'admin', ok: true, op: message.op === 'set' ? 'set' : 'get', values, savedAt, status: serverStatus() });
}

// ---------- 판 기록 (밸런스 조정용, js/session-log.js) ----------
let sessionIds = null; // 받은 기록 id (같은 기록을 두 번 적지 않는다)
const sessionsPath = () => path.join(DATA_DIR, SESSIONS_FILE);

function readSessions() {
  try { return fs.readFileSync(sessionsPath(), 'utf8').split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }); } catch { return []; }
}

function knownIds() {
  if (!sessionIds) sessionIds = new Set(readSessions().map((record) => record.id));
  return sessionIds;
}

function handleLog(socket, message) {
  if (!Array.isArray(message.records)) return;
  const now = Date.now();
  if (!socket.logWindow || now - socket.logWindow.at > 60000) socket.logWindow = { at: now, count: 0 };
  if (socket.logWindow.count >= LOG_PER_MINUTE) return; // 답하지 않는다: 기기가 나중에 다시 보낸다
  const ids = knownIds();
  const accepted = [];
  const lines = [];
  for (const record of message.records.slice(0, 200)) {
    if (!record || typeof record !== 'object' || Array.isArray(record) || !LOG_KINDS.has(record.kind)) continue;
    if (typeof record.id !== 'string' || !/^[\w.-]{4,80}$/.test(record.id)) continue;
    socket.logWindow.count++;
    accepted.push(record.id);
    if (ids.has(record.id)) continue;
    const text = JSON.stringify({ ...record, receivedAt: now });
    if (text.length > MAX_RECORD_BYTES) continue; // 너무 크면 버린다 (다시 보내지 않게 받은 것으로 친다)
    ids.add(record.id);
    lines.push(text);
  }
  if (lines.length) {
    let size = 0;
    try { size = fs.statSync(sessionsPath()).size; } catch { /* 처음 */ }
    if (size > MAX_SESSIONS_BYTES) return; // 꽉 찼다: 기기의 대기열에 남긴다
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.appendFileSync(sessionsPath(), lines.join('\n') + '\n');
    } catch {
      return;
    }
  }
  socket.send({ t: 'logged', ids: accepted });
}

function sessionsMessage() {
  const all = readSessions();
  let bytes = 0;
  try { bytes = fs.statSync(sessionsPath()).size; } catch { /* 없음 */ }
  return { t: 'sessions', records: all.slice(-SESSIONS_SEND), total: all.length, bytes };
}

function archiveSessions() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  try { fs.renameSync(sessionsPath(), path.join(DATA_DIR, `sessions-${stamp}.jsonl`)); } catch { /* 없었다 */ }
}

// ---------- 방 ----------
function memberList(room) {
  return [...room.members.values()].map((member) => ({ id: member.id, connected: !!member.socket }));
}

function announce(room) {
  const message = JSON.stringify({ t: 'members', host: room.host, members: memberList(room) });
  for (const member of room.members.values()) member.socket?.send(message);
}

function touchIdle(room) {
  clearTimeout(room.idleTimer);
  const anyone = [...room.members.values()].some((member) => member.socket);
  if (!anyone) room.idleTimer = setTimeout(() => rooms.delete(room.code), ROOM_IDLE_MS);
}

// 방장이 HOST_GRACE_MS 안에 돌아오지 않으면 가장 먼저 들어온 연결된 사람에게 넘긴다
function handOffLater(room) {
  clearTimeout(room.hostTimer);
  room.hostTimer = setTimeout(() => {
    room.hostTimer = null;
    if (room.members.get(room.host)?.socket) return;
    const next = [...room.members.values()].filter((candidate) => candidate.socket).sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (next) {
      room.host = next.id;
      announce(room);
    }
  }, HOST_GRACE_MS);
}

function enter(room, memberId, socket) {
  const existing = room.members.get(memberId);
  if (existing?.socket && existing.socket !== socket) {
    existing.socket.room = null; // 예전 연결은 조용히 닫는다 (같은 태블릿이 다시 들어옴)
    existing.socket.close();
  }
  if (socket.room && socket.room !== room) removeMember(socket.room, socket.member); // 이 연결이 있던 다른 방에서는 빠진다
  room.members.set(memberId, { id: memberId, socket, joinedAt: existing?.joinedAt ?? Date.now(), goneAt: null });
  socket.room = room;
  socket.member = memberId;
  if (room.host === memberId) {
    clearTimeout(room.hostTimer);
    room.hostTimer = null;
  } else if (!room.members.get(room.host)?.socket && !room.hostTimer) {
    handOffLater(room); // 모두 끊겼던 방에 팀원이 먼저 돌아왔다: 방장을 기다렸다가 넘긴다
  }
  touchIdle(room);
  socket.send({ t: 'welcome', room: room.code, host: room.host, members: memberList(room) });
  announce(room);
}

function leave(socket) {
  const room = socket.room;
  if (!room) return;
  const member = room.members.get(socket.member);
  if (!member || member.socket !== socket) return;
  member.socket = null;
  member.goneAt = Date.now();
  if (room.host === member.id) handOffLater(room);
  touchIdle(room);
  announce(room);
}

// 방에서 빼낸다 (나가기, 다른 방으로 옮기기, 오래 끊김). 방장이면 바로 넘기고, 아무도 안 남으면 방을 지운다
function removeMember(room, memberId) {
  const member = room.members.get(memberId);
  if (!member) return;
  room.members.delete(memberId);
  if (member.socket?.room === room) member.socket.room = null;
  if (!room.members.size) {
    clearTimeout(room.hostTimer);
    clearTimeout(room.idleTimer);
    rooms.delete(room.code);
    return;
  }
  if (room.host === memberId) {
    const people = [...room.members.values()].sort((a, b) => (!!b.socket - !!a.socket) || a.joinedAt - b.joinedAt);
    room.host = people[0].id;
    clearTimeout(room.hostTimer);
    room.hostTimer = null;
    if (!room.members.get(room.host).socket) handOffLater(room); // 남은 사람이 모두 끊겨 있다: 먼저 돌아오는 사람에게
  }
  touchIdle(room);
  announce(room);
}

// 다른 사람이 연결되어 있는 방에서 오래 끊긴 사람을 뺀다
function pruneGone() {
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    if (![...room.members.values()].some((member) => member.socket)) continue;
    for (const member of [...room.members.values()]) {
      if (!member.socket && member.goneAt && now - member.goneAt > MEMBER_GONE_MS) removeMember(room, member.id);
    }
  }
}

function handle(socket, text) {
  let message;
  try { message = JSON.parse(text); } catch { return socket.send({ t: 'error', reason: 'bad-message' }); }
  const memberId = typeof message.member === 'string' ? message.member.slice(0, 40) : null;
  if (message.t === 'ping') {
    socket.send({ t: 'pong', at: message.at });
  } else if (message.t === 'admin') {
    handleAdmin(socket, message);
  } else if (message.t === 'log') {
    handleLog(socket, message);
  } else if (message.t === 'create' && memberId) {
    const code = rooms.size < MAX_ROOMS ? newRoomCode() : null;
    if (!code) return socket.send({ t: 'error', reason: 'room-full' });
    const room = { code, kind: typeof message.kind === 'string' ? message.kind.slice(0, 20) : null, host: memberId, members: new Map(), hostTimer: null, idleTimer: null, info: null };
    rooms.set(code, room);
    enter(room, memberId, socket);
  } else if (message.t === 'join' && memberId) {
    const room = rooms.get(String(message.room));
    if (!room) return socket.send({ t: 'error', reason: 'no-room' });
    const returning = room.members.has(memberId);
    const kind = typeof message.kind === 'string' ? message.kind.slice(0, 20) : null;
    if (room.kind && kind && room.kind !== kind) return socket.send({ t: 'error', reason: 'no-room' }); // 다른 모드의 방
    // 모두 나간 방은 다시 들어오는 사람(끊겼던 태블릿)만 받는다. 처음 오는 사람에게는 없는 방
    if (!returning && ![...room.members.values()].some((member) => member.socket)) return socket.send({ t: 'error', reason: 'no-room' });
    if (!returning && room.members.size >= MAX_MEMBERS) return socket.send({ t: 'error', reason: 'room-full' });
    enter(room, memberId, socket);
  } else if (message.t === 'info' && socket.room && socket.room.host === socket.member) {
    socket.room.info = {
      open: message.open === true,
      name: String(message.name ?? '').slice(0, 40),
      players: Math.max(0, Math.min(99, Math.floor(Number(message.players) || 0))),
      detail: String(message.detail ?? '').slice(0, 40),
    };
  } else if (message.t === 'list') {
    socket.send({ t: 'rooms', rooms: openRooms(typeof message.kind === 'string' ? message.kind : null) });
  } else if (message.t === 'lookup') {
    const room = rooms.get(String(message.room));
    const joinable = room && [...room.members.values()].some((member) => member.socket);
    socket.send({ t: 'lookup', room: String(message.room), kind: joinable ? room.kind : null });
  } else if (message.t === 'leave') {
    if (socket.room) removeMember(socket.room, socket.member);
  } else if (message.t === 'send' && socket.room) {
    const room = socket.room;
    const out = JSON.stringify({ t: 'msg', from: socket.member, data: message.data });
    if (message.to === '*') {
      for (const member of room.members.values()) if (member.id !== socket.member) member.socket?.send(out);
    } else {
      room.members.get(message.to)?.socket?.send(out);
    }
  }
}

// http 서버의 WebSocket 연결 요청(upgrade)을 받는다
function attachRelay(server) {
  server.on('upgrade', (request, tcp) => {
    const key = request.headers['sec-websocket-key'];
    if (!key || (request.headers.upgrade || '').toLowerCase() !== 'websocket') return tcp.destroy();
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    tcp.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'));
    const socket = new Socket(tcp, handle, (closed) => {
      sockets.delete(closed);
      leave(closed);
    });
    sockets.add(socket);
    socket.send(tuningMessage()); // 서버 난이도 값: 붙자마자 (방 목록만 보는 기기도 받아 둔다)
  });
  // 끊긴 줄 모르는 연결 정리: 30초마다 ping, 응답 없으면 닫는다
  const sweep = setInterval(() => {
    for (const room of rooms.values()) {
      for (const member of room.members.values()) {
        const socket = member.socket;
        if (!socket) continue;
        if (!socket.alive) socket.close();
        else {
          socket.alive = false;
          try { socket.tcp.write(controlFrame(0x9)); } catch { socket.close(); }
        }
      }
    }
  }, 30000);
  sweep.unref();
  const prune = setInterval(pruneGone, 5000);
  prune.unref();
  server.on('close', () => { clearInterval(sweep); clearInterval(prune); });
  return server;
}

// 방 목록: 방장이 연결되어 있고 열려 있다고 알린 방 (같은 모드만), 오래된 방 먼저
function openRooms(kind) {
  const list = [];
  for (const room of rooms.values()) {
    if (!room.info?.open || (kind && room.kind !== kind) || !room.members.get(room.host)?.socket) continue;
    list.push({ code: room.code, kind: room.kind, name: room.info.name, players: room.info.players, detail: room.info.detail });
    if (list.length >= 50) break;
  }
  return list;
}

// 지금 누군가 연결된 방 수 (relay-host 가 업데이트로 재시작해도 되는지 볼 때 쓴다)
function liveRooms() {
  return [...rooms.values()].filter((room) => [...room.members.values()].some((member) => member.socket)).length;
}

module.exports = { attachRelay, liveRooms, adminKey, DATA_DIR };

if (require.main === module) {
  const http = require('http');
  const port = process.env.PORT || 8787;
  const host = process.env.HOST || undefined; // relay-host 는 127.0.0.1 (Funnel 만 들어오게)
  const server = http.createServer((request, response) => {
    if (request.url === '/status') return response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ rooms: liveRooms() }));
    response.writeHead(200, { 'Content-Type': 'text/plain' }).end('raid relay');
  });
  attachRelay(server).listen(port, host, () => {
    console.log(`raid relay: ws://localhost:${port}`);
    adminKey(); // 열쇠 파일을 지금 만들어 둔다 (관리 화면에 넣으려면 먼저 읽어야 한다)
    console.log(`관리 화면 (서버 난이도): 게임 주소/admin.html , 열쇠는 ${process.env.ADMIN_KEY ? 'ADMIN_KEY' : path.join(DATA_DIR, 'admin-key.txt')}`);
  });
}
