// 마법사의 탑 연결: 레이드와 같은 중계 서버(relay/relay.js)를 거쳐 같은 방의 태블릿끼리 한 보드를 함께 쌓는다.
// - 방장 태블릿이 심판(referee.js)과 시뮬레이션 팀원(봇)을 돌린다. 다른 태블릿은 자기 자리 하나(client.js)만 돌린다.
// - 대기실: 방장이 탑과 봇 수를 정하고 0.5초마다 방 상태(lobby)를 알린다. 팀원은 1초마다 이름표(hello)를 보낸다.
// - 출발: 방장이 자리를 정한다 (사람과 봇을 무작위로 섞는다). 자리 번호가 곧 구역과 색이다.
// - 판 중 메시지는 FakeLink 와 같은 모양(post / attach / advance)의 NetLink 가 나른다. 받은 메시지는 다음 프레임에 전한다.
// - 연결이 잠깐 끊기면 팀원은 심판에게 지금 보드를 다시 받는다 (client.needsSync / referee.sync).
//   방장이 끊기면 판은 끝난다 (심판을 넘겨받지 않는다: 시험판).
import { LEVELS } from './levels.js';
import { cleanTowerTuning } from './rules.js';
import { serverTuning, receiveServerTuning } from '../tuning.js';

const LOBBY_SECONDS = 0.5;
const HELLO_SECONDS = 1;
const PING_SECONDS = 2;
const MAX_SEATS = 6;
const now = () => performance.now();

export class TowerSession {
  // member: { label }. level: 처음 고른 탑 (0 = 끝없이). hazards: 방장의 위험 요소 설정
  constructor({ url = '', member, level = 1, hazards = true, clock = now }) {
    this.url = url;
    this.clock = clock;
    this.tower = true;
    this.me = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.label = member.label;
    this.hazards = hazards;
    this.status = 'idle';     // idle | connecting | in-room | error | closed
    this.error = null;
    this.offline = false;
    this.socket = null;
    this.connected = false;
    this.wantOpen = false;
    this.action = null;
    this.room = null;
    this.hostId = null;
    this.relayMembers = [];
    this.labels = {};         // member id → 이름표 (방장이 hello 로 모은다)
    // 방 상태: 방장이 정하고 모두에게 알린다. start = 이번 판 { round, seats, level, seed, hazards }
    this.lobby = { status: 'lobby', round: 0, level, bots: 0, members: [], start: null };
    this.timers = { lobby: 0, hello: 0, ping: 0 };
    this.rtt = null;
    this.reconnectDelay = 500;
    this.reconnectTimer = null;
    this.reconnects = 0;      // 다시 연결된 횟수 (판이 다시 맞추기를 부탁한다)
    this.onTower = null;      // 판 중 메시지 받는 곳 (NetLink): (fromMember, data)
  }

  get isHost() { return !!this.hostId && this.hostId === this.me; }
  // 대기실 화면이 레이드와 같이 읽는다
  get view() { return { status: this.lobby.status }; }

