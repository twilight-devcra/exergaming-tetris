// 다리 팀원 한 명 (사람 태블릿이든 봇이든 같다): 자기 블록을 바로 움직이고, 놓으면 바로 보이게 하고(예상), 심판에게 보낸다.
// 심판의 한 걸음(op)을 차례대로 적용해 확정 보드를 만든다. 내 블록이 확인되면 예상 칸을 지운다
// (팀원 블록이 먼저 그 칸에 놓였으면 겹친 칸만 사라진다).
// 다른 사람의 떨어지는 블록은 초당 10번 오는 위치를 그대로 그린다 (부딪히지 않는다).
import { BRIDGE, fogTop, fogArea, emptyGrid, emptyRow, fallRowsPerSecond, shiftAfterClear, zoneOf, gapsAllowed, walkSpeed, ROCK, applyFall, Pilot } from './rules.js';

const PIECE_REPORT_SECONDS = 0.1;
const SPAWN_DELAY = 0.15;

export class BridgeClient {
  // send(to, message): to = 'ref' (심판) 또는 '*' (나를 뺀 팀원)
  constructor({ id, index, players, width, seed, send, startPlanks = BRIDGE.START_PLANKS }) {
    this.id = id;
    this.index = index;
    this.width = width;
    this.zone = zoneOf(index, players, width);
    this.gaps = gapsAllowed(players);
    this.send = send;
    this.grid = emptyGrid(width);   // 칸 = 놓은 사람 번호 ('0'~'5') 또는 null
    this.version = 0;
    this.buffered = new Map();  // 차례가 앞선 op (FIFO 라 보통 비어 있다)
    this.pending = [];          // 놓았지만 아직 확인받지 못한 블록 { seq, type, cells }
    this.seq = 0;
    this.pilot = new Pilot(seed);
    this.spawnWait = 0.3;
    this.remote = {};           // 다른 사람의 떨어지는 블록 { [id]: { piece, n } }
    this.reportTimer = 0;
    this.reportN = 0;
    // 탑: planks = 쌓은 계단 (= 팀이 선 높이), water = 물 높이 (처음엔 startPlanks 칸 아래)
    this.bridge = { water: -startPlanks, planks: 0, speed: walkSpeed(players), edge: 0, status: 'running', since: 0 };
    this.ended = null;
    this.events = [];           // 화면 효과 (bridge-game 이 비운다)
    this.gear = null;           // 최근 페달 (목표 대비, 천천히 따라간다). 첫 프레임의 페달에서 시작
    this.toppedOut = false;     // 내 구역을 비워 달라고 보냈고 아직 비워지지 않았다
    this.stats = { pieces: 0, merged: 0, wipes: 0 }; // merged = 팀원 블록과 겹쳐 칸 일부를 버린 내 블록
    this.clock = 0;             // 이 판에서 흐른 초 (다시 맞추기를 언제 부탁할지)
    this.gapSince = null;       // 앞 걸음이 빠진 채 기다리기 시작한 시각
    this.hazards = [];          // 알림 받은 위험 { n, wave, kind, target, warn (시작까지 초), left (남은 초), rows (안개), shape, rocks·falling (바위: 보드 전체, target 없음) }
  }

  // ---------- 위험 요소 ----------
  // 지금 걸려 있는 위험 (알림 중인 것은 빼고)
  activeHazards() { return this.hazards.filter((hazard) => hazard.warn <= 0); }
  fogOn(id) { return this.activeHazards().some((hazard) => hazard.kind === 'fog' && hazard.target === id); }
  get fogged() { return this.fogOn(this.id); }
  // 내 안개가 덮는 맨 윗줄 (안개가 겹치면 가장 높은 것)
  myFogTop() {
    const rows = this.activeHazards().filter((hazard) => hazard.kind === 'fog' && hazard.target === this.id).map((hazard) => hazard.rows);
    return fogTop(Math.max(...rows));
  }

