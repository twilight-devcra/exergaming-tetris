// 레이드 연결: 중계 서버(relay/relay.js)를 거쳐 같은 방의 태블릿끼리 이야기한다.
// - 방장 태블릿이 보스(js/raid/boss.js)를 돌리고, 0.5초마다 전체 상태(스냅샷)를, 새 소식(log)은 바로 모두에게 보낸다.
// - 팀원 태블릿은 0.25초마다 자기 상태와 아직 방장이 받았다고 확인하지 않은 이벤트를 보낸다 (스냅샷의 lastSeq 로 확인).
//   그래서 잠깐 끊겨도 피해가 사라지거나 두 번 들어가지 않는다.
// - 방장이 끊기면 중계 서버가 다른 사람을 방장으로 정하고, 그 태블릿이 마지막 스냅샷에서 보스를 이어서 돌린다.
// - 혼자 연습(offline): 중계 없이 이 태블릿이 방장. 시뮬레이션 팀원(봇)과 할 수 있다.
import { RaidBoss, applyTuning } from './boss.js';

const SNAPSHOT_SECONDS = 0.5;
const REPORT_SECONDS = 0.25;
const PING_SECONDS = 2;
const now = () => performance.now();

// GitHub Pages 판이 쓰는 공용 중계: 개발 PC 에서 Tailscale Funnel 로 연다 (tools/relay-host)
export const PUBLIC_RELAY = 'wss://desktop-dj0jrtb.tail4413e8.ts.net';

// 중계 주소: 설정 > 주소창 ?relay= > GitHub Pages 면 공용 중계 > 이 페이지를 연 서버 (node server.js 는 같은 포트에서 중계도 한다)
export function relayUrlFor(setting) {
  if (setting) return setting;
  const fromQuery = new URLSearchParams(globalThis.location?.search || '').get('relay');
  if (fromQuery) return fromQuery;
  const where = globalThis.location;
  if (where?.hostname?.endsWith('github.io')) return PUBLIC_RELAY;
  if (where?.protocol === 'http:') return `ws://${where.host}`;
  if (where?.protocol === 'https:') return `wss://${where.host}`;
  return '';
}

export class RaidSession {
  // member: { label, grade }
  // clock: 레이드 시각을 어림할 때 쓰는 시계 (ms). 시험(tools/raid-test.mjs)은 10배 빠른 가짜 시계를 넣는다
  // tuning: 방장이 되면 판을 시작할 때 난이도 위에 얹는 보스 값 (설정 settings.raidTuning)
  // difficulty: 방을 만들면 처음 난이도 (설정 settings.raidDifficulty). 방장이 대기실에서 바꾼다
  constructor({ url = '', member, clock = now, tuning = {}, difficulty = undefined }) {
    this.tuning = tuning;
    this.difficulty = difficulty;
    this.clock = clock;
    this.url = url;
    this.me = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.info = { label: member.label, grade: member.grade };
    this.status = 'idle';     // idle | connecting | in-room | error | closed
    this.error = null;        // 'no-relay' | 'no-room' | 'room-full' | 'connect'
    this.offline = false;
    this.socket = null;
    this.connected = false;   // 지금 중계와 연결되어 있나
    this.wantOpen = false;
    this.action = null;       // 연결되면 보낼 것: { t: 'create' } | { t: 'join', room }
    this.room = null;
    this.hostId = null;
    this.relayMembers = [];
    this.boss = null;         // 방장일 때만
    this.view = null;         // 화면이 읽는 최근 보스 상태
    this.viewAt = 0;
    this.lastLogId = null;    // 처리한 마지막 소식 번호
    this.pendingLog = [];     // 아직 게임이 가져가지 않은 소식
    this.seq = 0;
    this.unacked = [];        // 방장이 아직 확인하지 않은 내 이벤트
    this.history = [];        // 최근 내 이벤트 (방장이 바뀌면 새 방장이 못 받은 것을 다시 보낸다)
    this.latestReport = null;
    this.reportTimer = 0;
    this.snapshotTimer = 0;
    this.pingTimer = 0;
    this.rtt = null;          // 중계까지 왕복 (ms)
    this.reconnectDelay = 500;
    this.reconnectTimer = null;
  }

