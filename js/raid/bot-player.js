// 시뮬레이션 팀원이 진짜로 테트리스를 한다: 자기 엔진에서 블록을 받아 놓고, 줄을 지우고, 방해 줄을 맞고, 쓰러진다.
// 방장 태블릿의 보스(boss.js)가 돌린다. 엔진은 보스 상태(JSON) 밖에 두고, 보드만 글자로 상태에 실어 보낸다.
import { Hazards, BOMB, countBombs } from './hazards.js';
import { Engine, pieceCells, gravityRowsPerSecond, BOARD_WIDTH, BOARD_HEIGHT, VISIBLE_ROWS, HIDDEN_ROWS } from '../engine.js';

// 놓을 수 있는 자리를 모두 따져 점수 순으로. 놓은 뒤 보드 모양을 매긴다 (널리 쓰이는 네 가지 값과 가중치):
// 지운 줄 +0.76, 기둥 높이 합 -0.51, 구멍 -0.36, 울퉁불퉁(이웃 기둥 높이 차 합) -0.18. 폭탄 줄을 지우면 +1.2 (해체)
// 예전 점수(구멍 -4, 가장 높은 기둥만 -1, 울퉁불퉁 없음)는 구멍을 너무 꺼려 좁고 높은 탑을 쌓았다
export const PLACEMENT_WEIGHTS = { lines: 0.76, height: -0.51, holes: -0.36, bumps: -0.18, bombs: 1.2 };
export function placements(engine) {
  const piece = engine.piece;
  const weights = PLACEMENT_WEIGHTS;
  const found = [];
  for (let rotation = 0; rotation < 4; rotation++) {
    for (let x = -2; x < BOARD_WIDTH; x++) {
      const candidate = { type: piece.type, rotation, x, y: piece.y };
      if (!engine.fits(candidate)) continue;
      let y = candidate.y;
      while (engine.fits({ ...candidate, y: y + 1 })) y++;
      const cells = pieceCells(piece.type, rotation).map(([cx, cy]) => [x + cx, y + cy]);
      const placed = engine.grid.map((row) => [...row]);
      for (const [cx, cy] of cells) if (cy >= 0) placed[cy][cx] = 'X';
      const fullRows = placed.filter((row) => row.every(Boolean));
      const full = fullRows.length;
      const bombs = fullRows.reduce((sum, row) => sum + row.filter((cell) => cell === BOMB).length, 0); // 폭탄 줄을 지우면 해체
      // 꽉 찬 줄을 지운 뒤의 보드로 매긴다
      const grid = placed.filter((row) => !row.every(Boolean));
      let holes = 0, total = 0, bumps = 0, previous = null;
      for (let col = 0; col < BOARD_WIDTH; col++) {
        let height = 0;
        for (let row = 0; row < grid.length; row++) {
          if (grid[row][col]) { if (!height) height = grid.length - row; }
          else if (height) holes++;
        }
        total += height;
        if (previous !== null) bumps += Math.abs(height - previous);
        previous = height;
      }
      const value = weights.lines * full + weights.height * total + weights.holes * holes + weights.bumps * bumps + weights.bombs * bombs;
      found.push({ value, rotation, x });
    }
  }
  return found.sort((a, b) => b.value - a.value);
}

export const bestPlacement = (engine) => placements(engine)[0] || null;

// 한 프레임의 조작. 사람처럼 블록마다 thinkSeconds 만큼 생각하고, mistakes 의 확률로 덜 좋은 자리에 놓는다
export class Bot {
  constructor(thinkSeconds = 0.6, { mistakes = 0, random = Math.random } = {}) {
    this.thinkSeconds = thinkSeconds;
    this.mistakes = mistakes;
    this.random = random;
    this.delay = 0;
    this.plan = null;   // 이 블록을 놓을 자리 (놓으면 비운다)
  }