  // 내 안개가 덮는 열 (혼자면 반쪽, 아니면 내 구역). 안개가 겹치면 덮는 열을 합친다
  myFogArea() {
    const areas = this.activeHazards().filter((hazard) => hazard.kind === 'fog' && hazard.target === this.id).map((hazard) => fogArea(hazard, this.zone));
    return { start: Math.min(...areas.map((area) => area.start)), end: Math.max(...areas.map((area) => area.end)) };
  }

  // 안개 낀 사람이 보는 보드: 안개 아래쪽 칸이 보이지 않는다 (비어 있는 줄 안다). 봇이 이것으로 자리를 고른다
  visibleGrid() {
    const grid = this.collisionGrid();
    if (!this.fogged) return grid;
    const seen = grid.map((row) => [...row]);
    const area = this.myFogArea();
    for (let y = this.myFogTop(); y < seen.length; y++) seen[y].fill(null, area.start, area.end);
    return seen;
  }

  tickHazards(deltaSeconds) {
    for (const hazard of this.hazards) {
      if (hazard.warn > 0) {
        hazard.warn -= deltaSeconds;
        if (hazard.warn > 0) continue;
        // 시작: 괴상한 조각은 그 사람의 다음 블록이 된다
        if (hazard.kind === 'weird' && hazard.target === this.id) this.pilot.queue.unshift(hazard.shape);
        this.events.push({ type: 'hazard', phase: 'start', hazard: { ...hazard }, mine: hazard.target === this.id });
      } else {
        hazard.left -= deltaSeconds;
        if (hazard.kind === 'rock') hazard.falling += deltaSeconds; // 떨어지는 중 (바위마다 delay 뒤부터. 심판이 박았다고 알려 오면 그 바위를 지운다)
      }
    }
    this.hazards = this.hazards.filter((hazard) => hazard.warn > 0 || hazard.left > 0);
  }

  // 부딪히는 칸 = 확정 보드 + 내 예상 칸
  collisionGrid() {
    if (!this.pending.length) return this.grid;
    const grid = this.grid.map((row) => [...row]);
    for (const lock of this.pending) for (const [x, y] of lock.cells) if (y >= 0 && y < grid.length) grid[y][x] = String(this.index);
    return grid;
  }

  // ratio = 페달 (목표 대비). actions = { moveSteps, rotateCW, rotateCCW } (아래 키·세게 떨어뜨리기·보관은 이 모드에 없다)
  update(deltaSeconds, actions, ratio) {
    this.clock += deltaSeconds;
    this.bridge.since += deltaSeconds;
    // 기어: 페달은 관성이 있어 짧게 멈췄다 밟기가 어렵다. 그래서 낙하 빠르기는 지금 페달이 아니라 최근 몇 초의 페달을 따른다
    // 낙하가 MAX_RATIO 에서 멈추니 기어도 그 위로는 따라가지 않는다 (아무리 빨리 밟아도 멈추면 같은 빠르기로 내려간다)
    const pedal = Math.max(0, Math.min(BRIDGE.MAX_RATIO, ratio));
    this.gear = this.gear === null ? pedal : this.gear + (pedal - this.gear) * (1 - Math.exp(-deltaSeconds / BRIDGE.GEAR_SECONDS));
    if (this.ended) return;
    this.tickHazards(deltaSeconds);
    const pilot = this.pilot;
    let grid = this.collisionGrid();
    if (!pilot.piece) {
      this.spawnWait -= deltaSeconds;
      if (this.spawnWait <= 0 && !pilot.spawn(grid, this.zone)) {
        // 내 구역이 꼭대기까지 찼다: 심판에게 알리면 내 구역을 통째로 비운다 (그동안 잠시 뒤 다시)
        this.spawnWait = 0.25;
        if (!this.toppedOut) {
          this.toppedOut = true;
          this.send('ref', { t: 'topout', base: this.version });
        }
      }
    }
    if (pilot.piece) {
      if (actions.rotateCW) pilot.rotate(grid, 1);
      if (actions.rotateCCW) pilot.rotate(grid, -1);
      if (actions.moveSteps) {
        const direction = Math.sign(actions.moveSteps);
        for (let i = 0; i < Math.abs(actions.moveSteps); i++) if (!pilot.move(grid, direction)) break;
      }
      const locked = pilot.tick(grid, deltaSeconds, fallRowsPerSecond(this.gear));
      if (locked) this.place(locked);
    }
    this.reportTimer -= deltaSeconds;
    if (this.reportTimer <= 0) {
      this.reportTimer = PIECE_REPORT_SECONDS;
      this.send('*', { t: 'piece', n: ++this.reportN, piece: pilot.piece });
    }
  }

