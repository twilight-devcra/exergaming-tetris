// 다리 봇 팀원: 자기 구역 근처에서 놓을 자리를 골라, 사람 손 빠르기로 옮기고 돌린 뒤 아래 키로 내린다. 페달도 사람처럼 오르내린다.
// 놓을 자리는 넓은 보드 전체를 보고 매긴다: 낮게, 구멍 없이, 꽉 찬 줄은 크게, 줄을 많이 채울수록 좋게.
// 위험 요소: 안개가 끼면 내 구역의 안 보이는 곳은 피하고 옆 구역에 놓는다. 바위가 매달려 있으면 자리마다
// 이 블록을 놓은 뒤 바위들이 어디에 떨어질지 따져, 바위까지 얹힌 보드를 매긴다 (바위가 구멍 없이 들어앉게 다듬는다).
import { BRIDGE, cellsOf, fitsGrid, rockLandingY, ROCK } from './rules.js';

// 아직 안 떨어진 바위 (떨어지는 차례대로)
export const hangingRocks = (hazards) => hazards.filter((hazard) => hazard.kind === 'rock' && hazard.rocks)
  .flatMap((hazard) => hazard.rocks.filter((rock) => !rock.landed)).sort((a, b) => a.delay - b.delay);

// 바위들을 보드에 떨어뜨린다 (보드를 바꾼다: 먼저 떨어진 바위 위에 다음 바위가 얹힌다)
function dropRocks(board, rocks) {
  for (const rock of rocks) {
    const y = rockLandingY(board, rock.cells, rock.x);
    for (const [x, dy] of rock.cells) if (board[y + dy] && !board[y + dy][rock.x + x]) board[y + dy][rock.x + x] = ROCK;
  }
}

// hints: { rocks: 매달린 바위 (hangingRocks), fog: { start, end, top } 내 구역의 안 보이는 곳 }
export function bridgePlacements(grid, piece, zone, reach = 3, gaps = 0, hints = {}) {
  const width = grid[0].length;
  const from = Math.max(0, zone.start - reach);
  const to = Math.min(width, zone.end + reach);
  const found = [];
  for (let rotation = 0; rotation < (piece.type === 'O' ? 1 : 4); rotation++) {
    for (let x = from - 4; x < to; x++) {
      const start = { type: piece.type, rotation, x, y: piece.y };
      if (!fitsGrid(grid, start) || !reachable(grid, piece, rotation, x)) continue;
      let y = start.y;
      while (fitsGrid(grid, { ...start, y: y + 1 })) y++;
      const cells = cellsOf({ ...start, y });
      if (cells.some(([cx]) => cx < from || cx >= to)) continue;
      found.push({ rotation, x, y, value: score(grid, cells, zone, from, to, gaps, hints) });
    }
  }
  return found.sort((a, b) => b.value - a.value);
}

// 지금 높이에서 돌린 뒤 옆으로 밀어 그 칸까지 갈 수 있는가 (낮게 내려온 블록이 막힌 데를 건너뛰지 않게)
function reachable(grid, piece, rotation, x) {
  const rotated = { ...piece, rotation };
  if (!fitsGrid(grid, rotated)) return rotation === piece.rotation;
  const step = Math.sign(x - piece.x);
  for (let at = piece.x; at !== x; at += step) if (!fitsGrid(grid, { ...rotated, x: at + step })) return false;
  return true;
}

// 레이드 봇과 같은 네 가지 값에서 시작해 넓은 공용 보드에 맞췄다: 묻힌 구멍 하나가 팀 전체의 줄을 막으므로 구멍은 더 무겁게(-2.5),
// 대신 울퉁불퉁도 무겁게(-0.5) 해서 탑을 쌓지 않는다. 넓은 줄은 한 블록으로 꽉 차는 일이 드물어 줄이 찬 정도(fill)를 크게 본다.
// 예전 가중치(구멍 -3.6, 울퉁불퉁 -0.27)는 좁고 높은 탑을 쌓았다 (5명 판 칸당 울퉁불퉁 1.15 → 0.89, 줄 수는 같다)
// outside: 내 구역 밖으로 한 칸마다 (작게: 팀원 구역을 메워 주는 것도 좋다). fog: 안 보이는 곳에 놓는 칸마다
export const BRIDGE_WEIGHTS = { lines: 0.76, fill: 2, height: -0.51, holes: -2.5, bumps: -0.5, outside: -0.12, fog: -1.5 };

