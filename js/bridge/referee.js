// 다리 심판: 보드와 다리의 단 하나의 정답. 받은 차례대로 블록을 놓고, 꽉 찬 줄을 지우고, 다리를 늘리고, 걷는 친구를 걷게 한다.
// 바뀐 것은 번호(v)를 붙인 한 걸음(op)으로 모두에게 보낸다. 모두 같은 차례로 적용하니 모든 태블릿의 보드가 같아진다.
// 늦게 온 블록: 보낸 사람이 본 보드 번호(base) 뒤에 지워진 줄만큼 내려 주고, 그 자리에 놓는다. 이미 찬 칸에 겹치는 칸만 버린다
// (블록을 옮기거나 거절하지 않는다: 놓은 사람이 본 자리 그대로).
// 지금은 한 태블릿 안에서 돈다 (js/bridge/bridge-game.js). 나중에 중계 서버나 방장 태블릿에서 그대로 돌릴 수 있게 화면·시계와 무관하다.
import { BRIDGE, BOARD_ROWS, emptyGrid, emptyRow, shiftAfterClear, gapsAllowed, rowClears, zoneOf, hazardPlan, endlessHazardPlan, trainSpeed, ROCK, rockCluster, rockFits, settleFloating } from './rules.js';
import { WEIRD_TYPES } from '../engine.js';

const LOG_EVERY = 5;    // 판 기록의 시간 흐름: 몇 초마다
const LOG_FRAMES = 240; // 20분까지

// 보드에 찬 칸과 구멍 (위가 막힌 빈칸)
function boardFill(grid) {
  let filled = 0;
  let holes = 0;
  for (let x = 0; x < grid[0].length; x++) {
    let covered = false;
    for (const row of grid) {
      if (row[x]) { filled++; covered = true; } else if (covered) holes++;
    }
  }
  return { filled, holes };
}

export class BridgeReferee {
  // send(to, message): to = 사람 id 또는 '*'
  // hazards: 위험 요소를 내보내는가. random: 위험 고르기용 (0~1). level: 노선 (js/bridge/levels.js), 없으면 끝없이
  // water: false 면 물이 차오르지 않는다 (밸런스 측정: 정한 시간까지 잰다)
  // schedule: [{ at (초), kind }] 이면 위험 요소를 이 차례대로만 보낸다 (세기는 처음 세기 그대로: 위험 요소 측정, js/bridge/balance.js)
  constructor({ width, players, send, hazards = true, random = Math.random, level = null, water = true, schedule = null }) {
    this.hazards = hazards;
    this.waterOn = water;
    this.schedule = schedule ? schedule.map((item) => ({ ...item })).sort((a, b) => a.at - b.at) : null;
    this.level = level;
    this.random = random;
    this.hazardAt = BRIDGE.HAZARD_FIRST; // 다음 위험을 알릴 시각
    this.hazardN = 0;
    this.lastTargets = [];
    this.hazardWave = 0;
    this.rocks = [];        // 매달렸거나 떨어지는 바위 { n, i, cells, x, y, dropAt, fall }
    this.width = width;
    this.players = players.map((player) => player.id);
    this.gaps = gapsAllowed(players.length);
    this.send = send;
    this.grid = emptyGrid(width);
    this.version = 0;
    this.clears = [];       // 최근 줄 지우기 { v, rows } (늦게 온 블록을 옮길 때)
    this.t = 0;
    // 팀은 늘 맨 위 계단에 서 있다 (높이 = 쌓은 계단 planks). 물은 처음에 start 칸 아래에서 쉬지 않고 차오른다.
    // 물이 팀의 계단에 닿고 EDGE_GRACE 초 안에 새 계단이 없으면 판이 끝난다
    this.planks = 0;
    this.water = -BRIDGE.START_PLANKS;
    this.edge = 0;          // 물이 발밑에 닿은 채 버틴 시간
    this.status = 'running'; // running | lost | won
    this.lastWipe = {};     // 구역 번호 → 마지막으로 비운 op 번호
    this.stats = { lines: 0, clears: 0, merged: 0, wipes: 0, pieces: Object.fromEntries(this.players.map((id) => [id, 0])),
      lineClears: Object.fromEntries(this.players.map((id) => [id, 0])) };
    this.bridgeTimer = 0;
    this.seen = {};         // 사람마다 최근에 놓은 블록 번호들 (다시 보낸 블록을 두 번 놓지 않는다)
    this.endMessage = null; // 판이 끝났으면 그 소식 (다시 맞추기를 부탁한 사람에게 다시 보낸다)
    // 판 기록 (밸런스 조정용, js/session-log.js). 끝 소식에는 싣지 않는다: 심판 기기(혼자·방장)만 올린다
    this.log = {
      players: this.players.map(() => ({ cells: 0, dropped: 0, wipes: 0, hazards: 0 })),
      frames: [],    // LOG_EVERY 초마다 [초, 팀 줄, 높이, 물, 보드에 찬 칸, 구멍, 사람마다 놓은 블록 수…]
      hazards: [],   // [초, 종류, 걸린 사람 번호들] (바위는 빈 목록)
      minLead: BRIDGE.START_PLANKS, // 물과 가장 가까웠던 거리 (계단)
      rings: 0,      // 물이 발밑에 닿은 횟수 (버티기 시작)
      frameAt: 0,
    };
  }