  // ---------- 방 (레이드 session.js 와 같은 중계 약속) ----------
  createRoom() { this.open({ t: 'create', kind: 'tower' }); }
  joinRoom(code) { this.open({ t: 'join', room: String(code), kind: 'tower' }); }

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
      if (this.status === 'connecting' && !this.room) return this.fail('connect');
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
      if (this.room) this.reconnects++;
      this.room = message.room;
      this.action = { t: 'join', room: message.room, kind: 'tower' };
      this.connected = true;
      this.sentInfo = null;
      this.status = 'in-room';
      this.reconnectDelay = 500;
      this.setMembers(message.host, message.members);
    } else if (message.t === 'members') {
      this.setMembers(message.host, message.members);
    } else if (message.t === 'msg') {
      this.onData(message.from, message.data || {});
    } else if (message.t === 'tuning') {
      receiveServerTuning(message.values);
    } else if (message.t === 'pong') {
      this.rtt = Math.round(now() - message.at);
    } else if (message.t === 'error') {
      this.fail(message.reason);
      this.socket?.close();
    }
  }

  setMembers(hostId, members) {
    const wasHost = this.isHost;
    this.hostId = hostId;
    this.relayMembers = members;
    if (this.isHost && !wasHost && this.lobby.status === 'running') this.lobby.status = 'lobby'; // 넘겨받은 방: 판은 이어 가지 못한다
    if (this.isHost) this.refreshMembers();
  }

  onData(from, data) {
    if (data.type === 'tw') {
      this.onTower?.(from, data);
    } else if (data.type === 'hello' && this.isHost) {
      if (this.labels[from] !== data.label) {
        this.labels[from] = String(data.label || '').slice(0, 40);
        this.refreshMembers();
        this.broadcastLobby();
      }
    } else if (data.type === 'lobby' && from === this.hostId && data.lobby) {
      this.lobby = data.lobby;
    }
  }

  // 방장: 연결된 사람을 방장 먼저, 들어온 차례대로
  refreshMembers() {
    this.labels[this.me] = this.label;
    const connected = this.relayMembers.filter((member) => member.connected).map((member) => member.id);
    const ids = [this.me, ...connected.filter((id) => id !== this.me)];
    this.lobby.members = ids.map((id) => ({ id, label: this.labels[id] || '들어오는 중…' }));
    this.lobby.bots = Math.max(0, Math.min(this.lobby.bots, MAX_SEATS - ids.length));
  }

  broadcastLobby() {
    if (this.isHost) this.sendTo('*', { type: 'lobby', lobby: this.lobby });
  }

  // 대기실 목록 (레이드 대기실과 같은 모양): 사람, 그 뒤에 봇
  memberList() {
    const people = this.lobby.members.slice(0, MAX_SEATS).map((member) => ({ ...member, connected: true }));
    const extra = this.lobby.members.slice(MAX_SEATS).map((member) => ({ ...member, connected: true, label: `${member.label} (자리 없음)` }));
    const bots = Array.from({ length: this.lobby.bots }, (_, index) => ({ id: `bot${index + 1}`, label: `시뮬레이션 ${index + 1}`, bot: true }));
    return [...people, ...bots, ...extra];
  }

  // 이름 바꾸기: 방장은 바로 알리고, 팀원은 다음 hello 를 곧 보낸다
  setLabel(label) {
    this.label = label;
    if (this.isHost) {
      this.refreshMembers();
      this.broadcastLobby();
    } else {
      this.timers.hello = 0;
    }
  }

  // 방장: 방 고르기 화면의 목록에 보일 내용 (바뀌었을 때만). 오르는 중이면 목록에서 빠진다
  sendRoomInfo() {
    const info = { open: this.lobby.status !== 'running', name: this.label, players: this.lobby.members.length, detail: this.levelName() };
    const text = JSON.stringify(info);
    if (text === this.sentInfo) return;
    this.sentInfo = text;
    this.send({ t: 'info', ...info });
  }

  levelName() {
    const level = LEVELS.find((item) => item.id === this.lobby.level);
    return level ? `${level.name} · ${level.distance} m` : '끝없는 탑';
  }

  // ---------- 방장 조작 ----------
  setLevel(delta) {
    if (!this.isHost || this.lobby.status === 'running') return;
    const ids = [...LEVELS.map((level) => level.id), 0];
    const at = Math.max(0, ids.indexOf(this.lobby.level));
    this.lobby.level = ids[(at + delta + ids.length) % ids.length];
    this.broadcastLobby();
  }

  addBot() {
    if (!this.isHost || this.lobby.status === 'running') return;
    this.lobby.bots = Math.min(MAX_SEATS - Math.min(MAX_SEATS, this.lobby.members.length), this.lobby.bots + 1);
    this.broadcastLobby();
  }

  removeBot() {
    if (!this.isHost || this.lobby.status === 'running') return;
    this.lobby.bots = Math.max(0, this.lobby.bots - 1);
    this.broadcastLobby();
  }

  start() {
    if (!this.isHost || this.lobby.status === 'running') return;
    this.refreshMembers();
    const people = this.lobby.members.slice(0, MAX_SEATS).map((member) => ({ id: member.id, name: member.label }));
    const bots = Array.from({ length: this.lobby.bots }, (_, index) => ({ id: `bot${index + 1}`, name: `시뮬레이션 ${index + 1}`, bot: true }));
    // 자리(구역·색)는 판마다 무작위: 들어온 차례대로 늘 같은 줄에 서지 않게
    const seats = [...people, ...bots];
    for (let i = seats.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [seats[i], seats[j]] = [seats[j], seats[i]];
    }
    const round = this.lobby.round + 1;
    this.lobby = { ...this.lobby, status: 'running', round,
      start: { round, seats, level: this.lobby.level, seed: Math.floor(Math.random() * 2e9), hazards: this.hazards, host: this.me,
        tuning: cleanTowerTuning(serverTuning().tower) } }; // 서버 난이도 값: 출발 때 정해 판 중에는 바뀌지 않는다
    this.broadcastLobby();
  }

  toLobby() {
    if (!this.isHost) return;
    this.lobby.status = 'lobby';
    this.broadcastLobby();
  }

  // 지금 시작할 판 (내 자리가 있을 때만)
  pendingStart() {
    const start = this.lobby.status === 'running' ? this.lobby.start : null;
    return start && start.seats.some((seat) => seat.id === this.me) ? start : null;
  }

  // 매 프레임 (화면이 가려지면 타이머로도)
  update(deltaSeconds) {
    if (this.status !== 'in-room') return;
    for (const key of Object.keys(this.timers)) this.timers[key] -= deltaSeconds;
    if (this.isHost && this.timers.lobby <= 0) {
      this.timers.lobby = LOBBY_SECONDS;
      this.refreshMembers();
      this.broadcastLobby();
    }
    if (this.isHost && this.connected) this.sendRoomInfo();
    if (!this.isHost && this.hostId && this.timers.hello <= 0) {
      this.timers.hello = HELLO_SECONDS;
      this.sendTo(this.hostId, { type: 'hello', label: this.label });
    }
    if (this.timers.ping <= 0) {
      this.timers.ping = PING_SECONDS;
      this.send({ t: 'ping', at: now() });
    }
  }
}