// 놓은 뒤 이 사람이 보는 구역(양옆 한 칸 더)의 모양을 매긴다: 높이 합, 구멍, 울퉁불퉁, 꽉 찬 줄, 줄이 찬 정도
function score(grid, cells, zone, from, to, gaps, { rocks = [], fog = null } = {}) {
  const width = grid[0].length;
  const placed = grid.map((row) => [...row]);
  for (const [x, y] of cells) if (y >= 0) placed[y][x] = 'X';
  if (cells.some(([, y]) => y < BRIDGE.HIDDEN_ROWS)) return -1000;
  // 이 자리에 놓은 뒤 매달린 바위가 떨어진 모양으로 매긴다 (구멍·높이·줄)
  if (rocks.length) dropRocks(placed, rocks);
  const inFog = fog ? cells.filter(([x, y]) => x >= fog.start && x < fog.end && y >= fog.top).length : 0;
  let full = 0;
  let fill = 0;
  const touched = new Set(cells.map(([, y]) => y));
  for (const y of touched) {
    const filled = placed[y].filter(Boolean).length;
    if (filled >= width - gaps) full++;
    else fill += (filled / width) ** 2;
  }
  const left = Math.max(0, from - 1);
  const right = Math.min(width, to + 1);
  const heights = [];
  let holes = 0;
  for (let x = left; x < right; x++) {
    let height = 0;
    for (let y = 0; y < placed.length; y++) {
      if (placed[y][x]) { if (!height) height = placed.length - y; }
      else if (height) holes++;
    }
    heights.push(height);
  }
  let bumps = 0;
  for (let i = 1; i < heights.length; i++) bumps += Math.abs(heights[i] - heights[i - 1]);
  const total = heights.reduce((sum, height) => sum + height, 0);
  const center = cells.reduce((sum, [x]) => sum + x, 0) / cells.length;
  const outside = fog ? 0 : center < zone.start ? zone.start - center : center > zone.end ? center - zone.end : 0; // 안개 낀 동안은 옆 구역이 낫다
  // 줄, 높이, 구멍, 울퉁불퉁 + 넓은 줄이 찬 정도 + 내 구역 밖 벌점
  return BRIDGE_WEIGHTS.lines * full + BRIDGE_WEIGHTS.fill * fill + BRIDGE_WEIGHTS.height * total + BRIDGE_WEIGHTS.holes * holes
    + BRIDGE_WEIGHTS.bumps * bumps + BRIDGE_WEIGHTS.outside * outside + BRIDGE_WEIGHTS.fog * inFog;
}

export class BridgeBot {
  // skill 0.8~1.2: 손 빠르기, 생각 시간, 실수, 페달
  constructor(client, { skill = 1, random = Math.random } = {}) {
    this.client = client;
    this.skill = skill;
    this.random = random;
    this.think = 0;
    this.stepTimer = 0;
    this.plan = null;
    this.phase = random() * 10;
    this.t = 0;
  }

  // 페달: 목표 근처에서 천천히 오르내리고, 가끔 쉰다
  ratio() {
    const wave = Math.sin(this.t * 0.35 + this.phase) * 0.12 + Math.sin(this.t * 1.3 + this.phase * 2) * 0.05;
    const rest = Math.sin(this.t * 0.07 + this.phase) > 0.93 ? 0.5 : 1;
    return Math.max(0, (0.95 + wave) * this.skill * rest);
  }

  boardKey() { return `${this.client.version}:${this.client.pending.length}:${this.client.hazards.length}`; }

  // 보이는 보드에서 놓을 자리를 고른다. 안개가 끼면 멀리까지 (옆 구역으로) 보고, 매달린 바위는 떨어질 자리를 따진다
  placements(piece) {
    const client = this.client;
    const grid = client.visibleGrid();
    const fog = client.fogged ? { start: client.zone.start, end: client.zone.end, top: client.myFogTop() } : null;
    const rocks = hangingRocks(client.hazards);
    return bridgePlacements(grid, piece, client.zone, fog ? BridgeBot.FOG_REACH : BridgeBot.REACH, client.gaps, { rocks, fog });
  }

  actions(deltaSeconds) {
    this.t += deltaSeconds;
    const actions = { moveSteps: 0, rotateCW: false, rotateCCW: false, hold: false };
    const piece = this.client.pilot.piece;
    if (!piece) { this.plan = null; return actions; }
    if (!this.plan) {
      if (this.think <= 0) this.think = (BridgeBot.THINK / this.skill) * (0.7 + this.random() * 0.6);
      this.think -= deltaSeconds;
      if (this.think > 0) return actions;
      const options = this.placements(piece);
      const pick = this.random() < BridgeBot.MISTAKES / this.skill ? 1 + Math.floor(this.random() * 3) : 0;
      this.plan = options[Math.min(pick, options.length - 1)] || { rotation: piece.rotation, x: piece.x };
      this.tries = 0;
      this.seen = this.boardKey();
    } else if (this.boardKey() !== this.seen) {
      // 그사이 보드가 바뀌었다 (팀원 블록이 내려앉음): 지금 자리에서 갈 수 있는 곳 중에 다시 고른다
      this.seen = this.boardKey();
      this.plan = this.placements(piece)[0] || this.plan;
    }
    this.stepTimer -= deltaSeconds;
    if (this.stepTimer > 0) return actions;
    this.stepTimer = BridgeBot.STEP / this.skill;
    if (++this.tries > 24) return actions; // 못 가면 그 자리에 떨어지게 둔다
    if (piece.rotation !== this.plan.rotation) actions.rotateCW = true;
    else if (piece.x !== this.plan.x) actions.moveSteps = Math.sign(this.plan.x - piece.x);
    else this.tries--; // 자리에 왔다: 페달 빠르기로 내려가기를 기다린다
    return actions;
  }
}

BridgeBot.THINK = 0.55;   // 블록마다 생각하는 시간 (초)
BridgeBot.STEP = 0.11;    // 한 칸 옮기거나 한 번 돌리는 데 (초)
BridgeBot.MISTAKES = 0.08;
BridgeBot.REACH = 4;      // 자기 구역 밖으로 몇 칸까지 가는가
BridgeBot.FOG_REACH = 6;  // 안개가 끼었을 때
