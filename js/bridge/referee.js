// 다리 심판: 보드와 다리의 단 하나의 정답. 받은 차례대로 블록을 놓고, 꽉 찬 줄을 지우고, 다리를 늘리고, 걷는 친구를 걷게 한다.
// 바뀐 것은 번호(v)를 붙인 한 걸음(op)으로 모두에게 보낸다. 모두 같은 차례로 적용하니 모든 태블릿의 보드가 같아진다.
// 늦게 온 블록: 보낸 사람이 본 보드 번호(base) 뒤에 지워진 줄만큼 내려 주고, 그 자리에 놓는다. 이미 찬 칸에 겹치는 칸만 버린다
// (블록을 옮기거나 거절하지 않는다: 놓은 사람이 본 자리 그대로).
// 지금은 한 태블릿 안에서 돈다 (js/bridge/bridge-game.js). 나중에 중계 서버나 방장 태블릿에서 그대로 돌릴 수 있게 화면·시계와 무관하다.
import { BRIDGE, BOARD_ROWS, emptyGrid, emptyRow, shiftAfterClear, gapsAllowed, rowClears, zoneOf } from './rules.js';
import { WEIRD_TYPES } from '../engine.js';

export class BridgeReferee {
  // send(to, message): to = 사람 id 또는 '*'
  // hazards: 위험 요소를 내보내는가. random: 위험 고르기용 (0~1)
  constructor({ width, players, send, hazards = true, random = Math.random }) {
    this.hazards = hazards;
    this.random = random;
    this.hazardAt = BRIDGE.HAZARD_FIRST; // 다음 위험을 알릴 시각
    this.hazardN = 0;
    this.lastTarget = null;
    this.width = width;
    this.players = players.map((player) => player.id);
    this.gaps = gapsAllowed(players.length);
    this.send = send;
    this.grid = emptyGrid(width);
    this.version = 0;
    this.clears = [];       // 최근 줄 지우기 { v, rows } (늦게 온 블록을 옮길 때)
    this.t = 0;
    this.walked = 0;        // 걸은 판자 수
    this.planks = BRIDGE.START_PLANKS;
    this.edge = 0;          // 다리 끝에서 버틴 시간
    this.status = 'running'; // running | lost
    this.lastWipe = {};     // 구역 번호 → 마지막으로 비운 op 번호
    this.stats = { lines: 0, clears: 0, merged: 0, wipes: 0, pieces: Object.fromEntries(this.players.map((id) => [id, 0])),
      lineClears: Object.fromEntries(this.players.map((id) => [id, 0])) };
    this.bridgeTimer = 0;
  }

  get speed() { return BRIDGE.WALK_START + BRIDGE.WALK_RAMP * this.t; }

  onMessage(from, message) {
    if (this.status !== 'running') return;
    if (message.t === 'lock') this.lock(from, message);
    else if (message.t === 'topout') this.topout(from, message);
  }

  op(op) {
    op.v = ++this.version;
    this.send('*', { t: 'op', op });
  }

  lock(from, { seq, type, cells, base }) {
    // 1) 보낸 사람이 아직 못 본 줄 지우기만큼 내린다
    let placed = cells.map(([x, y]) => [x, y]);
    for (const clear of this.clears) {
      if (clear.v <= base) continue;
      placed = placed.map(([x, y]) => [x, y + shiftAfterClear(y, clear.rows)]);
    }
    // 2) 그 자리에 놓는다. 이미 찬 칸(먼저 온 팀원 블록)과 겹치는 칸은 버린다
    const free = ([x, y]) => x >= 0 && x < this.width && y >= 0 && y < BOARD_ROWS && !this.grid[y][x];
    const kept = placed.filter(free);
    const dropped = placed.filter((cell) => !free(cell));
    if (dropped.length) this.stats.merged++;
    // 보드 칸에는 블록 종류 대신 놓은 사람 번호('0'~'5')를 적는다: 블록 색은 사람마다 하나
    const owner = String(Math.max(0, this.players.indexOf(from)));
    for (const [x, y] of kept) this.grid[y][x] = owner;
    this.stats.pieces[from] = (this.stats.pieces[from] || 0) + 1;
    this.op({ kind: 'lock', player: from, owner, seq, type, cells: kept, dropped });
    // 3) 꽉 찬 줄, 4) 숨은 줄까지 쌓인 구역은 비운다
    this.clearLines(from);
    for (let index = 0; index < this.players.length; index++) {
      const zone = zoneOf(index, this.players.length, this.width);
      if (this.grid.slice(0, BRIDGE.HIDDEN_ROWS).some((row) => row.slice(zone.start, zone.end).some(Boolean))) this.wipe(index);
    }
  }