  actions(engine, deltaSeconds) {
    const actions = { moveSteps: 0, softDrop: false, rotateCW: false, rotateCCW: false, hardDrop: false, hold: false };
    this.delay -= deltaSeconds;
    if (!engine.piece) { this.plan = null; return actions; }
    if (this.delay > 0) return actions;
    if (!this.plan) {
      // 새 블록: 자리를 정한다 (실수하면 2~4번째 자리)
      const options = placements(engine);
      const pick = this.random() < this.mistakes ? 1 + Math.floor(this.random() * 3) : 0;
      this.plan = options[Math.min(pick, options.length - 1)] || null;
      this.steps = 0;
    }
    const plan = this.plan;
    if (!plan) return actions;
    // 벽에 막혀 못 가면 (차는 자리가 달라 회전이 안 될 때) 그 자리에 그냥 떨어뜨린다
    if (++this.steps > 12) { actions.hardDrop = true; this.delay = this.thinkSeconds; this.plan = null; return actions; }
    if (engine.piece.rotation !== plan.rotation) actions.rotateCW = true;
    else if (engine.piece.x !== plan.x) actions.moveSteps = Math.sign(plan.x - engine.piece.x);
    else { actions.hardDrop = true; this.delay = this.thinkSeconds; this.plan = null; }
    return actions;
  }

  // 조작을 엔진에 그대로 (게임 없이 돌릴 때)
  play(engine, deltaSeconds) {
    const actions = this.actions(engine, deltaSeconds);
    if (actions.rotateCW) engine.rotate(1);
    if (actions.moveSteps) engine.move(Math.sign(actions.moveSteps));
    if (actions.hardDrop) engine.hardDrop();
  }
}

// ---------- 보드 글자 (보이는 20줄 × 10칸 = 200글자: '.' 빈칸, 'G' 방해, 'B' 폭탄, 그 밖은 블록 'X') ----------
export function encodeBoard(grid) {
  let text = '';
  for (let row = HIDDEN_ROWS; row < BOARD_HEIGHT; row++) for (const cell of grid[row]) text += cell ? (cell === 'G' || cell === BOMB ? cell : 'X') : '.';
  return text;
}

export const validBoard = (board) => typeof board === 'string' && board.length === VISIBLE_ROWS * BOARD_WIDTH && /^[.GXB]*$/.test(board);

export function decodeBoard(board) {
  const grid = Array.from({ length: BOARD_HEIGHT }, () => Array(BOARD_WIDTH).fill(null));
  if (!validBoard(board)) return grid;
  for (let i = 0; i < board.length; i++) {
    const cell = board[i];
    if (cell !== '.') grid[HIDDEN_ROWS + Math.floor(i / BOARD_WIDTH)][i % BOARD_WIDTH] = cell === 'X' ? 'T' : cell;
  }
  return grid;
}

export const stackOf = (grid) => {
  const top = grid.findIndex((row) => row.some(Boolean));
  return top < 0 ? 0 : BOARD_HEIGHT - top;
};
export const junkOf = (grid) => grid.filter((row) => row.includes('G')).length;

// ---------- 시뮬레이션 팀원 한 명 ----------
export class BotPlayer {
  // skill 0.85~1.15: 페달 세기, 생각 시간, 실수
  constructor(skill, seed, board = null) {
    this.engine = new Engine(seed);
    if (board) this.engine.grid = decodeBoard(board);
    let rng = seed % 2147483647 || 1;
    const random = () => (rng = (rng * 48271) % 2147483647) / 2147483647;
    this.bot = new Bot(BotPlayer.THINK / skill, { mistakes: BotPlayer.MISTAKES / skill, random });
    this.hazards = new Hazards(random);
    // 방장이 바뀌어 보드에서 이어 받았으면 남은 폭탄은 10초 뒤 터진다 (원래 남은 시간은 모른다)
    this.hazards.bombCount = countBombs(this.engine.grid);
    if (this.hazards.bombCount) { this.hazards.bombLeft = 10; this.hazards.bombTotal = 10; }
    this.stock = 1;     // 페달로 만든, 아직 안 쓴 블록
  }