  // 탑의 계단을 꼭대기까지 다 쌓았다
  get done() { return !!this.level && this.planks >= this.level.distance; }
  // 물이 차오르는 빠르기 (앞서 있을수록 빨리 따라온다)
  get speed() { return this.waterOn ? trainSpeed(this.players.length, this.planks - this.water) : 0; }

  onMessage(from, message) {
    if (message.t === 'sync') return this.sync(from);
    if (this.status !== 'running') return;
    if (message.t === 'lock') this.lock(from, message);
    else if (message.t === 'topout') this.topout(from, message);
  }

  op(op) {
    op.v = ++this.version;
    this.send('*', { t: 'op', op });
  }

  // 연결이 끊겼다 이어진 사람: 지금 보드 전체와 그 사람의 마지막 블록 번호를 보낸다 (그 뒤 걸음은 차례대로 다시 온다)
  sync(from) {
    this.send(from, { t: 'state', v: this.version, grid: this.grid, seen: [...(this.seen[from] || [])] });
    this.sendBridge();
    if (this.endMessage) this.send(from, this.endMessage);
  }

  finish(result) {
    this.sendBridge();
    this.endMessage = { t: 'end', result, height: this.planks, time: this.t, stats: this.stats };
    this.send('*', this.endMessage);
  }

  lock(from, { seq, type, cells, base }) {
    const seen = (this.seen[from] ||= new Set());
    if (seen.has(seq)) return; // 이미 놓은 블록 (다시 맞추며 또 왔다)
    seen.add(seq);
    if (seen.size > 64) seen.delete(seen.values().next().value);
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
    const mine = this.log.players[this.players.indexOf(from)];
    if (mine) {
      mine.cells += kept.length;
      mine.dropped += dropped.length;
    }
    // 보드 칸에는 블록 종류 대신 놓은 사람 번호('0'~'5')를 적는다: 블록 색은 사람마다 하나
    const owner = String(Math.max(0, this.players.indexOf(from)));
    for (const [x, y] of kept) this.grid[y][x] = owner;
    this.stats.pieces[from] = (this.stats.pieces[from] || 0) + 1;
    this.op({ kind: 'lock', player: from, owner, seq, type, cells: kept, dropped });
    // 3) 꽉 찬 줄, 4) 숨은 줄까지 쌓인 구역은 비운다
    this.clearLines(from);
    this.wipeFullZones();
  }

  wipeFullZones() {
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
    if (this.log.players[index]) this.log.players[index].wipes++;
    this.op({ kind: 'wipe', zone: index, start: zone.start, end: zone.end });
    this.lastWipe[index] = this.version;
    // 옆 구역에서 비운 구역에 기대 있던 블록이 공중에 떴으면 떨어뜨린다. 떨어져서 꽉 찬 줄은 지운다
    const moves = settleFloating(this.grid);
    if (moves.length) {
      this.stats.settled = (this.stats.settled || 0) + moves.length;
      this.op({ kind: 'fall', moves });
      this.clearLines(null);
    }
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
    if (this.level) this.planks = Math.min(this.planks, this.level.distance); // 꼭대기 너머에는 쌓지 않는다
    this.stats.lines += rows.length;
    this.stats.clears++;
    if (from) this.stats.lineClears[from] = (this.stats.lineClears[from] || 0) + rows.length; // from 이 없으면 바위가 채운 줄
    this.op({ kind: 'clear', rows, planks, by: from, gaps: rows.map((index) => removed[index]) });
    this.clears.push({ v: this.version, rows });
    if (this.clears.length > 64) this.clears.shift();
    if (this.done && this.status === 'running') {
      // 꼭대기까지 쌓았다: 이겼다
      this.status = 'won';
      this.finish('arrived');
      return;
    }
    this.sendBridge();
  }

