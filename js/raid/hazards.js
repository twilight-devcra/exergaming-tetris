// 보스의 방해 줄 말고 다른 공격이 한 보드에 남기는 것: 고장(블록 공급 멈춤), 폭탄 칸, 운석.
// 태블릿(RaidVariant)과 시뮬레이션 팀원(BotPlayer)이 같은 규칙을 쓴다. 그림은 events 를 보고 그린다.
// - 고장: 페달 몇 바퀴를 밟아야 풀린다 (그동안 새 블록이 안 들어온다). 오래 못 풀어도 JAM_MAX_SECONDS 뒤 풀린다.
// - 폭탄 칸: 쌓인 블록 하나가 폭탄이 된다. 시간 안에 그 줄을 지우면 해체 (보스에게 보너스 피해), 못 지우면 터져 방해 줄.
// - 운석: 몇 칸에 떨어진다 (예고 뒤 낙하). 떨어지는 동안 줄을 지우면 한 줄에 운석 하나를 쏘아 떨어뜨린다.
//   가장 높이 쌓인 칸들을 노리고 (낮은 곳·우물을 메워 주지 않게), 쌓인 블록 한 칸 위에 멈춰 방해 칸이 된다 (아래에 빈칸이 생긴다).
//   맨 위 두 줄 안에 멈추게 되면 타 버린다 (블록이 나오는 자리를 막아 일찍 쓰러지지 않게). 떨어지는 블록이 그 자리에 있으면 블록이 막는다.
import { BOARD_WIDTH, BOARD_HEIGHT, HIDDEN_ROWS } from '../engine.js';

export const BOMB = 'B';
// 공격마다 색 (날아가는 불꽃, 아이콘)
export const HAZARD_COLORS = { jam: '#5cc8ff', bomb: '#ff5a3c', meteor: '#ffb347' };
export const METEOR_SAFE_ROWS = 2; // 보이는 맨 위 이만큼에는 운석이 멈추지 않는다

// 운석이 멈출 줄: 그 칸 맨 위 블록에서 한 칸 띄운 위 (빈 보드면 바닥에서 한 칸 위). 너무 높으면 null (타 버린다)
export function meteorRow(grid, column) {
  let top = grid.findIndex((row) => row[column]);
  if (top < 0) top = BOARD_HEIGHT;
  const row = top - 2;
  return row >= HIDDEN_ROWS + METEOR_SAFE_ROWS ? row : null;
}

export const countBombs = (grid) => grid.reduce((sum, row) => sum + row.filter((cell) => cell === BOMB).length, 0);

export class Hazards {
  constructor(random = Math.random) {
    this.random = random;
    this.jam = 0;          // 고장: 남은 바퀴 (0 = 정상)
    this.jamLeft = 0;      // 고장: 저절로 풀릴 때까지 남은 시간
    this.jamTotal = 1;
    this.bombLeft = null;  // 폭탄: 터질 때까지 남은 시간 (null = 폭탄 없음)
    this.bombTotal = 1;
    this.bombCount = 0;
    this.meteors = [];     // { column, left, total }
    this.events = [];      // 그림용: { type: 'jam' | 'unjam' | 'bomb' | 'defuse' | 'explode' | 'meteor' | 'meteor-shot' | 'meteor-land', ... }
  }

  get jammed() { return this.jam > 0; }

  // ---------- 공격 받기 ----------
  jamFor(revolutions, maxSeconds) {
    this.jam = Math.max(this.jam, revolutions);
    this.jamTotal = this.jam;
    this.jamLeft = maxSeconds;
    this.events.push({ type: 'jam' });
  }

  // 서로 다른 칸에 폭탄. 그 칸의 맨 위 블록이 폭탄이 되고, 빈 칸이면 바닥에 놓인다
  addBombs(engine, count, seconds) {
    const columns = this.pickColumns(count);
    const cells = [];
    for (const column of columns) {
      let row = engine.grid.findIndex((cells) => cells[column] && cells[column] !== BOMB);
      if (row < 0) row = BOARD_HEIGHT - 1;
      if (engine.grid[row][column] === BOMB) continue;
      engine.grid[row][column] = BOMB;
      cells.push([column, row]);
    }
    if (!cells.length) return;
    this.bombCount = countBombs(engine.grid);
    this.bombLeft = seconds;
    this.bombTotal = seconds;
    this.events.push({ type: 'bomb', cells });
  }

  // 가장 높이 쌓인 칸들을 노린다 (높이가 같으면 아무거나)
  addMeteors(engine, count, fallSeconds) {
    const height = (column) => {
      const top = engine.grid.findIndex((row) => row[column]);
      return top < 0 ? 0 : BOARD_HEIGHT - top;
    };
    const columns = this.pickColumns(BOARD_WIDTH).sort((a, b) => height(b) - height(a)).slice(0, Math.max(0, Math.min(BOARD_WIDTH, count)));
    for (const [index, column] of columns.entries()) {
      const total = fallSeconds + index * 0.25; // 하나씩 조금씩 늦게
      this.meteors.push({ column, left: total, total });
    }
    this.events.push({ type: 'meteor', count });
  }