  get isHost() { return this.offline || (!!this.hostId && this.hostId === this.me); }

  // 이름 바꾸기: 방장이면 바로, 팀원이면 다음 보고(report)에 실려 간다
  setLabel(label) {
    this.info.label = label;
    const member = this.boss?.state.members[this.me];
    if (member) member.label = label;
  }

  // ---------- 방 ----------
  createRoom() { this.open({ t: 'create', kind: 'raid' }); }
  joinRoom(code) { this.open({ t: 'join', room: String(code), kind: 'raid' }); }

  startOffline() {
    this.offline = true;
    this.status = 'in-room';
    this.room = null;
    this.boss = new RaidBoss();
    if (this.difficulty !== undefined) this.boss.setDifficulty(this.difficulty);
    this.boss.addMember(this.me, this.info);
    this.view = this.boss.state;
    this.lastLogId = this.boss.state.nextLogId - 1;
  }

  open(action) {
    if (!this.url) {
      this.status = 'error';
      this.error = 'no-relay';
      return;
    }
    this.action = action;
    this.wantOpen = true;
    this.status = 'connecting';
    this.error = null;
    this.connect();
  }

  leave() {
    this.wantOpen = false;
    clearTimeout(this.reconnectTimer);
    this.send({ t: 'leave' }); // 끊김이 아니라 나감: 중계가 방에서 바로 뺀다
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
    }
    this.socket = null;
    this.connected = false;
    this.status = 'closed';
  }

  connect() {
    let socket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.fail('connect');
      return;
    }
    this.socket = socket;
    socket.onopen = () => this.send({ ...this.action, member: this.me });
    socket.onmessage = (message) => {
      let data;
      try { data = JSON.parse(message.data); } catch { return; }
      this.onRelay(data);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.connected = false;
      if (!this.wantOpen) return;
      if (this.status === 'connecting' && !this.room) return this.fail('connect'); // 처음부터 못 붙음
      // 끊김: 같은 방에 같은 id 로 다시 들어간다 (게임은 그동안 이 태블릿에서 계속된다)
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.wantOpen && this.connect(), this.reconnectDelay);
      this.reconnectDelay = Math.min(4000, this.reconnectDelay * 2);
    };
  }

  fail(reason) {
    this.status = 'error';
    this.error = reason;
    this.wantOpen = false;
  }

  send(message) {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message));
  }

  sendTo(to, data) { this.send({ t: 'send', to, data }); }

  onRelay(message) {
    if (message.t === 'welcome') {
      this.room = message.room;
      this.action = { t: 'join', room: message.room, kind: 'raid' }; // 다시 연결하면 이 방으로
      this.connected = true;
      this.sentInfo = null; // 방 목록 내용을 (방장이면) 다시 알린다
      this.status = 'in-room';
      this.reconnectDelay = 500;
      this.setMembers(message.host, message.members);
    } else if (message.t === 'members') {
      this.setMembers(message.host, message.members);
    } else if (message.t === 'msg') {
      this.onData(message.from, message.data || {});
    } else if (message.t === 'pong') {
      this.rtt = Math.round(now() - message.at);
    } else if (message.t === 'error') {
      this.fail(message.reason);
      this.socket?.close();
    }
  }

  setMembers(hostId, members) {
    this.hostId = hostId;
    this.relayMembers = members;
    if (this.isHost && !this.boss) {
      // 방장이 됐다: 방을 만들었거나, 이전 방장이 끊겨 넘겨받았다 (마지막 스냅샷에서 이어서)
      const fresh = !(this.view && !this.offline);
      this.boss = new RaidBoss(fresh ? null : this.view);
      if (fresh && this.difficulty !== undefined) this.boss.setDifficulty(this.difficulty); // 방을 만들었다 (넘겨받았으면 그 방 난이도 그대로)
      this.boss.state.nextLogId += 100; // 이전 방장이 마지막에 보낸 소식과 번호가 겹치지 않게
      this.boss.addMember(this.me, this.info);
      // 아직 전하지 못한 내 피해는 직접 넣는다. 이전 방장이 받았어도 내가 가진 스냅샷에 아직 없던 것까지
      // (apply 는 이미 센 번호를 거른다)
      this.boss.apply(this.me, this.history);
      this.unacked = [];
      if (this.lastLogId === null) this.lastLogId = this.boss.state.nextLogId - 1;
      this.view = this.boss.state;
    } else if (!this.isHost && this.boss) {
      this.boss = null; // 다시 들어와 보니 다른 사람이 방장
      this.view = structuredClone(this.view);
    }
    if (this.boss) this.boss.setConnected(members.filter((member) => member.connected).map((member) => member.id));
  }

  onData(from, data) {
    if (this.boss) {
      if (data.type !== 'report') return;
      this.boss.addMember(from, data.info || {});
      if (data.state) this.boss.report(from, data.state);
      if (Array.isArray(data.events)) this.boss.apply(from, data.events);
    } else if (from === this.hostId) {
      if (data.type === 'snap' && data.state) {
        this.view = data.state;
        this.viewAt = this.clock();
        applyTuning(data.state.tune);
        this.takeEntries(data.state.log || []);
        // 보낼 것 = 이 방장이 아직 세지 않은 내 이벤트. 방장이 바뀌어 새 방장이 이전 방장보다 덜 받았으면
        // 이미 확인받았던 이벤트도 기록(history)에서 다시 꺼내 보낸다 (방장은 같은 번호를 두 번 세지 않는다)
        const mine = data.state.members?.[this.me];
        if (mine) this.unacked = this.history.filter((event) => event.seq > mine.lastSeq);
      } else if (data.type === 'log') {
        this.takeEntries(data.entries || []);
      }
    }
  }

  takeEntries(entries) {
    if (this.lastLogId === null) {
      // 처음 받은 소식: 지난 것은 건너뛴다 (늦게 들어온 사람이 지난 공격을 맞지 않게)
      this.lastLogId = Math.max(0, ...entries.map((entry) => entry.id));
      return;
    }
    for (const entry of [...entries].sort((a, b) => a.id - b.id)) {
      if (entry.id <= this.lastLogId) continue;
      this.lastLogId = entry.id;
      this.pendingLog.push(entry);
    }
  }

  // ---------- 게임이 쓰는 것 ----------
  // 내 상태 (게임이 매 프레임 알려 준다): { ratio, stack, junk, downed }
  report(state) {
    this.latestReport = state;
    this.reportedAt = this.clock();
  }

  // 게임이 1초 넘게 상태를 안 알려 주면 (판을 그만둠) 보내지 않는다: 방장이 '없는 사람'으로 본다
  freshReport() { return this.latestReport && this.clock() - this.reportedAt < 1000 ? this.latestReport : null; }

  // 내 이벤트: { type: 'clear', lines, points, t }
  push(event) {
    const numbered = { ...event, seq: ++this.seq };
    this.history.push(numbered);
    if (this.history.length > 300) this.history.shift();
    if (this.boss) this.boss.apply(this.me, [numbered]);
    else this.unacked.push(numbered);
  }

  // 지난번 이후의 보스 소식 (공격, 도움, 단계, 끝 ...)
  takeLog() {
    const entries = this.pendingLog;
    this.pendingLog = [];
    return entries;
  }

  // 레이드 시각 (팀원은 마지막 스냅샷에서 흐른 시간을 더한다)
  raidTime() {
    if (!this.view) return 0;
    if (this.boss || this.view.status !== 'running') return this.view.t;
    // 소식이 끊기면 (방장이 바뀌는 중) 1초 넘게 앞서 가지 않는다: 보스도 그동안은 멈춰 있다
    return this.view.t + Math.min(1, (this.clock() - this.viewAt) / 1000);
  }

  memberList() {
    if (!this.view) return [];
    return this.view.order.map((id) => this.view.members[id]).filter(Boolean);
  }

  // 방장: 대기실에서 중계 방에 더 없는 사람(나갔거나 오래 끊김)을 뺀다. 결과 화면에서는 그 사람 기록을 남겨 둔다
  dropDeparted() {
    if (this.boss.state.status !== 'lobby') return;
    const present = new Set(this.relayMembers.map((member) => member.id));
    for (const member of this.memberList()) {
      if (!member.bot && member.id !== this.me && !present.has(member.id)) this.boss.removeMember(member.id);
    }
  }

  // 방장: 방 고르기 화면의 목록에 보일 내용을 중계에 알린다 (바뀌었을 때만). 판 중이면 목록에서 빠진다
  sendRoomInfo() {
    const level = this.view?.difficulty ?? 3;
    const info = { open: this.view?.status !== 'running', name: this.info.label, players: this.memberList().filter((member) => !member.bot).length, detail: `난이도 ${level}` };
    const text = JSON.stringify(info);
    if (text === this.sentInfo) return;
    this.sentInfo = text;
    this.send({ t: 'info', ...info });
  }

  // ---------- 방장 조작 ----------
  setDifficulty(level) {
    if (!this.boss || this.boss.state.status === 'running') return;
    this.boss.setDifficulty(level);
    this.difficulty = this.boss.state.difficulty;
    this.broadcastSnapshot();
  }
  start() { if (this.boss && this.boss.state.status !== 'running') { this.boss.start(this.tuning); this.broadcastSnapshot(); } }
  toLobby() { if (this.boss) { this.boss.toLobby(); this.broadcastSnapshot(); } }
  addBot() { if (this.boss && this.boss.state.status !== 'running') this.boss.addBot(); }
  removeBot() { if (this.boss) this.boss.removeBot(); }

  broadcastSnapshot() {
    if (this.boss && !this.offline) this.sendTo('*', { type: 'snap', state: this.boss.state });
  }

  // 매 프레임 (게임 화면이 아니어도: 방장이 쉬는 중에도 보스는 돌아간다)
  update(deltaSeconds) {
    if (this.status !== 'in-room') return;
    applyTuning(this.view?.tune); // 방장이 정한 보스 값 (바뀌었을 때만 다시 맞춘다)
    if (this.boss) {
      const fresh = this.freshReport();
      if (fresh) this.boss.report(this.me, fresh);
      this.boss.tick(deltaSeconds);
      const entries = this.boss.state.log.filter((entry) => entry.id > this.lastLogId);
      if (entries.length) {
        this.lastLogId = entries[entries.length - 1].id;
        this.pendingLog.push(...entries);
        if (!this.offline) this.sendTo('*', { type: 'log', entries });
      }
      this.view = this.boss.state;
      this.snapshotTimer -= deltaSeconds;
      if (this.snapshotTimer <= 0) {
        this.snapshotTimer = SNAPSHOT_SECONDS;
        this.broadcastSnapshot();
      }
    } else {
      this.reportTimer -= deltaSeconds;
      if (this.reportTimer <= 0 && this.hostId) {
        this.reportTimer = REPORT_SECONDS;
        this.sendTo(this.hostId, { type: 'report', info: this.info, state: this.freshReport(), events: this.unacked.slice(0, 200) });
      }
    }
    if (!this.offline && this.isHost && this.connected) {
      this.dropDeparted();
      this.sendRoomInfo();
    }
    if (!this.offline) {
      this.pingTimer -= deltaSeconds;
      if (this.pingTimer <= 0) {
        this.pingTimer = PING_SECONDS;
        this.send({ t: 'ping', at: now() });
      }
    }
  }
}