  // 보스 공격 { kind, rows, count } (RAID = 지금 보스 값)
  hit(attack, RAID) {
    const engine = this.engine;
    if (engine.over) return;
    if (attack.kind === 'all' || attack.kind === 'target') this.garbage(attack.rows);
    else if (attack.kind === 'jam') this.hazards.jamFor(RAID.JAM_REVOLUTIONS, RAID.JAM_MAX_SECONDS);
    else if (attack.kind === 'bomb') this.hazards.addBombs(engine, RAID.BOMB_COUNT, RAID.BOMB_SECONDS);
    else if (attack.kind === 'meteor') this.hazards.addMeteors(engine, RAID.METEOR_COUNT, RAID.METEOR_FALL_SECONDS);
    this.hazards.events = [];
  }

  // ratio = 이 봇의 페달 (목표의 몇 배, 목표 = 초당 한 바퀴로 친다). 줄을 지우면 onClear(lines, points, 해체한 폭탄),
  // 꼭대기까지 쌓이면 true 를 돌려준다 (쓰러짐). bombRows = 터진 폭탄 하나에 방해 줄
  tick(deltaSeconds, ratio, onClear, bombRows = 1) {
    const engine = this.engine;
    const hazards = this.hazards;
    const revolutions = hazards.pedal(ratio * deltaSeconds); // 고장이면 고치는 데 먼저 쓴다
    this.stock = Math.min(BotPlayer.MAX_STOCK, this.stock + revolutions * BotPlayer.PIECES_PER_SECOND);
    if (!engine.piece && this.stock >= 1 && !hazards.jammed) {
      this.stock -= 1;
      engine.spawn();
    }
    if (engine.piece) this.bot.play(engine, deltaSeconds);
    engine.tick(deltaSeconds, gravityRowsPerSecond(1), false);
    for (const event of engine.events) {
      if (event.type === 'clear') onClear(event.count, event.points, hazards.afterClear(engine, event.count));
      else if (event.type === 'tspin') onClear(0, event.points, 0);
    }
    engine.events = [];
    if (!engine.over) hazards.tick(engine, deltaSeconds, bombRows);
    engine.events = [];
    hazards.events = [];
    return engine.over;
  }

  // 쓰러짐: 아래 줄을 덜어 내고 다시 (태블릿의 RaidVariant 와 같다)
  recover(rows) {
    const engine = this.engine;
    this.hazards.reset(engine);
    engine.grid = [...Array.from({ length: rows }, () => Array(BOARD_WIDTH).fill(null)), ...engine.grid.slice(0, BOARD_HEIGHT - rows)];
    engine.over = false;
    engine.overReason = '';
    engine.piece = null;
  }

  garbage(rows) { if (!this.engine.over) this.engine.addGarbage(rows); this.engine.events = []; }

  cleanse() {
    const engine = this.engine;
    if (!engine.grid[BOARD_HEIGHT - 1].includes('G')) return;
    engine.removeBottomRow();
    engine.events = [];
  }

  get board() { return encodeBoard(this.engine.grid); }
  get stack() { return stackOf(this.engine.grid); }
  get junk() { return junkOf(this.engine.grid); }
}

// 사람은 목표 RPM 에서 블록 하나에 1.5바퀴 (설정 기본값) → 목표 60 이면 초당 0.67개. 봇은 페달(ratio) 1 에서 이만큼
BotPlayer.PIECES_PER_SECOND = 0.4; // 사람보다 조금 느리게: 봇만으로는 대개 못 이긴다 (RAID.BOT_PIECES_PER_SECOND 가 덮어쓴다)
BotPlayer.MAX_STOCK = 3;
BotPlayer.THINK = 0.7;     // 블록마다 생각하는 시간 (초, skill 1 기준)
BotPlayer.MISTAKES = 0.15; // 덜 좋은 자리에 놓는 확률 (skill 1 기준). 봇 하나가 3분에 약 2,800 피해 (보스 몫 3,240 보다 조금 적게), 쓰러짐 2번쯤 (RAID.BOT_MISTAKES 가 덮어쓴다)