  place({ type, cells }) {
    const seq = ++this.seq;
    const lock = { t: 'lock', seq, type, cells, base: this.version };
    this.pending.push({ seq, type, cells, at: this.clock, sent: lock });
    this.stats.pieces++;
    this.spawnWait = SPAWN_DELAY;
    this.send('ref', lock);
    this.events.push({ type: 'place', cells, pieceType: type });
  }

  receive(from, message) {
    if (message.t === 'op') {
      if (message.op.v > this.version) this.buffered.set(message.op.v, message.op);
      this.drain();
    } else if (message.t === 'state') {
      this.adopt(message);
    } else if (message.t === 'piece') {
      const known = this.remote[from];
      if (!known || message.n > known.n) this.remote[from] = { piece: message.piece, n: message.n };
    } else if (message.t === 'bridge') {
      const planksBefore = this.bridge.planks;
      this.bridge = { ...message, since: 0 };
      if (message.planks > planksBefore) this.events.push({ type: 'planks', from: planksBefore, to: message.planks });
    } else if (message.t === 'end') {
      this.ended = message;
    } else if (message.t === 'hazard') {
      const hazard = { n: message.n, wave: message.wave, rows: message.rows ?? BRIDGE.FOG_ROWS[0], cols: message.cols, rocks: message.rocks?.map((rock) => ({ ...rock })), falling: 0, kind: message.kind, target: message.target, warn: message.warn, left: message.seconds, shape: message.shape };
      this.hazards.push(hazard);
      this.events.push({ type: 'hazard', phase: 'warn', hazard: { ...hazard }, mine: hazard.target === this.id });
    }
  }

  drain() {
    while (this.buffered.has(this.version + 1)) {
      const op = this.buffered.get(this.version + 1);
      this.buffered.delete(op.v);
      this.apply(op);
      this.version = op.v;
    }
    this.gapSince = this.buffered.size ? (this.gapSince ?? this.clock) : null;
  }

  // ---------- 연결이 끊겼을 때 다시 맞추기 (중계를 거칠 때만 생긴다) ----------
  // 다시 맞춰야 하나: 빠진 걸음을 1초 넘게 기다리거나, 놓은 블록이 3초 넘게 확인되지 않거나, 판이 끝났는데 끝 소식이 없다
  needsSync() {
    if (this.gapSince !== null && this.clock - this.gapSince > 1) return true;
    if (this.pending.some((lock) => this.clock - lock.at > 3)) return true;
    return this.bridge.status !== 'running' && !this.ended && this.bridge.since > 2;
  }