  pickColumns(count) {
    const columns = Array.from({ length: BOARD_WIDTH }, (_, column) => column);
    for (let i = columns.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [columns[i], columns[j]] = [columns[j], columns[i]];
    }
    return columns.slice(0, Math.max(0, Math.min(BOARD_WIDTH, count)));
  }

  // ---------- 내가 하는 것 ----------
  // 페달 (바퀴): 고장이면 고치는 데 쓴다. 고치는 데 쓴 바퀴는 블록을 만들지 않는다 (남은 바퀴를 돌려준다)
  pedal(revolutions) {
    if (this.jam <= 0) return revolutions;
    this.jam -= revolutions;
    if (this.jam > 0) return 0;
    const left = -this.jam;
    this.jam = 0;
    this.events.push({ type: 'unjam' });
    return left;
  }

  // 줄을 지운 직후: 지운 줄 수만큼 운석을 쏘아 떨어뜨리고, 사라진 폭탄은 해체. 반환: 해체한 폭탄 수
  afterClear(engine, lines) {
    for (let i = 0; i < lines && this.meteors.length; i++) {
      // 가장 먼저 닿을 운석부터
      this.meteors.sort((a, b) => a.left - b.left);
      const meteor = this.meteors.shift();
      this.events.push({ type: 'meteor-shot', column: meteor.column, progress: 1 - meteor.left / meteor.total });
    }
    const now = countBombs(engine.grid);
    const defused = Math.max(0, this.bombCount - now);
    this.bombCount = now;
    if (!now) this.bombLeft = null;
    if (defused) this.events.push({ type: 'defuse', count: defused });
    return defused;
  }

  // ---------- 시간 ----------
  // rows = 터진 폭탄 하나당 올라오는 방해 줄. 터진 줄 수를 돌려준다 (엔진에 이미 넣었다)
  tick(engine, deltaSeconds, bombRows) {
    if (this.jam > 0) {
      this.jamLeft -= deltaSeconds;
      if (this.jamLeft <= 0) {
        this.jam = 0;
        this.events.push({ type: 'unjam' });
      }
    }
    // 아래 줄이 치워지면 (도움, 쓰러짐) 폭탄이 같이 사라질 수 있다: 해체로 치지 않고 개수만 맞춘다
    this.bombCount = Math.min(this.bombCount, countBombs(engine.grid));
    if (this.bombLeft !== null) {
      if (!this.bombCount) this.bombLeft = null;
      else {
        this.bombLeft -= deltaSeconds;
        if (this.bombLeft <= 0) return this.explode(engine, bombRows);
      }
    }
    for (const meteor of this.meteors) meteor.left -= deltaSeconds;
    const landed = this.meteors.filter((meteor) => meteor.left <= 0);
    this.meteors = this.meteors.filter((meteor) => meteor.left > 0);
    for (const meteor of landed) this.land(engine, meteor.column);
    return 0;
  }

  explode(engine, bombRows) {
    const cells = [];
    engine.grid.forEach((row, y) => row.forEach((cell, x) => {
      if (cell === BOMB) { row[x] = 'G'; cells.push([x, y]); }
    }));
    this.bombLeft = null;
    this.bombCount = 0;
    const rows = Math.min(4, cells.length * bombRows);
    this.events.push({ type: 'explode', cells, rows });
    if (rows && !engine.over) engine.addGarbage(rows);
    return rows;
  }

  // 운석은 그 칸 맨 위 블록에서 한 칸 띄운 위에 멈춰 방해 칸이 된다 (meteorRow). 너무 높으면 타 버리고,
  // 떨어지는 블록이 그 자리에 있으면 블록이 막아 내고 부서진다
  land(engine, column) {
    const row = meteorRow(engine.grid, column);
    if (row === null) {
      this.events.push({ type: 'meteor-blocked', column, row: HIDDEN_ROWS });
      return;
    }
    if (engine.piece && engine.cellsOf(engine.piece).some(([x, y]) => x === column && y === row)) {
      this.events.push({ type: 'meteor-blocked', column, row });
      return;
    }
    engine.grid[row][column] = 'G';
    this.events.push({ type: 'meteor-land', column, row });
  }

  // 쓰러짐: 남은 폭탄은 그냥 방해 칸이 되고, 운석과 고장은 사라진다
  reset(engine) {
    for (const row of engine.grid) for (let x = 0; x < row.length; x++) if (row[x] === BOMB) row[x] = 'G';
    this.bombLeft = null;
    this.bombCount = 0;
    this.meteors = [];
    this.jam = 0;
  }
}