  tick(deltaSeconds) {
    if (this.status !== 'running') return;
    this.t += deltaSeconds;
    this.water = Math.min(this.planks, this.water + this.speed * deltaSeconds);
    if (this.waterOn) this.log.minLead = Math.min(this.log.minLead, this.planks - this.water);
    if (this.water >= this.planks) {
      if (this.edge === 0) this.log.rings++;
      this.edge += deltaSeconds;
      if (this.edge >= BRIDGE.EDGE_GRACE) {
        this.status = 'lost';
        this.finish('fell');
        return;
      }
    } else {
      this.edge = 0;
    }
    this.bridgeTimer -= deltaSeconds;
    if (this.bridgeTimer <= 0) this.sendBridge();
    if (this.schedule) {
      while (this.schedule.length && this.t >= this.schedule[0].at) this.sendHazard(this.schedule.shift().kind);
    } else if (this.hazards && !this.done && this.t >= this.hazardAt) {
      this.sendHazard();
    }
    this.tickRocks(deltaSeconds);
    if (this.t >= this.log.frameAt && this.log.frames.length < LOG_FRAMES) this.logFrame();
  }

  logFrame() {
    this.log.frameAt += LOG_EVERY;
    const { filled, holes } = boardFill(this.grid);
    this.log.frames.push([Math.round(this.t), this.stats.lines, this.planks, Math.round(this.water * 10) / 10, filled, holes,
      ...this.players.map((id) => this.stats.pieces[id] || 0)]);
  }

  // 판 기록: 사람마다, 시간 흐름, 위험 요소 (밸런스 조정용)
  telemetry() {
    const log = this.log;
    return {
      players: this.players.map((id, index) => ({ pieces: this.stats.pieces[id] || 0, lines: this.stats.lineClears[id] || 0, ...log.players[index] })),
      frames: log.frames,
      frameSeconds: LOG_EVERY,
      hazards: log.hazards,
      minLead: Math.round(log.minLead * 10) / 10,
      rings: log.rings,
      rocks: this.stats.rocks || 0,
      settled: this.stats.settled || 0,
      merged: this.stats.merged,
    };
  }

  // 바위: 매달린 시간이 지나면 빠르게 떨어지고, 막히면 그 자리에 박힌다 (겹치는 칸은 버린다: 맨 위에서 막혔을 때)
  tickRocks(deltaSeconds) {
    for (const rock of this.rocks) {
      if (this.t < rock.dropAt) continue;
      rock.fall += BRIDGE.ROCK_FALL_ROWS * deltaSeconds;
      while (rock.fall >= 1 && rockFits(this.grid, rock.cells, rock.x, rock.y + 1)) {
        rock.fall -= 1;
        rock.y++;
      }
      if (rockFits(this.grid, rock.cells, rock.x, rock.y + 1)) continue;
      rock.landed = true;
      const cells = rock.cells.map(([x, y]) => [rock.x + x, rock.y + y])
        .filter(([x, y]) => y >= 0 && y < BOARD_ROWS && !this.grid[y][x]);
      for (const [x, y] of cells) this.grid[y][x] = ROCK;
      this.stats.rocks = (this.stats.rocks || 0) + 1;
      this.op({ kind: 'rock', n: rock.n, i: rock.i, cells });
      this.clearLines(null);
      this.wipeFullZones();
    }
    this.rocks = this.rocks.filter((rock) => !rock.landed);
  }