// 판 중 메시지 나르기 (FakeLink 와 같은 모양). 이 태블릿에 있는 받는 곳(심판, 나, 봇)에는 다음 advance 때,
// 다른 태블릿에는 중계로 보낸다. 사람 자리 id = 그 사람의 중계 member id
export class NetLink {
  constructor(session, round, hostId) {
    this.session = session;
    this.round = round;
    this.hostId = hostId;
    this.handlers = {};
    this.members = [];   // 이 태블릿의 팀원 자리 id
    this.queue = [];
    session.onTower = (fromMember, data) => this.receive(fromMember, data);
  }

  get isHost() { return this.hostId === this.session.me; }

  attach(id, handler, member = true) {
    this.handlers[id] = handler;
    if (member) this.members.push(id);
  }

  local(from, to, message) {
    this.queue.push({ from, to, text: JSON.stringify(message) });
  }

  // hops 는 FakeLink 와 맞추려고 받기만 한다
  post(from, to, message) {
    if (to === '*') {
      for (const id of this.members) if (id !== from) this.local(from, id, message);
      this.session.sendTo('*', { type: 'tw', round: this.round, from, to, m: message });
    } else if (this.handlers[to]) {
      this.local(from, to, message);
    } else {
      // 심판(방장 태블릿) 또는 다른 사람 자리
      this.session.sendTo(to === 'ref' ? this.hostId : to, { type: 'tw', round: this.round, from, to, m: message });
    }
  }

  receive(fromMember, { round, from, to, m }) {
    if (round !== this.round || !m) return;
    // 방장이 아닌 태블릿은 자기 자리 이름으로만 보낼 수 있다 (방장은 심판과 봇 이름으로도 보낸다)
    if (fromMember !== this.hostId && from !== fromMember) return;
    if (to === '*') {
      for (const id of this.members) if (id !== from) this.queue.push({ from, to: id, text: JSON.stringify(m) });
    } else if (this.handlers[to]) {
      this.queue.push({ from, to, text: JSON.stringify(m) });
    }
  }

  advance() {
    if (!this.queue.length) return;
    const due = this.queue;
    this.queue = [];
    for (const item of due) this.handlers[item.to]?.(item.from, JSON.parse(item.text));
  }

  close() {
    if (this.session.onTower) this.session.onTower = null;
  }
}