  // 심판이 보낸 지금 보드: 그대로 받는다. 심판이 아직 못 받은 내 블록은 처음 보낸 그대로 다시 보낸다 (심판이 그 뒤 지운 줄만큼 내려 놓는다)
  adopt({ v, grid, seen }) {
    if (v < this.version) return;
    this.grid = grid.map((row) => [...row]);
    this.version = v;
    for (const key of [...this.buffered.keys()]) if (key <= v) this.buffered.delete(key);
    const placed = new Set(seen || []);
    this.pending = this.pending.filter((lock) => !placed.has(lock.seq));
    for (const lock of this.pending) {
      lock.at = this.clock;
      this.send('ref', lock.sent);
    }
    // 다시 보낸 블록은 심판이 옮겨 놓을 수 있어 예상 칸을 비운다 (확인되면 다시 보인다)
    for (const lock of this.pending) lock.cells = [];
    this.drain();
    this.pilot.resolve(this.collisionGrid());
  }

  apply(op) {
    if (op.kind === 'lock') {
      for (const [x, y] of op.cells) this.grid[y][x] = op.owner; // 칸 = 놓은 사람 번호
      if (op.player === this.id) {
        this.pending = this.pending.filter((lock) => lock.seq !== op.seq);
        if (op.dropped?.length) {
          this.stats.merged++;
          this.events.push({ type: 'merged', cells: op.dropped, pieceType: op.type });
        }
      } else {
        this.events.push({ type: 'landed', player: op.player, cells: op.cells });
        if (this.remote[op.player]) this.remote[op.player].piece = null;
      }
    } else if (op.kind === 'wipe') {
      // 누군가의 구역이 꼭대기까지 차서 통째로 비워졌다
      const cells = [];
      for (let y = 0; y < this.grid.length; y++) {
        for (let x = op.start; x < op.end; x++) {
          if (this.grid[y][x]) cells.push([x, y, this.grid[y][x]]);
          this.grid[y][x] = null;
        }
      }
      if (op.zone === this.index) {
        this.toppedOut = false;
        this.stats.wipes++;
      }
      this.events.push({ type: 'wipe', zone: op.zone, start: op.start, end: op.end, cells, mine: op.zone === this.index });
    } else if (op.kind === 'fall') {
      // 구역을 비운 뒤 공중에 뜬 덩어리가 떨어졌다 (심판과 같은 차례로 옮긴다)
      const groups = [];
      for (const { cells, dy } of op.moves) {
        applyFall(this.grid, cells, dy);
        groups.push({ cells: cells.map(([x, y]) => [x, y + dy, this.grid[y + dy][x]]), dy });
      }
      this.events.push({ type: 'fall', groups });
    } else if (op.kind === 'rock') {
      // 바위가 떨어져 박혔다
      for (const [x, y] of op.cells) this.grid[y][x] = ROCK;
      const hazard = this.hazards.find((item) => item.n === op.n);
      if (hazard?.rocks?.[op.i]) hazard.rocks[op.i].landed = true;
      if (hazard?.rocks?.every((rock) => rock.landed)) this.hazards = this.hazards.filter((item) => item !== hazard);
      this.events.push({ type: 'rock', cells: op.cells });
    } else if (op.kind === 'clear') {
      const contents = op.rows.map((row) => [...this.grid[row]]); // 지운 줄의 칸 (판자로 날아가는 그림에 쓴다)
      const keep = this.grid.filter((_, index) => !op.rows.includes(index));
      while (keep.length < this.grid.length) keep.unshift(emptyRow(this.width));
      this.grid = keep;
      // 아직 확인받지 못한 내 칸도 심판이 옮길 만큼 옮겨 둔다
      for (const lock of this.pending) lock.cells = lock.cells.map(([x, y]) => [x, y + shiftAfterClear(y, op.rows)]);
      this.events.push({ type: 'clear', rows: op.rows, contents, gaps: op.gaps, planks: op.planks, by: op.by, mine: op.by === this.id });
    }
    this.pilot.resolve(this.collisionGrid());
  }

  // 화면에 보일 물 높이 (마지막 소식 뒤로 앞질러 어림한다)
  waterNow() {
    const bridge = this.bridge;
    if (bridge.status !== 'running') return bridge.water;
    return Math.min(bridge.planks, bridge.water + bridge.speed * bridge.since);
  }
}