  // 위험 요소 한 번: 한 명 이상을 골라 (방금 받은 사람은 될 수 있으면 빼고) 모두에게 알린다. 시작은 HAZARD_WARN 초 뒤.
  // 같은 번에 걸린 사람은 같은 종류를 받는다 (wave 가 같다: 화면이 알림 하나로 묶는다). 세기는 hazardPlan(시간)
  // only: 이 종류로 (정해 둔 차례, schedule). 세기는 처음 세기
  sendHazard(only = null) {
    // 끝없이: 시간을 따라 세진다. 노선: 간 거리를 따라 세진다 (꼭대기 앞이 가장 세다)
    const progress = this.level ? Math.min(1, this.planks / this.level.distance) : 0;
    const plan = only ? hazardPlan(0, 0, this.players.length) : this.level
      ? hazardPlan(progress * this.level.peak, Math.min(this.level.maxTargets - 1, Math.floor(progress * this.level.maxTargets)), this.players.length)
      : endlessHazardPlan(this.t, this.players.length);
    const kinds = this.level?.hazards || BRIDGE.HAZARD_KINDS;
    const [low, high] = plan.every;
    this.hazardAt = this.t + low + this.random() * (high - low);
    const kind = only || kinds[Math.floor(this.random() * kinds.length)];
    const wave = ++this.hazardWave;
    if (kind === 'rock') {
      // 바위는 사람을 고르지 않는다: 보드 꼭대기 전체에 흩어 매달고, 무작위 차례로 하나씩 떨어뜨린다
      const rocks = rockCluster(plan.rockCount, 0, this.width, this.random);
      const order = rocks.map((_, i) => i).sort(() => this.random() - 0.5);
      order.forEach((i, k) => { rocks[i].delay = k * BRIDGE.ROCK_STAGGER; });
      const hazard = { t: 'hazard', n: ++this.hazardN, wave, kind, target: null, warn: BRIDGE.ROCK_HANG,
        seconds: 3 + rocks.length * BRIDGE.ROCK_STAGGER, rocks };
      rocks.forEach((rock, i) => this.rocks.push({ n: hazard.n, i, cells: rock.cells, x: rock.x, y: 0, fall: 0, dropAt: this.t + BRIDGE.ROCK_HANG + rock.delay }));
      this.stats.hazards = (this.stats.hazards || 0) + 1;
      this.log.hazards.push([Math.round(this.t * 10) / 10, kind, []]);
      this.send('*', hazard);
      return;
    }
    const fresh = this.players.filter((id) => !this.lastTargets.includes(id));
    const pool = fresh.length >= plan.targets ? fresh : this.players;
    const targets = [];
    while (targets.length < plan.targets && targets.length < pool.length) {
      const left = pool.filter((id) => !targets.includes(id));
      targets.push(left[Math.floor(this.random() * left.length)]);
    }
    this.lastTargets = targets;
    this.log.hazards.push([Math.round(this.t * 10) / 10, kind, targets.map((id) => this.players.indexOf(id))]);
    for (const id of targets) if (this.log.players[this.players.indexOf(id)]) this.log.players[this.players.indexOf(id)].hazards++;
    for (const target of targets) {
      const hazard = { t: 'hazard', n: ++this.hazardN, wave, kind, target, warn: BRIDGE.HAZARD_WARN,
        seconds: kind === 'fog' ? plan.fogSeconds : BRIDGE.WEIRD_SHOW_SECONDS };
      if (kind === 'fog') hazard.rows = plan.fogRows;
      // 혼자: 구역이 보드 전체라 다 덮으면 아무것도 못 한다. 왼쪽이나 오른쪽 반만 덮는다
      if (kind === 'fog' && this.players.length === 1) {
        const half = Math.floor(this.width / 2);
        hazard.cols = this.random() < 0.5 ? [0, half] : [half, this.width];
      }
      if (kind === 'weird') hazard.shape = WEIRD_TYPES[Math.floor(this.random() * WEIRD_TYPES.length)];
      this.stats.hazards = (this.stats.hazards || 0) + 1;
      this.send('*', hazard);
    }
  }

  sendBridge() {
    this.bridgeTimer = 0.2;
    this.send('*', { t: 'bridge', time: this.t, water: this.water, planks: this.planks, speed: this.speed, edge: this.edge, status: this.status, done: this.done });
  }
}