  // 구역이 꼭대기까지 찼다 (그 사람 블록이 나올 자리가 없다): 보낸 사람이 본 뒤로 이미 비웠으면 그냥 둔다
  topout(from, { base }) {
    const index = this.players.indexOf(from);
    if (index < 0 || (this.lastWipe[index] ?? 0) > base) return;
    this.wipe(index);
  }

  // 구역을 통째로 비운다: 그 사람은 계속하고, 그 자리를 다시 채워야 줄이 지워진다 (벌칙)
  wipe(index) {
    const zone = zoneOf(index, this.players.length, this.width);
    for (const row of this.grid) row.fill(null, zone.start, zone.end);
    this.stats.wipes++;
    this.op({ kind: 'wipe', zone: index, start: zone.start, end: zone.end });
    this.lastWipe[index] = this.version;
  }

  clearLines(from) {
    const rows = [];
    this.grid.forEach((row, index) => { if (rowClears(row, this.gaps)) rows.push(index); });
    if (!rows.length) return;
    const removed = {};
    for (const index of rows) removed[index] = this.grid[index].flatMap((cell, x) => (cell ? [] : [x]));
    this.grid = this.grid.filter((_, index) => !rows.includes(index));
    while (this.grid.length < BOARD_ROWS) this.grid.unshift(emptyRow(this.width));
    const planks = BRIDGE.PLANKS_FOR_LINES[Math.min(4, rows.length)];
    this.planks += planks;
    this.stats.lines += rows.length;
    this.stats.clears++;
    this.stats.lineClears[from] = (this.stats.lineClears[from] || 0) + rows.length;
    this.op({ kind: 'clear', rows, planks, by: from, gaps: rows.map((index) => removed[index]) });
    this.clears.push({ v: this.version, rows });
    if (this.clears.length > 64) this.clears.shift();
    this.sendBridge();
  }

  tick(deltaSeconds) {
    if (this.status !== 'running') return;
    this.t += deltaSeconds;
    this.walked = Math.min(this.planks, this.walked + this.speed * deltaSeconds);
    if (this.walked >= this.planks) {
      this.edge += deltaSeconds;
      if (this.edge >= BRIDGE.EDGE_GRACE) {
        this.status = 'lost';
        this.sendBridge();
        this.send('*', { t: 'end', result: 'fell', walked: this.walked, time: this.t, stats: this.stats });
        return;
      }
    } else {
      this.edge = 0;
    }
    this.bridgeTimer -= deltaSeconds;
    if (this.bridgeTimer <= 0) this.sendBridge();
    if (this.hazards && this.t >= this.hazardAt) this.sendHazard();
  }

  // 위험 요소 하나: 한 사람을 골라 (방금 받은 사람은 빼고) 모두에게 알린다. 시작은 HAZARD_WARN 초 뒤
  sendHazard() {
    const [low, high] = BRIDGE.HAZARD_EVERY;
    this.hazardAt = this.t + low + this.random() * (high - low);
    const candidates = this.players.length > 1 ? this.players.filter((id) => id !== this.lastTarget) : this.players;
    const target = candidates[Math.floor(this.random() * candidates.length)];
    const kind = BRIDGE.HAZARD_KINDS[Math.floor(this.random() * BRIDGE.HAZARD_KINDS.length)];
    this.lastTarget = target;
    const hazard = { t: 'hazard', n: ++this.hazardN, kind, target, warn: BRIDGE.HAZARD_WARN,
      seconds: kind === 'fog' ? BRIDGE.FOG_SECONDS : BRIDGE.WEIRD_SHOW_SECONDS };
    if (kind === 'weird') hazard.shape = WEIRD_TYPES[Math.floor(this.random() * WEIRD_TYPES.length)];
    this.stats.hazards = (this.stats.hazards || 0) + 1;
    this.send('*', hazard);
  }

  sendBridge() {
    this.bridgeTimer = 0.2;
    this.send('*', { t: 'bridge', time: this.t, walked: this.walked, planks: this.planks, speed: this.speed, edge: this.edge, status: this.status });
  }
}
